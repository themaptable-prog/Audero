// Node-based synth shared by the sound designer, sequencer and offline renderer.
// Every voice owns its output gate. Stopping a note never silences another note.
import { presets, voiceDefaults, sampleDefaults } from './presets.js';
export { presets };
const bounds = (n, a, b, fallback = 0) => (Number.isFinite(+n) ? Math.max(a, Math.min(b, +n)) : fallback);
const harmonics = {
  warm: [1, 0.39, 0.23, 0.088, 0.07, 0.04],
  piano: [1, 0.51, 0.39, 0.24, 0.18, 0.13, 0.08, 0.04, 0.025],
  chime: [1, 0.045, 0.32, 0.095, 0.021, 0.018, 0.13, 0.027, 0.018, 0.11],
  organ: [1, 0.64, 0.32, 0.52, 0.02, 0.11, 0, 0.12],
};
export const waveNames = {
  sine: 'Sine',
  triangle: 'Triangle',
  square: 'Square',
  sawtooth: 'Sawtooth',
  warm: 'Warm',
  piano: 'Felt',
  chime: 'Chime',
  organ: 'Organ',
  custom: 'Drawn',
};
const noiseCache = new WeakMap(),
  reverseCache = new WeakMap(),
  shapeCache = new WeakMap();

export function patchFor(sound = {}) {
  const base = sound.assetId ? sampleDefaults : voiceDefaults;
  const p = { ...base, ...sound };
  for (const k of Object.keys(base))
    if (typeof base[k] === 'number' && !Number.isFinite(p[k])) p[k] = base[k];
  for (const k of ['wave', 'wave2']) if (!Object.hasOwn(waveNames, p[k])) p[k] = 'sine';
  if (!Array.isArray(p.customWave) || p.customWave.length !== 64) delete p.customWave;
  else p.customWave = p.customWave.map((v) => bounds(v, -1, 1));
  return p;
}

// Used for the scope display and as a starting shape for hand-drawn waves.
export function waveAt(w, x, custom) {
  x -= Math.floor(x);
  const phi = x * 2 * Math.PI;
  switch (w) {
    case 'triangle':
      return (2 * Math.asin(Math.sin(phi))) / Math.PI;
    case 'square':
      return x < 0.5 ? 1 : -1;
    case 'sawtooth':
      return 2 * (x - Math.round(x));
    case 'custom':
      if (custom) return bounds(custom[Math.floor(x * 64)], -1, 1);
  }
  if (Object.hasOwn(harmonics, w))
    return harmonics[w].reduce((sum, v, i) => sum + Math.sin(phi * (i + 1)) * v, 0) / 1.55;
  return Math.sin(phi);
}

function setShape(ctx, osc, w, custom) {
  if (w === 'custom' && custom) {
    // Real Fourier coefficients for the pencil tool. Omit the DC component.
    const re = new Float32Array(32),
      im = new Float32Array(32);
    for (let k = 1; k < 32; k++)
      for (let i = 0; i < 64; i++) {
        const angle = (i * k * Math.PI) / 32,
          y = bounds(custom[i], -1, 1) / 32;
        re[k] += y * Math.cos(angle);
        im[k] += y * Math.sin(angle);
      }
    osc.setPeriodicWave(ctx.createPeriodicWave(re, im));
  } else if (Object.hasOwn(harmonics, w)) {
    if (!shapeCache.has(ctx)) shapeCache.set(ctx, new Map());
    const cache = shapeCache.get(ctx);
    if (!cache.has(w)) {
      const im = Float32Array.from([0, ...harmonics[w]]);
      cache.set(w, ctx.createPeriodicWave(new Float32Array(im.length), im));
    }
    osc.setPeriodicWave(cache.get(w));
  } else osc.type = w === 'custom' ? 'sine' : w;
}

function noiseBuffer(ctx) {
  if (!noiseCache.has(ctx)) {
    const b = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 1.5), ctx.sampleRate),
      a = b.getChannelData(0);
    // Fixed seed keeps offline rendering and live playback consistent.
    let seed = 19;
    for (let i = 0; i < a.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      a[i] = seed / 2147483648 - 1;
    }
    noiseCache.set(ctx, b);
  }
  return noiseCache.get(ctx);
}

function reverseBuffer(ctx, original) {
  if (!reverseCache.has(original)) {
    const b = ctx.createBuffer(original.numberOfChannels, original.length, original.sampleRate);
    for (let c = 0; c < b.numberOfChannels; c++) {
      const a = b.getChannelData(c);
      a.set(original.getChannelData(c));
      a.reverse();
    }
    reverseCache.set(original, b);
  }
  return reverseCache.get(original);
}

// Evaluate a short envelope at the requested offset and schedule its remaining
// segments. This also handles a playback selection starting partway into a note.
function curve(param, t, offset, rate, points) {
  let [prev, value] = points[0],
    begun = false;
  for (let i = 1; i < points.length; i++) {
    const [time, v, log] = points[i];
    if (time > offset) {
      if (!begun) {
        const f = (offset - prev) / Math.max(0.000001, time - prev);
        param.setValueAtTime(log ? value * Math.pow(v / value, f) : value + (v - value) * f, t);
        begun = true;
      }
      param[log ? 'exponentialRampToValueAtTime' : 'linearRampToValueAtTime'](
        v,
        t + (time - offset) / rate
      );
    }
    prev = time;
    value = v;
  }
  if (!begun) param.setValueAtTime(value, t);
}

const noop = () => {};
export function playVoice(
  ctx,
  out,
  sound,
  midi = 60,
  velocity = 0.85,
  when = ctx.currentTime,
  durationSeconds = 0.65,
  options = {}
) {
  const p = patchFor(sound);
  const duration = bounds(durationSeconds, 0, 86400),
    t = bounds(when, 0, 1e9, ctx.currentTime);
  const rate = bounds(options.rate ?? 1, 0.02, 25, 1),
    offset = bounds(options.offset ?? 0, 0, 86400) * rate;
  const end = t + duration,
    gateTime = offset + duration * rate,
    vel = bounds(velocity, 0, 1);
  if (duration < 0.0005 || !vel) return noop;
  const sample = p.assetId && options.buffers?.get(p.assetId);
  if (p.assetId && !sample) return noop;

  const sources = [];
  const param = (key, lo = 0, hi = 1) => bounds(p[key], lo, hi);
  const pitch = bounds(midi, 0, 145, 60) + param('octave', -4, 4) * 12 + param('tune', -48, 48);
  const hz = (n) => bounds(n, 10, ctx.sampleRate * 0.48);
  const freq = 440 * 2 ** ((pitch - 69) / 12);
  const vca = ctx.createGain(),
    filter = ctx.createBiquadFilter(),
    master = ctx.createGain(),
    bus = ctx.createGain();
  const limit = param('cutoff', 40, 20000);
  filter.type = 'lowpass';
  filter.Q.value = param('resonance', -10, 15);
  curve(filter.frequency, t, offset, rate, [
    [0, hz(limit * 2 ** (param('sweep', -72, 72) / 12))],
    [param('filterTime', 0.002, 10), hz(limit), true],
  ]);
  filter.connect(bus);
  const attack = param('attack', 0.001, 6);
  const decay = param('decay', 0.001, 10);
  const sustain = param('sustain');
  const panOut = ctx.createGain();
  master.connect(panOut);
  panOut.connect(out);
  // A very short, separate gate keeps transients click-free, even for partial notes.
  const fade = Math.min(0.008, duration * 0.35),
    a = Math.min(0.0015, duration * 0.24);
  master.gain.setValueAtTime(0, t);
  const volume = vel * param('gain', 0, 1.5);
  master.gain.linearRampToValueAtTime(volume, t + a);
  master.gain.setValueAtTime(volume, end - fade);
  master.gain.linearRampToValueAtTime(0, end);

  let lfoDepth;
  if (param('wobble', 0, 400) > 0) {
    const lfo = ctx.createOscillator();
    lfoDepth = ctx.createGain();
    lfoDepth.gain.value = param('wobble', 0, 400);
    lfo.frequency.value = param('lfoHz', 0.1, 40) * rate;
    lfo.connect(lfoDepth);
    lfo.start(t);
    sources.push(lfo);
  }

  function pitchControl(src, cents) {
    const sweep = param('bend', -60, 60) * 100;
    curve(src.detune, t, offset, rate, [
      [0, cents + sweep],
      [param('bendTime', 0.001, 10), cents],
    ]);
    if (lfoDepth) lfoDepth.connect(src.detune);
  }

  if (param('noise') < 1) {
    const peaks = [
      [0, 0],
      [attack, 1],
      [attack + decay, Math.max(0.0001, sustain), true],
    ];
    curve(vca.gain, t, offset, rate, peaks);
    const release = ctx.createGain(),
      r = Math.min(param('release', 0.003, 8), gateTime * 0.47);
    const releaseStart = Math.max(attack, gateTime - r);
    if (releaseStart < gateTime)
      curve(release.gain, t, offset, rate, [
        [0, 1],
        [releaseStart, 1],
        [gateTime, 0.001, true],
      ]);
    vca.connect(release);
    const tone = ctx.createGain();
    tone.gain.value = 1 - param('noise');
    release.connect(tone);
    tone.connect(filter);
    if (sample) {
      const start = bounds(p.trimStart ?? 0, 0, sample.duration);
      const stop = bounds(p.trimEnd ?? sample.duration, start, sample.duration, sample.duration);
      const speed = bounds(2 ** ((pitch - param('root', 0, 127)) / 12), 0.015625, 64);
      const read = offset * speed,
        remain = stop - start - read;
      if (remain > 0.00001) {
        const src = ctx.createBufferSource();
        src.buffer = p.reverse ? reverseBuffer(ctx, sample) : sample;
        src.playbackRate.value = speed * rate;
        pitchControl(src, 0);
        src.connect(vca);
        src.start(t, (p.reverse ? sample.duration - stop : start) + read, remain);
        sources.push(src);
      }
    } else {
      const mix = param('mix');
      for (const [wave, ratio, detune, gain] of [
        [p.wave, 1, 0, 1 - mix],
        [p.wave2, 2 ** (param('interval', -48, 48) / 12), param('detune', -100, 100), mix],
      ]) {
        if (gain <= 0) continue;
        const src = ctx.createOscillator(),
          level = ctx.createGain();
        setShape(ctx, src, wave, p.customWave);
        src.frequency.value = hz(freq * ratio);
        pitchControl(src, detune);
        level.gain.value = gain;
        src.connect(level);
        level.connect(vca);
        src.start(t);
        sources.push(src);
      }
    }
  }

  if (param('noise') > 0) {
    const noise = ctx.createBufferSource(),
      color = ctx.createBiquadFilter(),
      amp = ctx.createGain();
    noise.buffer = noiseBuffer(ctx);
    noise.loop = true;
    noise.playbackRate.value = rate;
    color.type = ['lowpass', 'highpass', 'bandpass'].includes(p.noiseType) ? p.noiseType : 'highpass';
    const noisePitch = p.noise > 0.65 ? pitch : bounds(midi, 0, 127, 60);
    color.frequency.value = hz(param('noiseHz', 40, 20000) * 2 ** ((noisePitch - 60) / 12));
    if (p.noise > 0.65) pitchControl(color, 0);
    color.Q.value = 0.65;
    const n = param('noise');
    const peaks = [
      [0, 0],
      [attack, n],
    ];
    if (p.clap || (p.baseId || p.id) === 'clap')
      for (let i = 1; i <= 3; i++)
        peaks.push([attack + 0.011 * i - 0.002, n * 0.07], [attack + 0.011 * i, n]);
    peaks.push([peaks.at(-1)[0] + param('noiseDecay', 0.005, 10), 0.00001, true]);
    curve(amp.gain, t, offset, rate, peaks);
    noise.connect(color);
    color.connect(amp);
    amp.connect(filter);
    noise.start(t, offset % noise.buffer.duration);
    sources.push(noise);
  }
  let dry = bus;
  if (param('drive') > 0) {
    const shape = ctx.createWaveShaper(),
      strength = 1 + param('drive') * 5;
    shape.curve = Float32Array.from(
      { length: 257 },
      (_, i) => Math.tanh(strength * (i / 128 - 1)) / Math.sqrt(strength)
    );
    bus.connect(shape);
    dry = shape;
  }
  dry.connect(master);
  // Feed-forward taps avoid unbounded tails and simplify deterministic export.
  for (const [time, amount] of [
    [0.022, param('space') * 0.43],
    [0.039, param('space') * 0.31],
    [0.064, param('space') * 0.2],
    [0.18, param('echo') * 0.64],
    [0.36, param('echo') * 0.33],
    [0.54, param('echo') * 0.16],
  ]) {
    if (amount === 0 || time >= duration) continue;
    const delay = ctx.createDelay(1),
      gain = ctx.createGain();
    delay.delayTime.value = time;
    gain.gain.value = amount;
    dry.connect(delay);
    delay.connect(gain);
    gain.connect(master);
  }
  let pending = sources.length,
    stopped = false;
  if (!pending) {
    panOut.disconnect();
    return noop;
  }
  for (const src of sources) {
    src.onended = () => {
      src.disconnect();
      if (--pending === 0) panOut.disconnect();
    };
    src.stop(end);
  }
  return function stop(at = ctx.currentTime, release = 0.025) {
    if (stopped) return;
    stopped = true;
    const now = bounds(at, ctx.currentTime, Math.max(ctx.currentTime, end), ctx.currentTime);
    const fadeSeconds = bounds(release, 0.005, 2, 0.025);
    panOut.gain.setTargetAtTime(0, now, fadeSeconds / 6);
    for (const src of sources)
      try {
        src.stop(Math.min(end, now + fadeSeconds));
      } catch {
        /* already finished */
      }
  };
}
