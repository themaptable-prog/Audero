import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Worker as NodeWorker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { load } from './modules.mjs';
const { sampleProject, clip } = await load('core/model.js');
const { pack, unpack, validateProject, descriptor, audioPlanes, readSavedAudio } =
  await load('features/project-file.js');
const { wav } = await load('audio/wav.js');
const { mp3 } = await load('audio/mp3.js');
const { midi } = await load('audio/midi.js');

// Tests need storage-compatible samples, not an audio output device.
class MemoryBuffer {
  constructor({ numberOfChannels, length, sampleRate }) {
    Object.assign(this, { numberOfChannels, length, sampleRate });
    this.planes = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }
  get duration() {
    return this.length / this.sampleRate;
  }
  getChannelData(c) {
    return this.planes[c];
  }
}
globalThis.AudioBuffer = MemoryBuffer;
function tone(channels = 2, length = 44100, rate = 44100) {
  const buffer = new MemoryBuffer({ numberOfChannels: channels, length, sampleRate: rate });
  for (let c = 0; c < channels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < length; i++) data[i] = 0.72 * Math.sin((2 * Math.PI * (440 + c * 120) * i) / rate);
  }
  return buffer;
}
const bytes = async (blob) => Buffer.from(await blob.arrayBuffer());

test('All project templates round-trip through the portable format', async () => {
  for (const template of ['blank', 'beat', 'chill', 'bloom']) {
    const p = sampleProject(template);
    const data = await pack(p, new Map());
    const copy = await unpack(data);
    assert.deepEqual(copy.project, p);
    assert.equal(copy.buffers.size, 0);
  }
});

test('A stereo recording is embedded once, even across multiple cuts and instruments', async () => {
  const p = sampleProject('blank');
  const signal = tone(2, 48000, 48000);
  const recording = { id: 'voice', name: 'Résumé 🎵', duration: signal.duration };
  p.assets.push(recording);
  const buffers = new Map([[recording.id, signal]]);
  for (const start of [0, 0.5]) {
    p.tracks[0].blocks.push(
      clip({
        kind: 'audio',
        ref: recording.id,
        start: start * 8,
        trimStart: start,
        trimEnd: start + 0.4,
        length: 2,
        reverse: start > 0,
      })
    );
  }
  p.sounds.push({
    id: 'voice-key',
    name: 'My voice',
    category: 'My sounds',
    color: '#66eecc',
    assetId: 'voice',
    trimStart: 0.1,
    trimEnd: 0.45,
    root: 60,
  });
  p.tracks[1].blocks.push(clip({ kind: 'sound', ref: 'voice-key', length: 8 }));
  p.repeats = [{ id: 'repeat', start: 2, end: 5, count: 3 }];
  p.fx.automation.volume = [
    { beat: 0, value: 0.6 },
    { beat: 8, value: 0.1 },
  ];
  const data = await pack(p, buffers);
  const raw = await bytes(data);
  assert.equal(raw.toString('ascii', 0, 6), 'AUDERO');
  const payload = raw[7] ? gunzipSync(raw.subarray(8)) : raw.subarray(8);
  const audioStart = 4 + payload.readUInt32LE(0);
  assert.equal(payload.length - audioStart, 48000 * 2 * 4);
  const result = await unpack(data);
  assert.deepEqual(result.project, p);
  assert.deepEqual(result.buffers, buffers);
  assert.notEqual(result.buffers.get('voice'), signal);
});

test('Recovery audio plane encoding preserves mono, stereo and original sample rates', async () => {
  for (const [channels, rate] of [
    [1, 22050],
    [2, 44100],
    [2, 48000],
  ]) {
    const source = tone(channels, 32071, rate);
    const meta = descriptor({ id: 'audio' }, source);
    const blob = new Blob(audioPlanes(source));
    assert.deepEqual(await readSavedAudio(blob, meta), source);
    await assert.rejects(readSavedAudio(blob.slice(0, -2), meta));
  }
});

test('Truncated, foreign or oversized files fail before project replacement', async () => {
  const good = await pack(sampleProject(), new Map());
  await assert.rejects(unpack(good.slice(0, -10)));
  await assert.rejects(unpack(new Blob(['hello'])));
  await assert.rejects(unpack(new Blob(['AUDERO', new Uint8Array([1, 0, 255, 255, 255, 255])])));
  const p = sampleProject();
  p.assets.push({ id: 'unavailable', name: 'Missing recording', duration: 0.5 });
  await assert.rejects(pack(p, new Map()), /missing audio/i);
});

test('Invalid references and malformed numerical fields are rejected', () => {
  for (const mutate of [
    (p) => {
      p.tracks[0].blocks[0].ref = 'missing';
    },
    (p) => {
      p.tracks.push(p.tracks[0]);
    },
    (p) => {
      p.patterns[0].notes[0].time = -1;
    },
    (p) => {
      p.repeats.push({ start: 2, end: 1, count: 3 });
    },
    (p) => {
      p.bpm = Infinity;
    },
    (p) => {
      p.tracks[0].blocks[0].length = 0;
    },
    (p) => {
      p.version = 999;
    },
    (p) => {
      p.extra = JSON.parse('{"__proto__":{}}');
    },
  ]) {
    const p = sampleProject();
    mutate(p);
    assert.throws(() => validateProject(p));
  }
});

test('WAV has correct PCM metadata, channel order, clipping and chunk boundaries', async () => {
  const b = tone(2, 65537, 48000);
  b.planes[0].set([-1.2, 0.5]);
  b.planes[1].set([1.2, -0.5]);
  b.planes[0][65536] = 0.25;
  b.planes[1][65536] = -0.25;
  const data = await bytes(wav(b));
  assert.equal(data.toString('ascii', 0, 4), 'RIFF');
  assert.equal(data.readUInt32LE(4), data.length - 8);
  assert.equal(data.toString('ascii', 8, 12), 'WAVE');
  assert.equal(data.readUInt16LE(20), 1);
  assert.equal(data.readUInt16LE(22), 2);
  assert.equal(data.readUInt32LE(24), 48000);
  assert.equal(data.readUInt16LE(34), 16);
  assert.equal(data.readUInt32LE(40), b.length * 4);
  assert.deepEqual(
    [44, 46, 48, 50].map((i) => data.readInt16LE(i)),
    [-32768, 32767, 16384, -16384]
  );
  assert.equal(data.readInt16LE(data.length - 4), 8192);
  assert.equal(data.readInt16LE(data.length - 2), -8192);
});

// Independent reader for the subset written by the MIDI exporter. Decode
// variable-length delta times so timing drift or partial chunks fail visibly.
function parseMidi(data) {
  assert.equal(data.toString('ascii', 0, 4), 'MThd');
  assert.equal(data.readUInt32BE(4), 6);
  assert.equal(data.readUInt16BE(8), 1);
  const count = data.readUInt16BE(10),
    ppq = data.readUInt16BE(12);
  let offset = 14,
    tempo = 0;
  const notes = [];
  function tickDelta() {
    let v = 0;
    for (let i = 0; i < 4; i++) {
      const x = data.readUInt8(offset++);
      v = v * 128 + (x & 127);
      if (x < 128) return v;
    }
    assert.fail('Invalid MIDI delta');
  }
  for (let i = 0; i < count; i++) {
    assert.equal(data.toString('ascii', offset, offset + 4), 'MTrk');
    const end = offset + 8 + data.readUInt32BE(offset + 4);
    offset += 8;
    let tick = 0,
      finished = false;
    while (offset < end) {
      tick += tickDelta();
      const cmd = data.readUInt8(offset++);
      if (cmd === 255) {
        const type = data.readUInt8(offset++),
          size = tickDelta();
        if (type === 81) tempo = data.readUIntBE(offset, 3);
        if (type === 47) finished = true;
        offset += size;
      } else if ((cmd & 240) === 192) offset++;
      else {
        assert.ok([128, 144].includes(cmd & 240));
        notes.push({
          beat: tick / ppq,
          on: (cmd & 240) === 144,
          channel: cmd & 15,
          pitch: data[offset++],
          velocity: data[offset++],
        });
      }
    }
    assert.equal(offset, end);
    assert.ok(finished);
  }
  assert.equal(offset, data.length);
  return { count, tempo, notes };
}

test('MIDI preserves repeat boundaries, note lengths, pitch and tempo, with drums on channel ten', async () => {
  const p = sampleProject('blank');
  p.bpm = 120;
  p.tracks[0].blocks.push(clip({ kind: 'sound', ref: 'pluck', start: 0, length: 2, note: 65 }));
  p.tracks[1].blocks.push(clip({ kind: 'sound', ref: 'kick', start: 1.25, length: 0.25 }));
  p.repeats = [{ id: 'a', start: 0, end: 2, count: 2 }];
  const { count, tempo, notes } = parseMidi(await bytes(midi(p)));
  assert.equal(count, 3);
  assert.equal(tempo, 500000);
  const plucks = notes.filter((n) => n.pitch === 65);
  assert.deepEqual(
    plucks.filter((n) => n.on).map((n) => n.beat),
    [0, 1, 2, 3]
  );
  assert.deepEqual(
    plucks.filter((n) => !n.on).map((n) => n.beat),
    [1, 2, 3, 4]
  );
  assert.deepEqual(
    notes.filter((n) => n.channel === 9 && n.on).map((n) => [n.beat, n.pitch]),
    [
      [1.25, 36],
      [3.25, 36],
    ]
  );
  const cut = parseMidi(await bytes(midi(p, { from: 1.25, to: 1.5 })));
  assert.equal(cut.notes.length, 4);
  assert.ok(cut.notes.every((n) => (n.on ? n.beat === 0 : n.beat === 0.25)));
  assert.throws(() => midi(sampleProject('blank')), /no playable notes/i);
});

test('The bundled MP3 worker encodes a complete stream at 192 kbps', async () => {
  // This adapter changes only the worker message API. The production worker,
  // including the real WebAssembly encoder, runs unmodified in a Node thread.
  globalThis.Worker = class extends NodeWorker {
    constructor(url) {
      const file = fileURLToPath(url);
      super(
        'require("node:vm").runInThisContext(require("node:fs").readFileSync(' +
          JSON.stringify(file) +
          ',"utf8"))',
        { eval: true }
      );
      this.on('message', (data) => this.onmessage({ data }));
      this.on('error', (error) => this.onerror(error));
    }
  };
  const audio = tone(2, 88200, 44100);
  const data = await bytes(await mp3(audio));
  let offset = 0,
    frames = 0;
  while (offset < data.length) {
    assert.equal(data.readUInt16BE(offset) & 0xfffe, 0xfffa);
    const mode = data.readUInt8(offset + 2);
    assert.equal(mode >> 4, 11);
    assert.equal((mode >> 2) & 3, 0);
    offset += Math.floor((144 * 192000) / 44100) + ((mode >> 1) & 1);
    frames++;
  }
  assert.equal(offset, data.length);
  assert.ok(frames * 1152 >= audio.length && frames * 1152 < audio.length + 3 * 1152);
});
