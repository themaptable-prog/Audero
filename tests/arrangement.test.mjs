import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './modules.mjs';
const { sampleProject, duplicateSource, clip, layer, reconcile } = await load('core/model.js');
const { history } = await load('core/history.js');
const { snap, endBeat } = await load('core/helpers.js');
const { plan } = await load('core/repeats.js');
const { place, regionLanes } = await load('core/lanes.js');
const { compile, locate, midiEvents } = await load('audio/score.js');

test('Each template owns its assets, notes and patches independently', () => {
  const a = sampleProject(),
    b = sampleProject();
  assert.notEqual(a.id, b.id);
  assert.ok(a.tracks.length > 1);
  assert.ok(a.patterns.length);
  assert.ok(a.sounds.length);
  assert.ok(endBeat(a) >= 16);
  const initial = structuredClone(b);
  a.sounds[0].name = 'Edited';
  a.patterns[0].notes[0].midi = 24;
  a.tracks[0].fx.pan = 1;
  assert.deepEqual(b, initial);
  assert.ok(sampleProject('blank').tracks.every((t) => !t.blocks.length));
  for (const key of ['bloom', 'chill', 'beat']) assert.ok(midiEvents(sampleProject(key)).events.length > 0);
});

test('Grid snapping handles coarse, fractional and negative positions', () => {
  assert.equal(snap(3.84, 1), 4);
  assert.equal(snap(3.84, 0.25), 3.75);
  assert.equal(snap(5.091, 0.125), 5.125);
  assert.equal(snap(-2.1, 1), 0);
});

test('Extending a block displaces others and shrinking returns them to their own layer', () => {
  const t = layer(0, 'Bird song');
  const left = clip({ start: 0, length: 2 });
  const right = clip({ start: 2, length: 2 });
  const last = clip({ start: 4, length: 1 });
  t.blocks = [right, last, left];
  assert.equal(place(t), 1);
  left.length = 4.5;
  assert.equal(place(t, left), 2);
  assert.deepEqual([left.lane, right.lane, last.lane], [0, 1, 1]);
  right.length = 3;
  assert.equal(place(t, left), 3);
  left.length = 2;
  right.length = 2;
  assert.equal(place(t, left), 1);
  assert.deepEqual(
    t.blocks.map((b) => b.start),
    [2, 4, 0]
  );
  assert.equal(t.name, 'Bird song');
});

test('A newly placed block gets the front lane, including after a reload', () => {
  const p = sampleProject('blank');
  const t = p.tracks[0];
  const old = clip({ start: 2, length: 3 }),
    front = clip({ start: 3, length: 2 });
  t.blocks.push(old, front);
  place(t, front);
  const restored = reconcile(structuredClone(p));
  assert.deepEqual(
    restored.tracks[0].blocks.map((b) => b.lane),
    [1, 0]
  );
});

test('Independent copies clone editable notes while crops continue to refer to the same audio', () => {
  const p = sampleProject();
  const original = p.tracks.flatMap((t) => t.blocks).find((b) => b.kind === 'pattern');
  const pasted = clip({ kind: 'pattern', ref: original.ref });
  const source = () => p.patterns.find((s) => s.id === original.ref);
  source().notes[0].midi = 53;
  assert.equal(p.patterns.find((s) => s.id === pasted.ref).notes[0].midi, 53);
  duplicateSource(p, pasted);
  assert.notEqual(pasted.ref, original.ref);
  p.patterns.find((s) => s.id === pasted.ref).notes[0].midi = 71;
  assert.equal(source().notes[0].midi, 53);
  const audio = clip({ kind: 'audio', ref: 'shared', trimStart: 0.1, trimEnd: 0.5 });
  duplicateSource(p, audio);
  assert.equal(audio.ref, 'shared');
});

test('Undo restores deleted layers, redo reapplies the deletion and edits fork the history', () => {
  const p = sampleProject();
  const initial = structuredClone(p);
  const notifications = [];
  const state = history(p, (msg) => notifications.push(msg));
  state.commit('No change', () => {});
  assert.equal(state.canUndo, false);
  state.commit('Remove block', (p) => p.tracks[0].blocks.pop());
  state.commit('Remove layer', (p) => p.tracks.splice(0, 1));
  assert.equal(state.project.tracks.length, initial.tracks.length - 1);
  state.undo();
  assert.equal(state.project.tracks[0].blocks.length, initial.tracks[0].blocks.length - 1);
  state.redo();
  assert.equal(state.project.tracks.length, initial.tracks.length - 1);
  state.undo();
  state.undo();
  assert.deepEqual(state.project, initial);
  assert.equal(state.canRedo, true);
  state.commit('New title', (p) => {
    p.name = 'New song';
  });
  assert.equal(state.canRedo, false);
  state.replace(sampleProject('blank'));
  assert.equal(state.canUndo, false);
  assert.equal(state.canRedo, false);
  assert.ok(notifications.length >= 7);
});

test('Failed edits revert completely without adding an undo entry', () => {
  const state = history(sampleProject(), () => {});
  const before = structuredClone(state.project);
  assert.throws(
    () =>
      state.commit('Throw', (p) => {
        p.tracks.length = 0;
        throw Error('abort');
      }),
    /abort/
  );
  assert.deepEqual(state.project, before);
  assert.equal(state.canUndo, false);
});

const region = (start, end, count = 2) => ({ id: 'r' + start + '-' + end, start, end, count });
function sequence(repeats, from = 0, to = 6, enabled = true) {
  return plan({ repeats }, from, to, enabled).flatMap(({ start, end }) =>
    Array.from({ length: end - start }, (_, i) => start + i + 1)
  );
}

test('Independent, nested, and crossing repeats have finite, deterministic playback order', () => {
  assert.deepEqual(sequence([region(0, 2), region(4, 6, 3)]), [1, 2, 1, 2, 3, 4, 5, 6, 5, 6, 5, 6]);
  const nested = [region(1, 3), region(0, 6), region(4, 5, 3)];
  const pass = [1, 2, 3, 2, 3, 4, 5, 5, 5, 6];
  assert.deepEqual(sequence(nested), [...pass, ...pass]);
  const crossing = [region(0, 4), region(2, 6)];
  const original = structuredClone(crossing);
  assert.deepEqual(sequence(crossing), [1, 2, 3, 4, 1, 2, 3, 4, 5, 6, 3, 4, 5, 6]);
  assert.deepEqual(crossing, original);
  assert.deepEqual(sequence(crossing.toReversed()), sequence(crossing));
});

test('A selected range uses only repeats fully contained in the range', () => {
  const repeats = [region(0, 6), region(1, 3)];
  assert.deepEqual(sequence(repeats, 1, 5), [2, 3, 2, 3, 4, 5]);
  assert.deepEqual(sequence(repeats, 1, 5, false), [2, 3, 4, 5]);
  assert.deepEqual(sequence(repeats, 2, 2), []);
  assert.throws(() => plan({ repeats: [region(0, 2, 101), region(0, 4, 101)] }, 0, 4), /repeat|10,000/i);
});

test('Repeat markers that touch reuse a lane while overlaps get separate lanes', () => {
  const [a, b, c] = [region(0, 2), region(1, 4), region(2, 3)];
  const { count, map } = regionLanes([b, c, a]);
  assert.equal(count, 2);
  assert.equal(map.get(a.id), map.get(c.id));
  assert.notEqual(map.get(a.id), map.get(b.id));
});

test('The transport maps boundaries, jumps and wrapping to exact source beats', () => {
  const p = sampleProject('blank');
  p.repeats = [region(1, 3)];
  const score = compile(p, { from: 0, to: 4 });
  assert.equal(score.beats, 6);
  assert.equal(locate(score, 2.75, false).beat, 2.75);
  assert.equal(locate(score, 3, false).beat, 1);
  assert.equal(locate(score, 6, false).beat, 4);
  assert.equal(locate(score, 6.5, true).beat, 0.5);
  assert.equal(locate(score, 6.5, true).pass, 1);
});
