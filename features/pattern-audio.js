import { playVoice } from '../audio/synth.js';

// A separate transport keeps draft playback isolated from the arrangement.
export function patternAudio(app, getDraft, onBeat) {
  let ctx, bus, scheduler, animation, origin, seconds, next, click;
  const sounds = new Map(app.project.sounds.map((s) => [s.id, s]));
  const held = new Map();
  const current = () => (bus ? (ctx.currentTime - origin) / seconds : 0);
  function tick(time, accent) {
    const bell = ctx.createOscillator(),
      gain = ctx.createGain();
    bell.frequency.value = accent ? 1150 : 790;
    gain.gain.setValueAtTime(0.09, time);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.055);
    bell.connect(gain).connect(bus);
    bell.start(time);
    bell.stop(time + 0.06);
  }
  function schedule() {
    if (!bus) return;
    const p = getDraft();
    const now = current();
    const until = now + 0.085 / seconds;
    next = Math.max(next, now - 0.01 / seconds);
    for (let i = Math.ceil(next); i < until; i++) {
      if (i < 0 || click) tick(origin + i * seconds, i % 4 === 0);
    }
    const first = Math.max(0, Math.floor(next / p.length));
    for (let bar = first; bar * p.length < until; bar++) {
      for (const n of p.notes) {
        const t = bar * p.length + n.time;
        if (t < next || t >= until) continue;
        const sound = sounds.get(n.soundId || p.soundId);
        if (sound)
          playVoice(
            ctx,
            bus,
            sound,
            n.midi,
            n.velocity,
            origin + t * seconds,
            Math.min(n.duration, p.length - n.time) * seconds,
            { buffers: app.buffers }
          );
      }
    }
    next = until;
  }
  function paint() {
    if (!bus) return;
    const beat = current();
    onBeat(beat < 0 ? beat : beat % getDraft().length);
    animation = requestAnimationFrame(paint);
  }
  function start(at = 0, countIn = false, metronome = false) {
    stop();
    ctx = app.context();
    bus = ctx.createGain();
    bus.gain.value = 0.8;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -12;
    limiter.ratio.value = 10;
    bus.connect(limiter).connect(ctx.destination);
    seconds = 60 / (app.project.bpm * (app.project.fx?.speed || 1));
    next = countIn ? -4 : at;
    origin = ctx.currentTime + 0.045 - next * seconds;
    click = metronome;
    schedule();
    scheduler = setInterval(schedule, 24);
    paint();
  }
  function stop() {
    for (const key of [...held.keys()]) release(key, true);
    held.clear();
    if (!bus) return;
    clearInterval(scheduler);
    cancelAnimationFrame(animation);
    const old = bus;
    bus = null;
    old.gain.setTargetAtTime(0, ctx.currentTime, 0.006);
    setTimeout(() => old.disconnect(), 85);
  }
  function press(key, note) {
    release(key);
    const id = note.soundId || getDraft().soundId;
    const stop = app.engine.preview(id, note.midi, note.soundId ? 0.75 : 8, note.velocity);
    // Brief taps on a key should still produce an audible attack.
    held.set(key, { stop, earliest: performance.now() + (note.soundId ? 260 : 100) });
  }
  function release(key, immediate = false) {
    const item = held.get(key);
    if (!item) return;
    held.delete(key);
    const delay = item.earliest - performance.now();
    if (delay > 0 && !immediate) setTimeout(item.stop, delay);
    else item.stop();
  }
  return { start, stop, current, press, release, metronome: (value) => (click = value) };
}
