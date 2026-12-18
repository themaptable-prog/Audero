export const uid = () =>
  globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
export const esc = (text) =>
  String(text ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
export const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
export function endBeat(p) {
  let last = 4;
  for (const t of p.tracks) for (const b of t.blocks) last = Math.max(last, b.start + b.length);
  for (const r of p.repeats) last = Math.max(last, r.end);
  return last;
}
export const snap = (v, s = 1) => Math.round(Math.max(0, v) / s) * s;
export function positionText(b) {
  return (
    Math.floor(b / 4) +
    1 +
    '.' +
    (Math.floor(b % 4) + 1) +
    (b % 1 ? ' + ' + Math.round((b % 1) * 1000) / 1000 : '')
  );
}
export const lengthText = (b) =>
  b % 4 === 0
    ? b / 4 + ' bar' + (b === 4 ? '' : 's')
    : Number(b.toFixed(3)) + ' beat' + (b === 1 ? '' : 's');
