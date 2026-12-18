// Pure piano-roll operations. Pattern time is always in quarter-note beats.
export const scales = {
  Pentatonic: [0, 2, 4, 7, 9],
  Major: [0, 2, 4, 5, 7, 9, 11],
  Minor: [0, 2, 3, 5, 7, 8, 10],
  'Minor pentatonic': [0, 3, 5, 7, 10],
  Blues: [0, 3, 5, 6, 7, 10],
  Chromatic: Array.from({ length: 12 }, (_, i) => i),
};
export const pitches = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export const keyBindings = "asdfghjkl;'zxcvbnm,./";
export const noteName = (midi) => pitches[Math.round(midi) % 12] + (Math.floor(Math.round(midi) / 12) - 1);
export const quantize = (value, step) => Math.round(value / step) * step;
export const kitIds = ['kick', 'snare', 'clap', 'hat', 'tom', 'openhat', 'rim', 'shaker', 'crash'];
export const isDrum = (sound) =>
  sound && (kitIds.includes(sound.id) || kitIds.includes(sound.baseId) || sound.category === 'Drums');

// Keep all previously recorded pitches accessible when changing a key or scale.
export function pitchRows(base, scale, notes) {
  const pitches = new Set([...scales[scale].map((x) => x + base), base + 12]);
  const inScale = new Set(pitches);
  for (const n of notes) if (!n.soundId) pitches.add(n.midi);
  return [...pitches]
    .filter((m) => m >= 0 && m <= 127)
    .sort((a, b) => b - a)
    .map((midi) => ({
      midi,
      name: noteName(midi),
      outside: !inScale.has(midi),
    }));
}

export const rowOf = (rows, n) =>
  rows.findIndex((r) => (n.soundId ? r.soundId === n.soundId : !r.soundId && r.midi === n.midi));
export const atRow = (note, row) => {
  const result = { ...note, midi: row.midi };
  if (row.soundId) result.soundId = row.soundId;
  else delete result.soundId;
  return result;
};

export function transform(group, rows, length, step, { dx = 0, dy = 0, stretch = false }) {
  if (!group.length) return [];
  const min = (f) => Math.min(...group.map(f)),
    max = (f) => Math.max(...group.map(f));
  const clip = (v, a, b) => Math.min(b, Math.max(a, v));
  const limit = length - max((n) => n.time + n.duration);
  if (stretch) {
    const delta = clip(dx, Math.min(0, step - min((n) => n.duration)), limit);
    return group.map((n) => ({ ...n, duration: n.duration + delta }));
  }
  const row = (n) => rowOf(rows, n);
  const delta = clip(dx, -min((n) => n.time), limit);
  const shift = clip(dy, -min(row), rows.length - 1 - max(row));
  return group.map((n) => atRow({ ...n, time: n.time + delta }, rows[row(n) + shift]));
}

// A chord may contain several notes at one instant, but only one per pitch/pad.
// Prefer newly pasted or dragged material when replacing an existing note.
export function uniqueNotes(notes, preferred = []) {
  const seen = new Set(preferred);
  const result = new Map();
  const key = (n) => [n.time, n.soundId || '', n.soundId ? '' : n.midi].join('/');
  for (const n of notes) if (!seen.has(n)) result.set(key(n), n);
  for (const n of preferred) result.set(key(n), n);
  return [...result.values()].sort((a, b) => a.time - b.time || a.midi - b.midi);
}

export function starter(name, root, scale, length) {
  const offsets = scales[scale];
  const pitch = (i) => root + offsets[i % offsets.length] + 12 * Math.floor(i / offsets.length);
  const notes = [];
  for (let bar = 0; bar < length; bar += 4) {
    function add(time, midi, duration, velocity = 0.82, soundId) {
      if (bar + time >= length) return;
      const n = { time: bar + time, midi, duration: Math.min(duration, length - bar - time), velocity };
      if (soundId) n.soundId = soundId;
      notes.push(n);
    }
    if (name === 'beat' || name === 'bounce') {
      const drum = (arr, id, vel) => arr.forEach((t) => add(t, 60, 0.5, vel, id));
      drum(name === 'beat' ? [0, 2] : [0, 1.5, 2.5], 'kick', 0.96);
      drum([1, 3], 'snare', 0.79);
      drum([0.5, 1.5, 2.5, 3.5], 'hat', 0.53);
      if (name === 'bounce') drum([1, 3], 'clap', 0.52);
    } else if (name === 'chords') {
      [0, 3, 4, 0].forEach((d, i) => {
        const shift = offsets.length === 12 ? [0, 5, 7, 0][i] : d;
        const intervals = offsets.length === 12 ? [0, 4, 7] : offsets.length === 5 ? [0, 2, 3] : [0, 2, 4];
        intervals.forEach((k) => add(i, pitch(shift + k), 1, 0.62));
      });
    } else if (name === 'arpeggio') {
      [0, 2, 4, 5, 4, 2, 4, 2].forEach((d, i) => add(i / 2, pitch(d), 0.5, i % 2 ? 0.68 : 0.83));
    } else if (name === 'melody') {
      [0, null, 2, 3, null, 4, 3, 2].forEach((d, i) => {
        if (d !== null) add(i / 2, pitch(d), 0.5);
      });
    }
  }
  return notes;
}
