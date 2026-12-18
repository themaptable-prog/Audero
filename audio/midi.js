// Standard MIDI File type 1. One conductor track and a named track per
// layer / instrument pair. Synth recipes and audio remain in .audero files.
import { midiEvents } from './score.js';
import { clamp } from '../core/helpers.js';

const ppq = 480;
const kit = {
  kick: 36,
  snare: 38,
  clap: 39,
  hat: 42,
  tom: 45,
  openhat: 46,
  rim: 37,
  shaker: 70,
  crash: 49,
};
const gm = {
  keys: 4,
  pluck: 45,
  piano: 0,
  organ: 20,
  clav: 7,
  bell: 10,
  lead: 81,
  flute: 73,
  marimba: 12,
  whistle: 78,
  reed: 71,
  bass: 38,
  sub: 39,
  bounce: 36,
  growl: 39,
  cloud: 89,
  'vsco1-piano': 0,
  'vsco1-harp': 46,
  'vsco1-violin': 40,
  'vsco1-pizzicato': 45,
  'vsco1-cello': 42,
  'vsco1-flute': 73,
  'vsco1-trumpet': 56,
  'vsco1-marimba': 12,
  'vsco1-glockenspiel': 9,
  strings: 48,
  sunrise: 90,
  choir: 52,
  tide: 99,
  arcade: 80,
  pulse: 80,
  robot: 85,
  laser: 103,
  chip: 80,
};
const bytes = (n, size) => Array.from({ length: size }, (_, i) => (n >>> (8 * (size - 1 - i))) & 255);
function variable(v) {
  if (!Number.isSafeInteger(v) || v < 0 || v > 0xfffffff)
    throw new Error('This MIDI arrangement is too long. Try exporting a selection.');
  const a = [v & 0x7f];
  while ((v >>>= 7)) a.unshift(0x80 | (v & 0x7f));
  return a;
}
function track(name, events, end) {
  const title = Array.from(new TextEncoder().encode(name));
  const data = [0, 255, 3, ...variable(title.length), ...title];
  let t = 0;
  events.sort((a, b) => a.tick - b.tick || a.order - b.order);
  for (const e of events) {
    data.push(...variable(e.tick - t), ...e.data);
    t = e.tick;
  }
  data.push(...variable(Math.max(0, end - t)), 255, 47, 0);
  return new Blob(['MTrk', new Uint8Array(bytes(data.length, 4)), new Uint8Array(data)]);
}

export function midi(project, options = {}) {
  const score = midiEvents(project, options);
  if (!score.events.length) throw new Error('No playable notes here. Choose WAV or MP3 for recordings.');
  const tickTime = (beat) => Math.round(beat * ppq);
  const end = tickTime(score.length);
  const tempo = clamp(Math.round(60000000 / score.bpm), 1, 0xffffff);
  const conductor = track(
    project.name,
    [
      { tick: 0, order: 0, data: [255, 81, 3, ...bytes(tempo, 3)] },
      { tick: 0, order: 1, data: [255, 88, 4, 4, 2, 24, 8] },
    ],
    end
  );
  const patches = new Map(project.sounds.map((s) => [s.id, s]));
  const names = new Map(project.tracks.map((t) => [t.id, t.name]));
  const parts = new Map(),
    programs = new Map();
  const channels = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15];
  for (const note of score.events) {
    const patch = patches.get(note.soundId);
    const base = patch?.baseId || note.soundId;
    const drum = Object.hasOwn(kit, base);
    const key = JSON.stringify([note.trackId, drum ? 'Drums' : note.soundId]);
    if (!parts.has(key)) {
      const program = Object.hasOwn(gm, base) ? gm[base] : 0;
      if (!drum && !programs.has(program)) programs.set(program, channels[programs.size % channels.length]);
      const ch = drum ? 9 : programs.get(program);
      const title = names.get(note.trackId) + ' / ' + (drum ? 'Drums' : patch?.name || 'Keys');
      // Use the same sound for overflow MIDI programs instead of overwriting
      // another channel's patch at time zero. Note data remains editable.
      const available = [...programs.keys()].indexOf(program) < channels.length;
      const events = drum || !available ? [] : [{ tick: 0, order: 0, data: [192 | ch, program] }];
      parts.set(key, { ch, title, events });
    }
    const { ch, events } = parts.get(key);
    const start = tickTime(note.time);
    const stop = Math.max(start + 1, tickTime(note.time + note.duration));
    const tuning = 12 * (Number(patch?.octave) || 0) + (Number(patch?.tune) || 0);
    const pitch = drum ? kit[base] : clamp(Math.round(note.midi + tuning), 0, 127);
    const vel = clamp(Math.round(note.velocity * 127), 1, 127);
    events.push(
      { tick: start, order: 2, data: [144 | ch, pitch, vel] },
      { tick: stop, order: 1, data: [128 | ch, pitch, 0] }
    );
  }
  const chunks = Array.from(parts.values(), (p) => track(p.title, p.events, end));
  if (chunks.length >= 65535) throw new Error('Too many instrument tracks. Export a smaller range.');
  const header = new Uint8Array([0, 0, 0, 6, 0, 1, ...bytes(chunks.length + 1, 2), ...bytes(ppq, 2)]);
  return new Blob(['MThd', header, conductor, ...chunks], { type: 'audio/midi' });
}
