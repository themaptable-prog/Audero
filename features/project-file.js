/**
 * Audero portable format, version 1.
 * Header = ASCII "AUDERO", version byte, compression byte (0 raw, 1 gzip).
 * Payload = uint32 LE UTF-8 manifest byte count, JSON { project, sources },
 * then one planar f32le signal per source. Original rates & precision are
 * preserved. Clips / instruments only reference those signals by asset ID.
 */
import { normalizeFX } from '../audio/effects.js';

const marker = [65, 85, 68, 69, 82, 79, 1];
const maxManifest = 32 * 1024 ** 2;
const maxAudio = 2 * 1024 ** 3;
const le = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

function check(ok, reason = 'The project data is damaged or incomplete.') {
  if (!ok) throw new Error(reason);
}

const id = (value) =>
  typeof value === 'string' &&
  /^[\w.:-]{1,180}$/.test(value) &&
  !['__proto__', 'prototype', 'constructor'].includes(value);
const label = (value) => typeof value === 'string' && value.length <= 2048;
const number = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi;
const color = (v) => typeof v === 'string' && /^#[a-f\d]{6}$/i.test(v);
const time = (v) => number(v, 0, 1000000);
const span = (v) => number(v, 1 / 65536, 1000000);

function entities(list, limit) {
  check(Array.isArray(list) && list.length <= limit);
  const result = new Set();
  for (const item of list) {
    check(item && id(item.id) && !result.has(item.id) && label(item.name));
    result.add(item.id);
  }
  return result;
}

// Validate foreign projects before replacing any live state. Preserve unknown
// module metadata, but refuse prototype keys and obviously malformed objects.
function inspect(value, depth = 0) {
  check(depth < 36);
  if (typeof value === 'number') check(Number.isFinite(value));
  if (!value || typeof value !== 'object') return;
  for (const key of Object.keys(value)) {
    check(!['__proto__', 'prototype', 'constructor'].includes(key));
    inspect(value[key], depth + 1);
  }
}

export function validateProject(project) {
  inspect(project);
  check(project?.version === 1, 'This file needs a different version of Audero.');
  check(id(project.id) && label(project.name));
  check(number(project.bpm, 10, 1000) && number(project.snap, 1 / 1024, 64));
  const assets = entities(project.assets, 10000);
  const sounds = entities(project.sounds, 10000);
  const patterns = entities(project.patterns, 50000);
  entities(project.tracks, 1024);
  check(project.tracks.length && project.sounds.length);
  project.fx = normalizeFX(project.fx);
  for (const a of project.assets) check(span(a.duration));
  for (const s of project.sounds) {
    check(color(s.color) && label(s.category));
    if (s.baseId != null) check(id(s.baseId));
    if (s.assetId) check(assets.has(s.assetId));
    if (s.customWave != null)
      check(
        Array.isArray(s.customWave) &&
          s.customWave.length <= 4096 &&
          s.customWave.every((v) => number(v, -1, 1))
      );
    for (const key of ['wave', 'wave2', 'noiseType']) if (s[key] != null) check(id(s[key]));
  }
  for (const p of project.patterns) {
    check(span(p.length) && Array.isArray(p.notes) && p.notes.length <= 200000 && sounds.has(p.soundId));
    for (const n of p.notes) {
      check(
        n &&
          number(n.time, 0, p.length) &&
          span(n.duration) &&
          number(n.midi, 0, 127) &&
          number(n.velocity, 0, 1) &&
          (!n.soundId || sounds.has(n.soundId))
      );
    }
  }
  const blockIds = new Set();
  for (const t of project.tracks) {
    check(color(t.color));
    t.fx = normalizeFX(t.fx);
    entities(t.blocks, 100000);
    for (const b of t.blocks) {
      check(!blockIds.has(b.id) && time(b.start) && span(b.length));
      blockIds.add(b.id);
      check(['audio', 'pattern', 'sound'].includes(b.kind));
      check(
        { audio: assets, pattern: patterns, sound: sounds }[b.kind].has(b.ref),
        'A block refers to a missing sound, pattern or recording.'
      );
      check(['loop', 'trim', 'stretch'].includes(b.mode));
      check(span(b.loopBeats));
      if (b.kind === 'audio') check(time(b.trimStart) && span(b.trimEnd) && b.trimEnd > b.trimStart);
      if (b.note != null) check(number(b.note, 0, 127));
      if (b.lane != null) check(Number.isInteger(b.lane) && number(b.lane, 0, 1024));
      b.fx = normalizeFX(b.fx);
    }
  }
  check(Array.isArray(project.repeats) && project.repeats.length <= 10000);
  for (const r of project.repeats)
    check(
      r &&
        time(r.start) &&
        time(r.end) &&
        r.end > r.start &&
        (!r.id || id(r.id)) &&
        Number.isInteger(r.count) &&
        number(r.count, 1, 10000)
    );
  return project;
}

export function descriptor(asset, buffer) {
  check(buffer, 'Missing audio for “' + asset.name + '”. Reimport the recording.');
  return {
    id: asset.id,
    frames: buffer.length,
    channels: buffer.numberOfChannels,
    sampleRate: buffer.sampleRate,
  };
}

function validateSource(s) {
  check(
    s &&
      id(s.id) &&
      Number.isInteger(s.frames) &&
      number(s.frames, 1, maxAudio / 4) &&
      Number.isInteger(s.channels) &&
      number(s.channels, 1, 32) &&
      number(s.sampleRate, 8000, 192000),
    'Invalid audio header.'
  );
  return s.frames * s.channels * 4;
}

function swapEndian(bytes) {
  for (let i = 0; i < bytes.length; i += 4) {
    const a = bytes[i],
      b = bytes[i + 1];
    bytes[i] = bytes[i + 3];
    bytes[i + 1] = bytes[i + 2];
    bytes[i + 2] = b;
    bytes[i + 3] = a;
  }
}
export function audioPlanes(buffer) {
  return Array.from({ length: buffer.numberOfChannels }, (_, channel) => {
    const view = buffer.getChannelData(channel);
    if (le) return view;
    const bytes = new Uint8Array(view.slice().buffer);
    swapEndian(bytes);
    return bytes;
  });
}

export async function pack(project, buffers) {
  const p = validateProject(JSON.parse(JSON.stringify(project)));
  const sources = p.assets.map((a) => descriptor(a, buffers.get(a.id)));
  check(
    sources.reduce((size, s) => size + validateSource(s), 0) <= maxAudio,
    'This project exceeds 2 GB of decoded audio.'
  );
  const meta = new TextEncoder().encode(JSON.stringify({ project: p, sources }));
  check(meta.length <= maxManifest, 'This arrangement is too large to save as one file.');
  const length = new DataView(new ArrayBuffer(4));
  length.setUint32(0, meta.length, true);
  const pieces = [length, meta];
  for (const source of sources) pieces.push(...audioPlanes(buffers.get(source.id)));
  let body = new Blob(pieces);
  const compress = typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';
  if (compress) body = await new Response(body.stream().pipeThrough(new CompressionStream('gzip'))).blob();
  return new Blob([new Uint8Array([...marker, +compress]), body], { type: 'application/octet-stream' });
}

// Read directly into each destination plane. No intermediate decoded copy
// of a long recording or of the full inflated archive is retained.
function binaryReader(stream) {
  const reader = stream.getReader();
  let pending = new Uint8Array();
  async function chunk() {
    if (pending.length) return true;
    do {
      const { done, value } = await reader.read();
      if (done) return false;
      pending = value;
    } while (!pending.length);
    return true;
  }
  async function fill(bytes) {
    let offset = 0;
    while (offset < bytes.length) {
      check(await chunk(), 'The project ends before all recordings have been read.');
      const count = Math.min(pending.length, bytes.length - offset);
      bytes.set(pending.subarray(0, count), offset);
      pending = pending.subarray(count);
      offset += count;
    }
    return bytes;
  }
  return { fill, end: async () => check(!(await chunk())), cancel: () => reader.cancel().catch(() => {}) };
}

export async function readBuffer(source, reader) {
  validateSource(source);
  const buffer = new AudioBuffer({
    length: source.frames,
    numberOfChannels: source.channels,
    sampleRate: source.sampleRate,
  });
  for (let c = 0; c < source.channels; c++) {
    const plane = buffer.getChannelData(c);
    const bytes = new Uint8Array(plane.buffer, plane.byteOffset, plane.byteLength);
    await reader.fill(bytes);
    if (!le) swapEndian(bytes);
    for (let i = 0; i < plane.length; i++) if (!Number.isFinite(plane[i])) plane[i] = 0;
  }
  return buffer;
}
export async function readSavedAudio(blob, source) {
  const reader = binaryReader(blob.stream());
  try {
    const buffer = await readBuffer(source, reader);
    await reader.end();
    return buffer;
  } finally {
    await reader.cancel();
  }
}
export async function unpack(file) {
  const header = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  check(
    header.length === 8 && marker.every((v, i) => v === header[i]) && header[7] <= 1,
    'Select an Audero project saved as an .audero file.'
  );
  let stream = file.slice(8).stream();
  if (header[7]) {
    check(typeof DecompressionStream !== 'undefined', 'Use a current browser to open compressed projects.');
    stream = stream.pipeThrough(new DecompressionStream('gzip'));
  }
  const reader = binaryReader(stream);
  try {
    const length = new DataView((await reader.fill(new Uint8Array(4))).buffer).getUint32(0, true);
    check(length > 0 && length <= maxManifest, 'Invalid project header.');
    const manifest = JSON.parse(new TextDecoder().decode(await reader.fill(new Uint8Array(length))));
    const project = validateProject(manifest.project);
    const sources = manifest.sources;
    check(Array.isArray(sources) && sources.length === project.assets.length);
    let size = 0;
    for (const [i, s] of sources.entries()) {
      size += validateSource(s);
      check(s.id === project.assets[i].id && size <= maxAudio);
      check(
        Math.abs(s.frames / s.sampleRate - project.assets[i].duration) < 0.05,
        'Recording duration does not match its source.'
      );
    }
    const buffers = new Map();
    for (const s of sources) buffers.set(s.id, await readBuffer(s, reader));
    await reader.end();
    return { project, buffers };
  } finally {
    await reader.cancel();
  }
}
