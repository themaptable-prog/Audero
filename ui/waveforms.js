// Compact overview of the notes and envelopes in a synth pattern, or min/max
// PCM peaks for a recording. Derived from source data, never stored in a song.
function envelope(notes, t, lookup, def) {
  let energy = 0;
  for (const n of notes) {
    const dt = t - n.time;
    if (dt < 0 || dt > n.duration) continue;
    const s = lookup.get(n.soundId) || def;
    const a = (s?.attack || 0.004) * 1.8;
    const decay = Math.max(0.06, (s?.decay || 0.45) * 1.2);
    const sustain = s?.sustain ?? 0.25;
    const amp =
      Math.min(1, (dt + 0.012) / a) *
      (sustain + (1 - sustain) * Math.exp((-Math.max(0, dt - a) * 3) / decay));
    energy += amp * (n.velocity ?? 0.8) * (1 - 0.25 * Math.sin(14 * t + n.midi));
  }
  return Math.min(1, Math.sqrt(energy) * 0.87);
}
export function drawWave(canvas, app, track, b) {
  const w = Math.min(6000, canvas.clientWidth),
    h = canvas.clientHeight;
  if (!w || !h) return;
  canvas.width = w * 2;
  canvas.height = h * 2;
  const g = canvas.getContext('2d');
  g.scale(2, 2);
  const p = app.project,
    source = app.buffers.get(b.ref);
  const pat = p.patterns.find((x) => x.id === b.ref);
  const raw = source ? ((b.trimEnd - b.trimStart) * p.bpm) / 60 : (pat?.length ?? b.loopBeats);
  const unit = b.mode === 'stretch' ? b.length : raw / (track.fx.speed * b.fx.speed);
  const step = w > 160 ? 2.3 : 2;
  const lookup = new Map(p.sounds.map((s) => [s.id, s]));
  const notes = pat?.notes || [{ time: 0, midi: b.note || 60, duration: raw }],
    def = lookup.get(pat?.soundId || b.ref);
  const data = source?.getChannelData(0);
  const dur = data ? (b.trimEnd - b.trimStart) * source.sampleRate : 0;
  g.fillStyle = 'rgba(14,19,32,.65)';
  for (let x = 0; x < w; x += step) {
    const pos = ((x / w) * b.length) / unit;
    if (pos >= 1 && b.mode !== 'loop') break;
    const f = b.reverse ? 1 - (pos % 1) : pos % 1;
    let v = 0;
    if (data) {
      const length = Math.max(1, Math.floor((((step / w) * b.length) / unit) * dur)),
        i = Math.floor(b.trimStart * source.sampleRate + f * dur);
      for (let j = 0; j < length; j += Math.max(1, Math.floor(length / 72)))
        v = Math.max(v, Math.abs(data[i + (b.reverse ? -j : j)] || 0));
      v = Math.sqrt(v);
    } else {
      for (let j = 0; j < 3; j++)
        v = Math.max(
          v,
          envelope(notes, ((f + (((j * step) / 3 / w) * b.length) / unit) % 1) * raw, lookup, def)
        );
      v *= 0.68 + 0.32 * Math.abs(Math.sin(x * 32.48 + b.start * 17.6));
    }
    const amp = Math.max(0.5, Math.min(1, v) * h * 0.49);
    g.fillRect(x, h / 2 - amp, step * 0.71, amp * 2);
  }
  if (b.mode === 'loop' && (unit * w) / b.length > 6) {
    g.fillStyle = '#12121a38';
    for (let x = (unit * w) / b.length; x < w - 1; x += (unit * w) / b.length) g.fillRect(x, 0, 1, h);
  }
}
