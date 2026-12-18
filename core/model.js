import { uid } from './helpers.js';
import { place } from './lanes.js';
import { defaults } from '../audio/effects.js';
import { presets } from '../audio/synth.js';

export const colors = [
  '#72e5be',
  '#b89aff',
  '#ffad76',
  '#78bbff',
  '#ff90b8',
  '#eed572',
  '#89d9ed',
  '#b5e687',
];
export function layer(i, name = 'Layer ' + (i + 1), icon = 'waveform') {
  return {
    id: uid(),
    name,
    color: colors[i % colors.length],
    icon,
    locked: false,
    mute: false,
    solo: false,
    fx: defaults(),
    blocks: [],
  };
}
export function clip(data) {
  return {
    id: uid(),
    name: 'New block',
    start: 0,
    length: 1,
    loopBeats: 1,
    lane: 0,
    note: 60,
    mode: 'loop',
    reverse: false,
    ...data,
    fx: { ...defaults(), ...data.fx },
  };
}
export function sampleProject(template = 'bloom') {
  const p = {
    id: uid(),
    version: 1,
    name: 'Midnight Bloom',
    bpm: 108,
    snap: 1,
    tracks: [],
    sounds: structuredClone(presets),
    patterns: [],
    repeats: [],
    assets: [],
    fx: { ...defaults(), volume: 1 },
  };
  const add = (id, name, soundId, length, notes) => p.patterns.push({ id, name, soundId, length, notes });
  const n = (time, midi, duration, velocity = 0.85, soundId) => ({
    time,
    midi,
    duration,
    velocity,
    ...(soundId ? { soundId } : {}),
  });
  const harmony = [
    [57, 60, 64, 67],
    [53, 57, 60, 64],
    [55, 59, 62, 67],
    [52, 55, 59, 62],
  ];
  const chords = () =>
    harmony.flatMap((ch, i) =>
      ch.flatMap((m, j) => [
        n(4 * i + j * 0.016, m, 1.35, 0.76),
        n(4 * i + 1.5 + j * 0.018, m, 0.85, 0.49),
        n(4 * i + 3 + j * 0.014, m, 0.67, 0.61),
      ])
    );
  const kit = (fill) =>
    Array.from({ length: 4 }, (_, i) => {
      const k = i * 4;
      const drums = [0, 2.5, ...(i % 2 ? [1.75] : [])].map((t) => n(k + t, 60, 0.48, 0.94, 'kick'));
      [1, 3].forEach((t) =>
        drums.push(n(k + t, 60, 0.35, 0.64, 'snare'), n(k + t + 0.018, 60, 0.33, 0.42, 'clap'))
      );
      for (let h = 0; h < 8; h++)
        drums.push(n(k + h * 0.5 + (h % 2 ? 0.03 : 0), 60, 0.23, h % 2 ? 0.64 : 0.32, 'hat'));
      if (fill && i === 3)
        for (let h = 0; h < 3; h++) drums.push(n(k + 3.25 + h * 0.25, 60, 0.24, 0.48 + h * 0.15, 'tom'));
      return drums;
    })
      .flat()
      .sort((a, b) => a.time - b.time);
  const bass = harmony.flatMap(([m], i) => [
    n(i * 4, m + 12, 1.35),
    n(i * 4 + 1.5, m + 12, 0.48, 0.65),
    n(i * 4 + 2.5, m + 12, 0.93),
    n(i * 4 + 3.5, m + 19, 0.46, 0.58),
  ]);
  const arp = harmony.flatMap((ch, i) =>
    [0, 2, 1, 3, 2, 0, 1, 2].map((j, k) => n(4 * i + k * 0.5, ch[j] + 12, 0.43, k % 2 ? 0.58 : 0.77))
  );
  const motif = [0, 0.75, 1.5, 2.5, 3, 4.5, 5, 5.5, 6, 7].map((time, i) =>
    n(time, [76, 79, 81, 84, 83, 81, 79, 76, 72, 76][i], i % 3 === 0 ? 0.69 : 0.47, 0.68)
  );
  const pad = harmony.flatMap((ch, i) => ch.map((m) => n(i * 4, m, 3.84, 0.6)));
  add('chords', 'Velvet chords', 'keys', 16, chords());
  add('groove', 'Pocket beat', 'kick', 16, kit(false));
  add('fill', 'Drum fill', 'kick', 16, kit(true));
  add('low', 'Rolling bass', 'bass', 16, bass);
  add('arp', 'Sunlit plucks', 'pluck', 16, arp);
  add('hook', 'Glass melody', 'bell', 8, motif);
  add('pad', 'Soft horizon', 'cloud', 16, pad);
  add(
    'riff',
    'Silk riff',
    'lead',
    8,
    motif.map((v) => ({ ...v, midi: v.midi - 12 }))
  );
  const addTrack = (name, icon, volume, blocks, fx = {}) => {
    const t = layer(p.tracks.length, name, icon);
    Object.assign(t.fx, { volume }, fx);
    for (const [id, at, len, label] of blocks) {
      const pat = p.patterns.find((x) => x.id === id);
      t.blocks.push(
        clip({
          kind: 'pattern',
          ref: id,
          name: label || pat.name,
          start: at,
          length: len || pat.length,
          loopBeats: pat.length,
        })
      );
    }
    p.tracks.push(t);
  };
  if (template === 'blank') {
    p.name = 'Untitled song';
    p.tracks = [layer(0), layer(1), layer(2)];
    return p;
  }
  if (template === 'beat') {
    p.name = 'Fresh beats';
    p.bpm = 96;
    addTrack('Drums', 'drum', 1, [
      ['groove', 0, 16],
      ['fill', 16, 16],
    ]);
    addTrack('Bass', 'guitar', 0.87, [['low', 0, 32]]);
    addTrack('Melody', 'piano', 0.8, []);
    return p;
  }
  addTrack(
    'Keys',
    'piano',
    0.76,
    [
      ['chords', 0],
      ['chords', 16],
      ['chords', 32],
      ['chords', 48],
    ],
    { reverb: 0.16 }
  );
  addTrack('Drums', 'drum', 1.08, [
    ['groove', 0],
    ['fill', 16],
    ['groove', 32],
    ['fill', 48],
  ]);
  addTrack('Bass', 'guitar', 0.9, [
    ['low', 8, 8],
    ['low', 16],
    ['low', 32, 16],
    ['low', 48, 12],
  ]);
  addTrack(
    'Melody',
    'music',
    0.68,
    [
      ['hook', 0, 8],
      ['hook', 16, 16],
      ['riff', 36, 12],
      ['hook', 48, 16],
    ],
    { echo: 0.21, reverb: 0.24 }
  );
  addTrack(
    'Plucks',
    'waveform',
    0.54,
    [
      ['arp', 8, 16],
      ['arp', 32, 16],
      ['arp', 56, 8],
    ],
    { pan: -0.19, echo: 0.12 }
  );
  addTrack(
    'Atmosphere',
    'waves',
    0.58,
    [
      ['pad', 0, 16],
      ['pad', 24, 24],
      ['pad', 48, 16],
    ],
    { reverb: 0.2 }
  );
  if (template === 'chill') {
    p.name = 'Afterglow';
    p.bpm = 82;
    p.tracks = p.tracks.filter((_, i) => [0, 2, 5].includes(i));
    p.tracks.forEach((t) => (t.blocks = t.blocks.slice(0, 2)));
  }
  return p;
}

export function reconcile(p) {
  const keys = new Set();
  p.repeats.forEach((r, i) => {
    if (!r.id || keys.has(r.id)) r.id = uid();
    keys.add(r.id);
    if (typeof r.name !== 'string') r.name = 'Repeat ' + (i + 1);
  });
  for (const t of p.tracks) {
    t.fx = { ...defaults(), ...t.fx };
    if (!/^#[a-f0-9]{6}$/i.test(t.color)) t.color = colors[0];
    for (const b of t.blocks) b.fx = { ...defaults(), ...b.fx };
    place(t);
  }
  p.fx = { ...defaults(), ...p.fx };
  if (![4, 2, 1, 0.5, 0.25, 0.125].includes(p.snap)) p.snap = 1;
  return p;
}
export function duplicateSource(p, b) {
  if (b.kind === 'audio') return;
  const list = b.kind === 'pattern' ? p.patterns : p.sounds;
  const original = list.find((x) => x.id === b.ref);
  if (!original) return;
  const copy = structuredClone(original);
  copy.id = uid();
  copy.name = original.name + ' copy';
  if (b.kind === 'sound') {
    copy.category = 'My sounds';
    copy.baseId = original.baseId || original.id;
  }
  list.push(copy);
  b.ref = copy.id;
}
