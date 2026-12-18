import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './modules.mjs';
const { starter, transform, uniqueNotes, pitchRows, noteName, scales, quantize, rowOf } =
  await load('features/pattern-model.js');
const { sampleProject, clip } = await load('core/model.js');
const { midiEvents, compile, notesFor } = await load('audio/score.js');
const { normalizeFX, valueAt } = await load('audio/effects.js');

test('Melodic starters respect scale lock and a partial final bar', () => {
  for (const scale of Object.keys(scales))
    for (const type of ['melody', 'chords', 'arpeggio']) {
      const notes = starter(type, 60, scale, 5.25);
      assert.ok(notes.length);
      for (const n of notes) {
        assert.ok(scales[scale].includes((n.midi - 60) % 12));
        assert.ok(n.duration > 0 && n.time + n.duration <= 5.25);
      }
    }
  assert.equal(noteName(60), 'C4');
  assert.equal(quantize(1.33, 0.25), 1.25);
});

test('Scale changes preserve access to recorded out-of-scale notes', () => {
  const rows = pitchRows(60, 'Pentatonic', [{ midi: 61 }, { midi: 96 }, { midi: 57, soundId: 'kick' }]);
  assert.equal(rows[rowOf(rows, { midi: 61 })].outside, true);
  assert.equal(rows[rowOf(rows, { midi: 60 })].outside, false);
  assert.equal(rows[rowOf(rows, { midi: 96 })].outside, true);
  assert.equal(rowOf(rows, { midi: 57 }), -1);
});

test('Moving and stretching a group keeps relative positions and clamps to the pattern', () => {
  const rows = pitchRows(60, 'Major', []);
  const group = [
    { time: 0.5, midi: 62, duration: 0.5 },
    { time: 2, midi: 64, duration: 1 },
  ];
  const moved = transform(group, rows, 4, 0.25, { dx: 8, dy: 8 });
  assert.deepEqual(moved, [
    { time: 1.5, midi: 60, duration: 0.5 },
    { time: 3, midi: 62, duration: 1 },
  ]);
  assert.deepEqual(
    transform(group, rows, 4, 0.25, { dx: -10, dy: -10 }).map((n) => [n.time, n.midi]),
    [
      [0, 71],
      [1.5, 72],
    ]
  );
  assert.deepEqual(
    transform(group, rows, 4, 0.25, { dx: 4, stretch: true }).map((n) => n.duration),
    [1.5, 2]
  );
  assert.deepEqual(
    transform(group, rows, 4, 0.25, { dx: -4, stretch: true }).map((n) => n.duration),
    [0.25, 0.75]
  );
  assert.deepEqual(
    group.map((n) => n.time),
    [0.5, 2]
  );
});

test('Pasting prioritises the edited note while preserving chords and simultaneous drum hits', () => {
  const melody = { time: 0, midi: 60, duration: 1 };
  const pasted = { ...melody, duration: 0.25 };
  const notes = uniqueNotes(
    [melody, { ...melody, midi: 64 }, { ...melody, soundId: 'kick' }, { ...melody, soundId: 'hat' }],
    [pasted]
  );
  assert.equal(notes.length, 4);
  assert.ok(notes.includes(pasted));
  assert.ok(!notes.includes(melody));
  assert.equal(starter('beat', 60, 'Major', 4).filter((n) => n.soundId === 'snare').length, 2);
});

function song() {
  const p = sampleProject('blank');
  p.bpm = 100;
  const pat = {
    id: 'duet',
    name: 'Two notes',
    length: 2,
    soundId: 'pluck',
    notes: [
      { time: 0, duration: 1, midi: 60, velocity: 1 },
      { time: 1.5, duration: 0.5, midi: 64, velocity: 0.8 },
    ],
  };
  p.patterns = [pat];
  const track = p.tracks[0],
    b = clip({ kind: 'pattern', ref: pat.id, length: 4, loopBeats: 2 });
  track.blocks.push(b);
  return { p, track, b };
}

test('The scheduler distinguishes looping, trimming, stretching and reversing', () => {
  const { p, b } = song();
  const notes = () => midiEvents(p).events.map((n) => [n.time, n.duration, n.midi]);
  assert.deepEqual(notes(), [
    [0, 1, 60],
    [1.5, 0.5, 64],
    [2, 1, 60],
    [3.5, 0.5, 64],
  ]);
  b.mode = 'trim';
  assert.deepEqual(notes(), [
    [0, 1, 60],
    [1.5, 0.5, 64],
  ]);
  b.mode = 'stretch';
  assert.deepEqual(notes(), [
    [0, 2, 60],
    [3, 1, 64],
  ]);
  b.reverse = true;
  assert.deepEqual(notes(), [
    [0, 1, 64],
    [2, 2, 60],
  ]);
});

test('Mid-note seeking preserves offsets and slices note ends at selection edges', () => {
  const { p } = song();
  const { clips } = compile(p);
  const events = [...notesFor(clips[0], 0.5, 1.75)];
  assert.deepEqual(
    events.map((n) => [n.time, n.offset, n.duration]),
    [
      [0.5, 0.5, 0.5],
      [1.5, 0, 0.25],
    ]
  );
  assert.deepEqual(
    midiEvents(p, { from: 0.5, to: 1.75 }).events.map((n) => n.time),
    [0, 1]
  );
});

test('Playback rate, project tempo, pitch, volume and clip speed are independent', () => {
  const { p, b, track } = song();
  p.fx = { ...p.fx, volume: 0.75, speed: 1.2, pitch: -12 };
  track.fx = { ...track.fx, volume: 0.5, speed: 0.5, pitch: 7 };
  b.fx = { ...b.fx, volume: 0.5, speed: 4, pitch: 2 };
  const score = midiEvents(p, { rate: 0.5 });
  assert.equal(score.bpm, 60);
  assert.equal(score.events.length, 8);
  const first = score.events[0];
  assert.deepEqual([first.midi, first.velocity, first.duration], [57, 0.1875, 0.5]);
  assert.equal(p.bpm, 100);
});

test('Solo and mute filter the mix, while explicit block and track exports isolate their target', () => {
  const { p, b, track } = song();
  const other = p.tracks[1];
  other.blocks.push(clip({ kind: 'sound', ref: 'bell', start: 2, note: 66 }));
  other.solo = true;
  track.mute = true;
  assert.deepEqual(
    midiEvents(p).events.map((n) => n.midi),
    [66]
  );
  assert.equal(midiEvents(p, { trackId: track.id }).events.length, 4);
  assert.equal(midiEvents(p, { blockId: b.id }).events.length, 4);
  assert.deepEqual(
    midiEvents(p, { blockId: other.blocks[0].id }).events.map((n) => n.time),
    [0]
  );
});

test('Automation interpolation is bounded and duplicate times retain the last point', () => {
  const rack = normalizeFX({
    pan: 20,
    pitch: -150,
    automation: {
      pan: [
        { beat: 2, value: 0.5 },
        { beat: 0, value: -1 },
        { beat: 2, value: 1 },
        { beat: -1, value: 0 },
      ],
      speed: [{ beat: 1, value: 3 }],
    },
  });
  assert.equal(rack.pan, 1);
  assert.equal(rack.pitch, -24);
  assert.deepEqual(rack.automation.pan, [
    { beat: 0, value: -1 },
    { beat: 2, value: 1 },
  ]);
  assert.equal(rack.automation.speed, undefined);
  assert.equal(valueAt(rack, 'pan', 1), 0);
  assert.equal(valueAt(rack, 'pan', 10), 1);
});
