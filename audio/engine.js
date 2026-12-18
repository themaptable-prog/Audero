// Web Audio transport. A single score drives realtime play, previews of draft
// edits and offline exports. All scheduling uses the audio clock, never frame time.
import { compile, locate, notesFor } from './score.js';
import { playVoice, presets } from './synth.js';
import { chain, limiter, tailSeconds } from './effects.js';
import { warpedChunks } from './stretch.js';
import { clamp } from '../core/helpers.js';

const lookAhead = 0.24,
  startDelay = 0.045;
const stock = new Map(presets.map((s) => [s.id, s]));

function click(ctx, out, when, accent) {
  const src = ctx.createOscillator(),
    gain = ctx.createGain();
  src.frequency.value = accent ? 1400 : 920;
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.linearRampToValueAtTime(accent ? 0.19 : 0.13, when + 0.001);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.046);
  src.connect(gain);
  gain.connect(out);
  src.start(when);
  src.stop(when + 0.05);
}

// Generate a stream of recording fragments. An unchanged recording can play
// directly from its shared AudioBuffer, including a repeated crop. Processed
// recordings generate only as much PCM as the lookahead window needs.
function recording(ctx, bus, clip, audio, beat, end, when, beatSeconds, remember) {
  const { block, cycle, loop } = clip;
  const first = Math.max(0, Math.ceil((block.trimStart || 0) * audio.sampleRate - 1e-6));
  const last = Math.min(
    audio.length,
    Math.floor((block.trimEnd ?? audio.duration) * audio.sampleRate + 1e-6)
  );
  if (last <= first) return;
  const span = (last - first) / audio.sampleRate;
  const speed = span / (cycle * beatSeconds);
  const pitch = 2 ** (clip.semitones / 12);
  const elapsed = (beat - block.start) * beatSeconds;
  const duration = Math.min((end - beat) * beatSeconds, loop ? Infinity : span / speed - elapsed);
  if (!(duration > 1e-6)) return;
  const offset = (elapsed * speed) % span;
  const fade = ctx.createGain(),
    edge = Math.min(0.003, duration / 4);
  fade.gain.setValueAtTime(0, when);
  fade.gain.linearRampToValueAtTime(1, when + edge);
  fade.gain.setValueAtTime(1, when + duration - edge);
  fade.gain.linearRampToValueAtTime(0, when + duration);
  fade.connect(bus);
  const direct = !block.reverse && Math.abs(speed - pitch) < 0.00001;
  if (direct) {
    const src = ctx.createBufferSource();
    src.buffer = audio;
    src.playbackRate.value = speed;
    src.loop = loop;
    src.loopStart = first / audio.sampleRate;
    src.loopEnd = last / audio.sampleRate;
    src.connect(fade);
    src.start(when, first / audio.sampleRate + offset);
    src.stop(when + duration);
    remember(when + duration, (at) => src.stop(Math.min(when + duration, at + 0.018)));
    return;
  }
  const chunks = warpedChunks(ctx, audio, {
    first,
    last,
    offset,
    duration,
    speed,
    pitch,
    loop,
    reverse: block.reverse,
  });
  let next = when;
  return (until, now) => {
    while (next < until && next < when + duration) {
      const { value, done } = chunks.next();
      if (done) return true;
      const { offset, buffer } = value;
      const t = when + offset;
      next = t + buffer.duration;
      const finish = Math.min(when + duration, next);
      const begin = Math.max(now, t);
      if (finish <= begin) continue;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(fade);
      src.start(begin, begin - t);
      src.stop(finish);
      remember(finish, (at) => src.stop(Math.min(finish, at + 0.018)));
    }
    return next >= when + duration;
  };
}

function tailLength(score) {
  const tail = (obj) => tailSeconds(obj.fx, score.beatSeconds);
  let longest = 0;
  for (const clip of score.clips) {
    longest = Math.max(longest, tail(clip.block) + tail(clip.track));
  }
  return longest + tail(score.project);
}

function notes(ctx, out, score, clip, start, end, time, buffers, remember) {
  const { beatSeconds: bs } = score;
  const generator = notesFor(clip, start, end);
  let n = generator.next().value;
  return (until, now) => {
    while (n && time(n.time) < until) {
      const event = n;
      n = generator.next().value;
      const t = time(event.time),
        late = Math.max(0, now - t);
      const duration = event.duration * bs - late;
      if (duration <= 0) continue;
      let sound = score.sounds.get(event.soundId) || stock.get(event.soundId);
      if (!sound) continue;
      if (clip.block.reverse && clip.block.kind === 'sound' && sound.assetId)
        sound = { ...sound, reverse: !sound.reverse };
      const stop = playVoice(ctx, out, sound, event.midi, event.velocity, t + late, duration, {
        buffers,
        offset: event.offset * bs + late,
        rate: 1,
      });
      remember(t + late + duration, stop);
    }
    return !n;
  };
}

// One graph per uninterrupted span. Old effect tails continue over a jump
// without competing with new automation on the same AudioParams.
function interval(ctx, out, score, buffers, span, start, startTime, opts, remember) {
  const { beatSeconds: bs, length } = score;
  const time = (beat) => startTime + (beat - start) * bs;
  const buses = [],
    tracks = new Map(),
    jobs = [];
  function rack(parent, fx, beat = start, end = span.end, block = null) {
    const bus = chain(ctx, parent, fx, {
      when: time(beat),
      offset: beat - (block?.start ?? 0),
      beatSeconds: bs,
      duration: (end - beat) * bs,
      length: block?.length ?? length,
      master: parent === out,
    });
    buses.push(bus);
    return bus;
  }
  const master = rack(out, score.project.fx);
  let tick = Math.ceil(start - 1e-8);
  if (opts.metronome)
    jobs.push((until, now) => {
      while (tick < span.end && time(tick) < until) {
        if (time(tick) >= now - 0.012) click(ctx, out, Math.max(now, time(tick)), tick % 4 === 0);
        tick++;
      }
      return tick >= span.end;
    });

  for (const clip of score.clips) {
    const { block, track } = clip;
    const a = Math.max(start, block.start),
      b = Math.min(span.end, clip.end);
    if (!(a < b)) continue;
    let fill;
    jobs.push((until, now) => {
      if (time(a) >= until) return false;
      if (time(b) <= now) return true;
      if (!fill) {
        const audible = Math.max(a, start + (now - startTime) / bs);
        if (!tracks.has(track)) tracks.set(track, rack(master, track.fx));
        const bus = rack(tracks.get(track), block.fx, audible, b, block);
        if (block.kind === 'audio') {
          const audio = buffers.get(block.ref);
          if (!audio) throw Error('Recording missing for “' + block.name + '”. Import its source again.');
          fill = recording(ctx, bus, clip, audio, audible, b, time(audible), bs, remember);
        } else fill = notes(ctx, bus, score, clip, audible, b, time, buffers, remember);
        if (!fill) return true;
      }
      return fill(until, now);
    });
  }
  return {
    end: time(span.end),
    fill(until, now) {
      for (let i = jobs.length - 1; i >= 0; i--) if (jobs[i](until, now)) jobs.splice(i, 1);
    },
    dispose() {
      for (const bus of buses) bus.dispose?.();
    },
  };
}

// Advance a cursor through the expanded repeat plan. Only real-time scheduling
// retains cancellation handles. Offline renders keep their audio graph alive
// naturally through connections to the destination until rendering finishes.
function mixer(ctx, score, buffers, opts, origin, seek = 0, offline = false) {
  const output = ctx.createGain();
  output.connect(ctx.destination);
  const out = limiter(ctx, output),
    tail = tailLength(score);
  const active = new Map(),
    expired = [];
  const remember = offline ? () => {} : (finish, stop) => active.set(stop, finish);
  const bs = score.beatSeconds;
  let { pass, index, beat } = locate(score, seek, opts.loop);
  let current,
    nextClick = -opts.countIn;
  function release(now) {
    for (const [stop, finish] of active) if (finish < now) active.delete(stop);
    while (expired.length && expired[0].end + tail + 0.05 < now) expired.shift().dispose();
  }
  function fill(until) {
    const now = offline ? 0 : ctx.currentTime;
    if (!offline) release(now);
    while (nextClick < 0 && origin + nextClick * bs < until) {
      const when = origin + nextClick * bs;
      if (when >= now - 0.015) click(ctx, out, Math.max(when, now), nextClick % 4 === 0);
      nextClick++;
    }
    while (index < score.spans.length) {
      const span = score.spans[index];
      const when = origin + (pass * score.beats + span.at + beat - span.start) * bs;
      if (when >= until) return;
      if (!current) {
        const first = beat + Math.max(0, now - when) / bs;
        if (first < span.end)
          current = interval(ctx, out, score, buffers, span, first, Math.max(now, when), opts, remember);
      }
      if (current) {
        current.fill(until, now);
        if (current.end > until) return;
        if (!offline) expired.push(current);
        current = null;
      }
      if (++index >= score.spans.length && opts.loop) {
        index = 0;
        pass++;
      }
      if (index < score.spans.length) beat = score.spans[index].start;
    }
  }
  function stop() {
    const at = ctx.currentTime;
    output.gain.setTargetAtTime(0, at, 0.004);
    for (const cancel of active.keys()) {
      try {
        cancel?.(at);
      } catch {
        /* already finished */
      }
    }
    active.clear();
    setTimeout(() => {
      current?.dispose();
      for (const bus of expired) bus.dispose();
      out.dispose?.();
      output.disconnect();
    }, 35);
  }
  return { fill, stop, tail };
}

export function createEngine(app) {
  let session = null;
  const previews = new Set(),
    tails = new Set();
  const previewBuses = new WeakMap();
  function stop() {
    session?.cancel();
    for (const stopPreview of [...previews]) stopPreview();
    for (const stopTail of tails) stopTail();
    tails.clear();
  }
  function play(options = {}, previous = null) {
    const opts = { ...options };
    opts.countIn = opts.countIn === true ? 4 : Math.max(0, Math.round(opts.countIn || 0));
    const ctx = app.context();
    const score = compile(opts.project ?? app.project, opts);
    let seek = 0;
    if (previous) {
      const match = (span) => span && span.start <= previous.beat && span.end > previous.beat;
      const span = match(score.spans[previous.index])
        ? score.spans[previous.index]
        : score.spans.find(match);
      if (span) seek = span.at + previous.beat - span.start;
      opts.countIn = 0;
    }
    stop();
    const origin = ctx.currentTime + startDelay + (opts.countIn - seek) * score.beatSeconds;
    const graph = mixer(ctx, score, app.buffers, opts, origin, seek);
    const end = origin + score.beats * score.beatSeconds;
    let timer, frame;
    const position = () => (ctx.currentTime - origin) / score.beatSeconds;
    const cursor = () => locate(score, Math.max(seek, position()), opts.loop);
    const running = {
      options: opts,
      cursor,
      cancel(natural = false) {
        clearInterval(timer);
        cancelAnimationFrame(frame);
        session = null;
        if (natural && graph.tail > 0) {
          tails.add(graph.stop);
          setTimeout(
            () => {
              if (tails.delete(graph.stop)) graph.stop();
            },
            1000 * graph.tail + 50
          );
        } else graph.stop();
      },
    };
    session = running;
    function pulse() {
      if (running !== session) return;
      const { beat, pass, index } = cursor();
      const remaining = Math.max(0, Math.min(opts.countIn, Math.ceil(-position())));
      opts.onBeat?.(beat, { remaining, pass: pass + 1, index });
      if (running === session) frame = requestAnimationFrame(pulse);
    }
    function schedule() {
      if (running !== session) return;
      try {
        const now = ctx.currentTime;
        graph.fill(now + lookAhead);
        if (!opts.loop && now >= end) {
          running.cancel(true);
          opts.onBeat?.(score.spans.at(-1).end, { remaining: 0, pass: 1 });
          opts.onEnd?.();
        }
      } catch (err) {
        running.cancel();
        app.toast(err.message);
        opts.onEnd?.();
      }
    }
    try {
      graph.fill(ctx.currentTime + lookAhead);
    } catch (error) {
      running.cancel();
      throw error;
    }
    timer = setInterval(schedule, 32);
    frame = requestAnimationFrame(pulse);
  }
  function refresh(options = {}) {
    if (!session) return;
    const { cursor, options: old } = session;
    try {
      play({ ...old, ...options }, cursor());
    } catch (e) {
      stop();
      app.toast(e.message);
      old.onEnd?.();
    }
  }
  function preview(soundId, midi = 60, duration = 0.65, velocity = 0.85) {
    const sound =
      typeof soundId === 'object'
        ? soundId
        : app.project.sounds.find((s) => s.id === soundId) || stock.get(soundId);
    if (!sound) return () => {};
    const ctx = app.context();
    if (!previewBuses.has(ctx)) previewBuses.set(ctx, limiter(ctx, ctx.destination));
    const out = previewBuses.get(ctx);
    const endNote = playVoice(ctx, out, sound, midi, velocity, ctx.currentTime + 0.01, duration, {
      buffers: app.buffers,
    });
    function close() {
      if (!previews.delete(close)) return;
      clearTimeout(timer);
      endNote();
    }
    const timer = setTimeout(close, 1000 * duration + 100);
    previews.add(close);
    return close;
  }
  async function render(options = {}) {
    const opts = { ...options, loop: false, countIn: 0 };
    const score = compile(structuredClone(opts.project ?? app.project), opts);
    const duration = score.beats * score.beatSeconds;
    const sampleRate = 44100;
    const total = duration + (opts.tails === false ? 0 : tailLength(score));
    const frames = Math.ceil(total * sampleRate);
    const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
    if (!Offline) throw Error('Offline audio rendering is unavailable in this browser.');
    if (!Number.isSafeInteger(frames) || frames > 0xffffffff)
      throw Error('This mix exceeds the browser frame limit. Try a shorter selection.');
    let ctx;
    try {
      ctx = new Offline(2, frames, sampleRate);
    } catch {
      throw Error('This mix is too large to render. Try a shorter selection.');
    }
    const graph = mixer(ctx, score, app.buffers, opts, 0, 0, true);
    opts.onProgress?.(0);
    // Yield while scheduling large arrangements to keep the progress UI responsive.
    let lastYield = performance.now();
    for (let t = 0; t < duration; t += 2) {
      graph.fill(Math.min(t + 2, duration) + 1e-7);
      if (performance.now() - lastYield > 30) {
        opts.onProgress?.(0.35 * Math.min(1, (t + 2) / duration));
        await new Promise((resolve) => setTimeout(resolve, 0));
        lastYield = performance.now();
      }
    }
    opts.onProgress?.(0.35);
    const timer = setInterval(() => opts.onProgress?.(0.35 + (0.64 * ctx.currentTime) / total), 120);
    try {
      const rendered = await ctx.startRendering();
      opts.onProgress?.(1);
      return rendered;
    } finally {
      clearInterval(timer);
    }
  }
  return {
    play,
    stop,
    preview,
    render,
    refresh,
    get playing() {
      return !!session;
    },
  };
}
