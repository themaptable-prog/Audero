// Each lane belongs to the original track. Recompute from source positions
// after a resize so displaced neighbours return as soon as space permits.
export function place(t, front) {
  const placed = [];
  const sorted = t.blocks
    .slice()
    .sort((a, b) =>
      a === front ? -1 : b === front ? 1 : (a.lane || 0) - (b.lane || 0) || a.start - b.start
    );
  for (const b of sorted) {
    let lane = 0;
    while (
      placed.some(
        (q) => q.lane === lane && b.start < q.start + q.length - 1e-7 && q.start < b.start + b.length - 1e-7
      )
    )
      lane++;
    b.lane = lane;
    placed.push(b);
  }
  return Math.max(1, ...t.blocks.map((b) => b.lane + 1));
}
export function regionLanes(repeats) {
  const ends = [],
    map = new Map();
  for (const r of [...repeats].sort((a, b) => a.start - b.start || b.end - a.end)) {
    let lane = ends.findIndex((end) => end <= r.start);
    if (lane === -1) lane = ends.length;
    ends[lane] = r.end;
    map.set(r.id, lane);
  }
  return { map, count: Math.max(1, ends.length) };
}
