import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './modules.mjs';
const { presets, patchFor, playVoice, waveNames, waveAt } = await load('audio/synth.js');

// A recording double checks Web Audio event ordering without speakers or a DOM.
// Audible output and rendering performance require a real browser.
class Parameter {
  last = -1;
  set value(v) {
    assert(Number.isFinite(v));
    this.current = v;
  }
  setValueAtTime(v, t) {
    assert(Number.isFinite(t) && t >= 0 && t >= this.last);
    this.value = v;
    this.last = t;
  }
  exponentialRampToValueAtTime(v, t) {
    assert(v > 0);
    this.setValueAtTime(v, t);
  }
  linearRampToValueAtTime(v, t) {
    this.setValueAtTime(v, t);
  }
  setTargetAtTime(v, t, c) {
    assert(c > 0);
    this.setValueAtTime(v, t);
  }
}

class Node {
  constructor(type) {
    this.type = type;
    for (const k of ['gain', 'frequency', 'Q', 'detune', 'playbackRate', 'delayTime'])
      this[k] = new Parameter();
  }
  connect(node) {
    assert(node instanceof Parameter || node instanceof Node);
  }
  disconnect() {
    this.disconnected = true;
  }
  setPeriodicWave(table) {
    assert(table);
  }
  start(t, offset, duration) {
    assert(t >= 0 && Number.isFinite(t));
    if (offset !== undefined) assert(offset >= 0 && offset < this.buffer.duration);
    if (duration !== undefined) assert(duration > 0 && Number.isFinite(duration));
    this.startArgs = [t, offset, duration];
  }
  stop(t) {
    assert(t >= 0 && Number.isFinite(t));
    this.end = t;
  }
}

function harness() {
  const scheduled = [];
  const ctx = { sampleRate: 44100, currentTime: 0.001 };
  for (const kind of ['Oscillator', 'Gain', 'BiquadFilter', 'BufferSource', 'Delay', 'WaveShaper']) {
    ctx['create' + kind] = () => {
      const node = new Node(kind);
      if (kind === 'Oscillator' || kind === 'BufferSource') scheduled.push(node);
      return node;
    };
  }
  ctx.createPeriodicWave = (re, im) => {
    assert(re.every(Number.isFinite) && im.every(Number.isFinite));
    return { re, im };
  };
  ctx.createBuffer = (channels, frames, rate) => {
    const planes = Array.from({ length: channels }, () => new Float32Array(frames));
    return {
      length: frames,
      sampleRate: rate,
      duration: frames / rate,
      numberOfChannels: channels,
      getChannelData: (i) => planes[i],
    };
  };
  return { ctx, scheduled, out: new Node('Output') };
}

test('Factory IDs are unique and custom wave edits remain independent', () => {
  assert.equal(new Set(presets.map((s) => s.id)).size, presets.length);
  for (const wave of Object.keys(waveNames)) {
    const draw = Array.from({ length: 64 }, (_, i) => Math.max(-1, Math.min(1, waveAt(wave, i / 64))));
    assert(draw.every(Number.isFinite));
    const copy = patchFor({ wave: 'custom', customWave: draw });
    assert.deepEqual(copy.customWave, draw);
    assert.notEqual(copy.customWave, draw);
  }
});

test('Every patch schedules finite, bounded notes, seeks into envelopes, and cancels safely', () => {
  const { ctx, out, scheduled } = harness();
  const drawn = {
    wave: 'custom',
    customWave: Array.from({ length: 64 }, (_, i) => Math.sin((i * Math.PI) / 32)),
    space: 1,
    echo: 1,
  };
  for (const p of [...presets, drawn]) {
    for (const offset of [0, 0.012, 0.03, 0.07, 0.17, 3])
      for (const duration of [0.001, 0.02, 0.3, 1.15, 5.52]) {
        const stop = playVoice(ctx, out, p, 60.25, 0.85, 0.21, duration, { offset });
        assert(scheduled.length > 0, p.name);
        for (const src of scheduled) {
          assert.equal(src.startArgs[0], 0.21);
          assert.equal(src.end, 0.21 + duration);
        }
        stop(0.5);
        stop(0.6);
        for (const src of scheduled) {
          assert(src.end <= 0.525);
          src.onended();
          assert(src.disconnected);
        }
        scheduled.length = 0;
      }
  }
});

test('Sample instruments transpose, crop, reverse and seek without modifying shared PCM', () => {
  const { ctx, out, scheduled } = harness();
  const original = ctx.createBuffer(2, 88200, 44100);
  original.getChannelData(0)[0] = 0.25;
  original.getChannelData(1)[0] = 0.75;
  const buffers = new Map([['take', original]]);
  const sample = { assetId: 'take', trimStart: 0.25, trimEnd: 1.5, root: 60 };
  playVoice(ctx, out, sample, 72, 0.9, 2, 1, { buffers, offset: 0.125 });
  assert.equal(scheduled[0].playbackRate.current, 2);
  assert.equal(scheduled[0].buffer, original);
  assert.deepEqual(scheduled[0].startArgs, [2, 0.5, 1]);
  playVoice(ctx, out, { ...sample, reverse: true }, 60, 0.9, 2, 1, { buffers });
  assert.deepEqual(scheduled[1].startArgs, [2, 0.5, 1.25]);
  for (const ch of [0, 1]) {
    assert.equal(scheduled[1].buffer.getChannelData(ch).at(-1), ch ? 0.75 : 0.25);
    assert.equal(original.getChannelData(ch).at(-1), 0);
  }
  playVoice(ctx, out, sample, 60, 0.9, 2, 1, { buffers, offset: 2 });
  playVoice(ctx, out, sample, 60, 0.9, 2, 1);
  playVoice(ctx, out, presets[0], 60, 0, 2, 1);
  assert.equal(scheduled.length, 2);
});
