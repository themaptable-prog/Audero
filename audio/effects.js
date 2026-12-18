/**
 * Effects operate identically on blocks, track buses and the project bus.
 * All times stored on effects, including automation points, are local beats.
 * Speed and pitch are interpreted by the source scheduler before rendering.
 */
function control(label, min, max, step, initial, unit = '', automate = true) {
  return { label, min, max, step, initial, unit, automate };
}

export const controls = Object.freeze({
  volume: control('Volume', 0, 1.5, 0.01, 0.8, '%'),
  pan: control('Pan', -1, 1, 0.01, 0, '%'),
  speed: control('Speed', 0.25, 4, 0.01, 1, '×', false),
  pitch: control('Pitch', -24, 24, 1, 0, 'st', false),
  fadeIn: control('Fade in', 0, 16, 0.125, 0, 'beats', false),
  fadeOut: control('Fade out', 0, 16, 0.125, 0, 'beats', false),
  low: control('Bass', -12, 12, 0.1, 0, 'dB'),
  mid: control('Mids', -12, 12, 0.1, 0, 'dB'),
  high: control('Treble', -12, 12, 0.1, 0, 'dB'),
  highpass: control('High-pass', 20, 8000, 1, 20, 'Hz'),
  cutoff: control('Low-pass', 80, 20000, 1, 20000, 'Hz'),
  drive: control('Drive', 0, 1, 0.01, 0, '%'),
  compression: control('Compression', 0, 1, 0.01, 0, '%'),
  reverb: control('Reverb', 0, 1, 0.01, 0, '%'),
  echo: control('Echo', 0, 1, 0.01, 0, '%'),
  echoBeats: control('Echo spacing', 0.125, 2, 0.125, 0.5, 'beats', false),
});

const entries = Object.entries(controls);
const initial = Object.fromEntries(entries.map(([k, c]) => [k, c.initial]));
export function defaults() {
  return { ...initial, automation: {} };
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const range = (k, v) => {
  const { min, max, initial } = controls[k];
  return Number.isFinite(v) ? clamp(v, min, max) : initial;
};

// Ignore unknown effect names and normalize old/partial projects. Duplicate
// timestamps use the final point, so the interpolation never divides by zero.
export function normalizeFX(raw) {
  const fx = defaults();
  for (const [key, spec] of entries) {
    fx[key] = range(key, raw?.[key]);
    const lane = raw?.automation?.[key];
    if (!spec.automate || !Array.isArray(lane)) continue;
    const points = new Map();
    for (const p of lane.slice(0, 4096)) {
      if (Number.isFinite(p?.beat) && p.beat >= 0 && Number.isFinite(p.value)) {
        points.set(p.beat, range(key, p.value));
      }
    }
    if (points.size)
      fx.automation[key] = [...points]
        .sort((a, b) => a[0] - b[0])
        .map(([beat, value]) => ({ beat, value }));
  }
  return fx;
}

export function valueAt(fx, key, beat) {
  const lane = fx.automation?.[key];
  if (!lane?.length) return fx[key];
  if (beat <= lane[0].beat) return lane[0].value;
  for (let i = 1; i < lane.length; i++) {
    const a = lane[i - 1],
      b = lane[i];
    if (beat <= b.beat) return a.value + ((beat - a.beat) / (b.beat - a.beat)) * (b.value - a.value);
  }
  return lane.at(-1).value;
}

function active(fx, key) {
  const lane = fx.automation[key];
  const flat = controls[key].initial;
  return lane ? lane.some((point) => point.value !== flat) : fx[key] !== flat;
}
const roomSeconds = 1.7;
const tapLevels = [0.54, 0.27, 0.125];
export function tailSeconds(fx, beatSeconds = 0.5) {
  const s = normalizeFX(fx);
  return (
    (active(s, 'compression') ? 0.006 : 0) +
    (active(s, 'reverb') ? roomSeconds : 0) +
    (active(s, 'echo') ? tapLevels.length * s.echoBeats * beatSeconds : 0)
  );
}

// Generate one deterministic stereo impulse for each audio context. Share the
// buffer between buses and repeated intervals, including in offline renders.
const impulseCache = new WeakMap();
function impulse(ctx) {
  if (impulseCache.has(ctx)) return impulseCache.get(ctx);
  const data = ctx.createBuffer(2, Math.ceil(roomSeconds * ctx.sampleRate), ctx.sampleRate);
  let state = 13431;
  for (let c = 0; c < 2; c++) {
    const sample = data.getChannelData(c);
    let energy = 0;
    for (let i = 0; i < sample.length; i++) {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      const time = i / ctx.sampleRate;
      const v = (state / 2147483648 - 1) * Math.exp(-4.1 * time) * clamp((time - 0.012) * 36, 0, 1);
      sample[i] = v;
      energy += v * v;
    }
    const scale = 0.85 / Math.sqrt(energy || 1);
    for (let i = 0; i < sample.length; i++) sample[i] *= scale;
  }
  impulseCache.set(ctx, data);
  return data;
}

function transfer(fn) {
  return Float32Array.from({ length: 4097 }, (_, i) => fn(i / 2048 - 1));
}
const saturation = transfer((x) => 0.56 * Math.tanh(5 * x));
const ceiling = transfer((x) =>
  Math.abs(x) <= 0.8 ? x : Math.sign(x) * (0.8 + 0.19 * Math.tanh((Math.abs(x) - 0.8) / 0.19))
);

/** A zero-lookahead soft ceiling after all playback intervals are mixed. */
export function limiter(ctx, out) {
  const limit = ctx.createWaveShaper();
  limit.curve = ceiling;
  limit.connect(out);
  limit.dispose = () => limit.disconnect();
  return limit;
}

/**
 * Return the input node of a rack feeding out. Never modify the destination.
 * Each interval gets its own graph, so scheduling a repeat or seeking across a
 * cut cannot overwrite parameters that are still audible in a prior interval.
 */
export function chain(ctx, out, raw, options = {}) {
  const fx = normalizeFX(raw);
  const { when = ctx.currentTime, offset = 0, beatSeconds = 0.5, duration = 0 } = options;
  const end = offset + duration / beatSeconds;
  const length = options.length ?? end;
  const nodes = [];
  const own = (node) => (nodes.push(node), node);
  const gain = () => own(ctx.createGain());
  const input = gain();
  input.dispose = () => {
    for (const node of nodes) node.disconnect();
    nodes.length = 0;
  };
  const at = (beat) => when + (beat - offset) * beatSeconds;
  function set(param, key, convert = (v) => v) {
    const lane = fx.automation[key];
    if (!lane) {
      param.value = convert(fx[key]);
      return;
    }
    param.setValueAtTime(convert(valueAt(fx, key, offset)), when);
    for (const point of lane) {
      if (point.beat > offset && point.beat < end) {
        param.linearRampToValueAtTime(convert(point.value), at(point.beat));
      }
    }
    if (end > offset) param.linearRampToValueAtTime(convert(valueAt(fx, key, end)), at(end));
  }
  let bus = input;
  function insert(node) {
    bus.connect(node);
    bus = node;
    return node;
  }

  for (const [key, type, hz] of [
    ['highpass', 'highpass'],
    ['low', 'lowshelf', 180],
    ['mid', 'peaking', 1200],
    ['high', 'highshelf', 4800],
    ['cutoff', 'lowpass'],
  ]) {
    if (!active(fx, key)) continue;
    const filter = insert(own(ctx.createBiquadFilter()));
    filter.type = type;
    if (hz) {
      filter.frequency.value = hz;
      filter.Q.value = 0.85;
      set(filter.gain, key);
    } else {
      filter.Q.value = -3;
      set(filter.frequency, key, (v) => Math.min(v, ctx.sampleRate * 0.499));
    }
  }

  if (active(fx, 'drive')) {
    const shaper = own(ctx.createWaveShaper()),
      dry = gain(),
      wet = gain(),
      blend = gain();
    shaper.curve = saturation;
    shaper.oversample = '2x';
    set(dry.gain, 'drive', (v) => 1 - v);
    set(wet.gain, 'drive');
    bus.connect(dry);
    dry.connect(blend);
    bus.connect(shaper);
    shaper.connect(wet);
    wet.connect(blend);
    bus = blend;
  }
  if (active(fx, 'compression')) {
    const comp = insert(own(ctx.createDynamicsCompressor()));
    set(comp.threshold, 'compression', (v) => -36 * v);
    set(comp.ratio, 'compression', (v) => 1 + 11 * v);
    comp.knee.value = 8;
    comp.attack.value = 0.008;
    comp.release.value = 0.16;
    set(insert(gain()).gain, 'compression', (v) => 1 + v * 0.85);
  }
  // A series of taps uses one delay line per spacing, rather than allocating
  // separate lines of increasing length. No feedback can grow indefinitely.
  if (active(fx, 'echo')) {
    const send = gain(),
      blend = gain();
    set(send.gain, 'echo');
    bus.connect(send);
    bus.connect(blend);
    const spacing = fx.echoBeats * beatSeconds;
    // Web Audio limits individual delay lines to under 180 seconds. A very
    // slow preview can require more than one node to reach the next beat.
    const parts = Math.max(1, Math.ceil(spacing / 150));
    let last = send;
    tapLevels.forEach((level) => {
      for (let i = 0; i < parts; i++) {
        const tap = own(ctx.createDelay(spacing / parts + 0.01));
        tap.delayTime.value = spacing / parts;
        last.connect(tap);
        last = tap;
      }
      const attenuate = gain();
      attenuate.gain.value = level;
      last.connect(attenuate);
      attenuate.connect(blend);
    });
    bus = blend;
  }
  if (active(fx, 'reverb')) {
    const send = gain(),
      room = own(ctx.createConvolver()),
      blend = gain();
    room.normalize = false;
    room.buffer = impulse(ctx);
    set(send.gain, 'reverb');
    bus.connect(send);
    send.connect(room);
    room.connect(blend);
    bus.connect(blend);
    bus = blend;
  }
  if (active(fx, 'pan')) set(insert(own(ctx.createStereoPanner())).pan, 'pan');

  set(bus === input ? input.gain : insert(gain()).gain, 'volume');
  // Multiplying two independent gain ramps also handles overlapping fades.
  if (length > 0 && fx.fadeIn) {
    const amp = insert(gain()).gain;
    const size = Math.min(fx.fadeIn, length);
    amp.setValueAtTime(clamp(offset / size, 0, 1), when);
    if (size > offset) amp.linearRampToValueAtTime(1, at(size));
  }
  if (length > 0 && fx.fadeOut) {
    const amp = insert(gain()).gain;
    const size = Math.min(fx.fadeOut, length);
    amp.setValueAtTime(clamp((length - offset) / size, 0, 1), when);
    if (length - size > offset) amp.setValueAtTime(1, at(length - size));
    if (length > offset) amp.linearRampToValueAtTime(0, at(length));
  }
  bus.connect(out);
  return input;
}
