import { endBeat } from './helpers.js';
// Jumps spend the triggering region's budget. Only strictly contained regions
// refill, which makes crossing repeats finite even when they share endpoints.
export function plan(p, from = 0, to = endBeat(p), repeats = true) {
  if (!(to > from)) return [];
  const regions = (repeats ? p.repeats : [])
    .filter((r) => r.end <= to && r.start >= from && r.end > r.start && r.count > 1)
    .map((r) => ({ ...r, left: r.count - 1 }))
    .sort((a, b) => a.end - b.end || b.start - a.start);
  const spans = [];
  while (from < to) {
    const jump = regions.find((r) => r.left > 0 && r.end > from);
    if (spans.length >= 10000) throw Error('This arrangement exceeds 10,000 jumps. Reduce a repeat count.');
    spans.push({ start: from, end: jump ? jump.end : to });
    if (!jump) break;
    jump.left--;
    for (const r of regions) {
      if (r.start >= jump.start && r.end <= jump.end && (r.start > jump.start || r.end < jump.end))
        r.left = r.count - 1;
    }
    from = jump.start;
  }
  return spans;
}
