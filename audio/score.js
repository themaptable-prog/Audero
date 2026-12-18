// Pure musical time. Offline mixing, realtime scheduling and MIDI share this map.
import { clamp, endBeat } from '../core/helpers.js';
import { plan } from '../core/repeats.js';

const speed = (item) => clamp(item?.fx?.speed || 1, 0.25, 4);
const pitch = (item) => clamp(item?.fx?.pitch || 0, -24, 24);
const volume = (item) => item?.fx?.volume ?? 1;

function orderedNotes(pattern, reverse) {
  const result = [];
  for (const n of pattern.notes) {
    const time = Math.max(0, n.time);
    const duration = Math.min(pattern.length - time, n.duration);
    if (!(duration > 0)) continue;
    result.push({
      time: reverse ? Math.max(0, pattern.length - time - duration) : time,
      duration,
      soundId: n.soundId || pattern.soundId,
      midi: n.midi,
      velocity: n.velocity ?? 0.85,
    });
  }
  return result.sort((a, b) => a.time - b.time);
}

export function compile(project, opts = {}) {
  const length = endBeat(project);
  const solo = project.tracks.some((t) => t.solo);
  const patterns = new Map(project.patterns.map((p) => [p.id, p]));
  const assets = new Map(project.assets.map((a) => [a.id, a]));
  const sorted = new Map(),
    clips = [];
  const bpm = project.bpm * speed(project) * clamp(opts.rate || 1, 0.1, 4);
  let min = 0,
    max = opts.trackId ? 0 : length;
  for (const track of project.tracks) {
    if (opts.trackId && track.id !== opts.trackId) continue;
    if (!opts.trackId && !opts.blockId && (track.mute || (solo && !track.solo))) continue;
    for (const block of track.blocks) {
      if (opts.blockId && opts.blockId !== block.id) continue;
      const end = block.start + block.length;
      if (opts.blockId) {
        min = block.start;
        max = end;
      } else if (opts.trackId) max = Math.max(max, end);
      const clip = {
        block,
        track,
        end,
        semitones: pitch(project) + pitch(track) + pitch(block),
        gain: volume(project) * volume(track) * volume(block),
      };
      let original = block.loopBeats || 1;
      if (block.kind === 'pattern') {
        const pat = patterns.get(block.ref);
        if (!pat) continue;
        original = pat.length;
        const key = (block.reverse ? 'r' : 'f') + pat.id;
        if (!sorted.has(key)) sorted.set(key, orderedNotes(pat, block.reverse));
        clip.notes = sorted.get(key);
      } else if (block.kind === 'audio') {
        const trimEnd = block.trimEnd ?? assets.get(block.ref)?.duration;
        original = ((trimEnd - (block.trimStart || 0)) * project.bpm) / 60;
      } else {
        clip.notes = [
          {
            time: 0,
            duration: original,
            soundId: block.ref,
            midi: block.note ?? 60,
            velocity: block.velocity ?? 0.85,
          },
        ];
      }
      if (!(original > 0 && block.length > 0)) continue;
      clip.cycle = block.mode === 'stretch' ? block.length : original / (speed(track) * speed(block));
      clip.scale = clip.cycle / original;
      clip.loop = !block.mode || block.mode === 'loop';
      clips.push(clip);
    }
  }
  if ((opts.trackId || opts.blockId) && !clips.length) throw Error('There are no blocks here to play.');
  const from = Math.max(0, opts.from ?? min),
    to = opts.to ?? max;
  if (!(to > from) || !Number.isFinite(to) || !Number.isFinite(bpm) || bpm <= 0)
    throw Error('Choose a playback range with a start and end.');
  const spans = plan(project, from, to, opts.repeats ?? !opts.blockId);
  let beats = 0;
  const offsets = spans.map(({ start, end }) => {
    const item = { start, end, at: beats };
    beats += end - start;
    return item;
  });
  if (!Number.isFinite(beats) || !(beats > 0)) throw Error('This playback range is empty.');
  return {
    project,
    clips,
    spans: offsets,
    bpm,
    beats,
    length,
    beatSeconds: 60 / bpm,
    sounds: new Map(project.sounds.map((s) => [s.id, s])),
  };
}

// Find the last span whose start has passed, including looped transport passes.
export function locate(score, position, loop) {
  const pass = loop ? Math.max(0, Math.floor(position / score.beats)) : 0;
  const local = position - pass * score.beats;
  let lo = 0,
    hi = score.spans.length;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1;
    if (score.spans[mid].at <= local) lo = mid;
    else hi = mid;
  }
  const span = score.spans[lo];
  return { pass, index: lo, span, beat: clamp(span.start + local - span.at, span.start, span.end) };
}

// Emits only notes audible in [start,end). Offset preserves in-progress notes
// when playback starts in the middle of a clip or jumps at a repeat marker.
export function* notesFor(clip, start, end) {
  const { block, cycle, scale, notes } = clip;
  start = Math.max(start, block.start);
  end = Math.min(end, clip.end);
  if (!notes?.length || !(end > start && cycle > 0)) return;
  const first = Math.floor((start - block.start) / cycle);
  const count = clip.loop ? Math.ceil((end - block.start) / cycle) : 1;
  for (let i = first; i < count; ++i) {
    const base = block.start + i * cycle;
    for (const n of notes) {
      const time = base + n.time * scale;
      if (time >= end - 1e-8) break;
      const finish = Math.min(end, time + n.duration * scale);
      const audible = Math.max(start, time);
      if (n.velocity <= 0 || finish - audible < 1e-8) continue;
      yield {
        time: audible,
        offset: audible - time,
        duration: finish - audible,
        midi: clamp(n.midi + clip.semitones, 0, 127),
        velocity: n.velocity,
        soundId: n.soundId,
        blockId: block.id,
        trackId: clip.track.id,
      };
    }
  }
}

export function midiEvents(project, options = {}) {
  const score = compile(project, options);
  const events = [];
  for (const span of score.spans)
    for (const clip of score.clips) {
      if (clip.block.kind === 'audio') continue;
      for (const n of notesFor(clip, span.start, span.end)) {
        const velocity = clamp(n.velocity * clip.gain, 0, 1);
        if (velocity) events.push({ ...n, velocity, time: span.at + n.time - span.start });
      }
    }
  events.sort((a, b) => a.time - b.time);
  return { bpm: score.bpm, length: score.beats, events };
}
