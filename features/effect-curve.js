// The visual curve is linear in actual parameter units, matching audio ramps.
// Multi-point lanes always store local beat positions, even on a moved block.
import { controls, valueAt } from '../audio/effects.js';
import { icon } from '../ui/icons.js';
import { clamp } from '../core/helpers.js';

const scale = (key) => (controls[key].unit === '%' ? 100 : 1);
const round = (n) => +n.toFixed(4);
export const shown = (key, n) => round(n * scale(key));
export function quantize(key, value) {
  const { min, max, step } = controls[key];
  const n = step * Math.round(value / step);
  return round(clamp(n, min, max));
}
export function numeric(key, value, label = '') {
  const { label: name, min, max, step, unit } = controls[key];
  return `<span class="fx-number"><input aria-label="${label || name} (${unit})" type="number"
    min="${shown(key, min)}" max="${shown(key, max)}" step="${shown(key, step)}" value="${shown(key, value)}">
    <span>${unit}</span></span>`;
}
export function readNumber(key, field, fallback) {
  const val = field.valueAsNumber;
  return Number.isFinite(val) ? quantize(key, val / scale(key)) : fallback;
}

const laneKeys = Object.keys(controls).filter((k) => controls[k].automate);
export function curveEditor(el, fx, length, first, change) {
  const $ = (selector) => el.querySelector(selector);
  let key = first,
    selected = null,
    drag = null,
    bounds;
  let position = -1;
  const lane = () => fx.automation[key] || [];
  el.innerHTML = `
    <div class="fx-lane-toolbar">
      <select aria-label="Automate a parameter"></select>
      <div class="spacer"></div>
      <button data-action="ramp-up">Rise</button>
      <button data-action="ramp-down">Fall</button>
      <button data-action="clear">Clear lane</button>
    </div>
    <div class="fx-chart">
      <svg role="img" aria-label="Automation over time"></svg>
      <div class="fx-playhead" hidden></div>
    </div>
    <div class="fx-point-bar">
      <button data-action="add">${icon('plus', 16)} Add point</button>
      <label>Point <select aria-label="Selected point" class="fx-point-index"></select></label>
      <label>Beat offset <span class="fx-number"><input type="number" min="0" max="${length}" step="0.0625" class="fx-time"></span></label>
      <label class="fx-point-value"></label>
      <button data-action="remove" aria-label="Remove point" title="Remove point">${icon('trash', 16)}</button>
    </div>
    <div class="fx-hint">Tap the graph to add a point. Drag points to set when and how the sound changes.</div>`;
  const select = $('.fx-lane-toolbar select');
  const chart = $('.fx-chart svg');
  const timeField = $('.fx-time');
  const pointField = $('.fx-point-index');
  const cursor = $('.fx-playhead');
  const remove = $('[data-action=remove]');
  const add = $('[data-action=add]');
  const clear = $('[data-action=clear]');
  let valueField;

  function menu() {
    select.innerHTML = laneKeys
      .map(
        (k) => `<option value="${k}">${controls[k].label}${fx.automation[k]?.length ? ' •' : ''}</option>`
      )
      .join('');
    select.value = key;
    pointField.innerHTML = lane().length
      ? lane()
          .map((_, i) => `<option value="${i}">${i + 1}</option>`)
          .join('')
      : '<option>—</option>';
    pointField.disabled = clear.disabled = !lane().length;
    remove.disabled = timeField.disabled = valueField.disabled = !selected;
    add.disabled = lane().length >= 4096;
  }
  function setCursor(beat) {
    position = beat;
    cursor.hidden = !bounds || beat < 0 || beat > length;
    if (!cursor.hidden) cursor.style.left = bounds.x(beat) + 'px';
  }
  function paint() {
    const w = chart.clientWidth,
      h = chart.clientHeight;
    if (!w || !h) return;
    const { min, max, label, unit } = controls[key];
    const left = 65,
      right = w - 16,
      top = 16,
      bottom = h - 31;
    const x = (b) => left + ((right - left) * b) / length;
    const y = (v) => bottom - ((bottom - top) * (v - min)) / (max - min);
    bounds = { x, y, left, right, top, bottom };
    const points = lane(),
      visible = points.filter((p) => p.beat <= length);
    const line = [
      `M ${left} ${y(valueAt(fx, key, 0))}`,
      ...visible.map((p) => `L ${x(p.beat)} ${y(p.value)}`),
      `L ${right} ${y(valueAt(fx, key, length))}`,
    ].join(' ');
    const slices = w < 440 ? 2 : length > 4 ? 8 : 4;
    const yText = (n) => Math.round(shown(key, n) * 100) / 100 + (unit === '%' ? '%' : ' ' + unit);
    let grid = '';
    for (let i = 0; i <= 4; i++) {
      const val = min + ((max - min) * i) / 4;
      grid += `<line x1="${left}" y1="${y(val)}" x2="${right}" y2="${y(val)}"/>
        <text text-anchor="end" x="${left - 9}" y="${y(val) + 4}">${yText(val)}</text>`;
    }
    for (let i = 0; i <= slices; i++) {
      const beat = (length * i) / slices;
      grid += `<line x1="${x(beat)}" y1="${top}" x2="${x(beat)}" y2="${bottom}"/>
        <text text-anchor="${i === slices ? 'end' : 'middle'}" x="${x(beat)}" y="${h - 9}">${i === 0 ? 'Beat 0' : +beat.toFixed(2)}</text>`;
    }
    chart.setAttribute(
      'aria-label',
      label + ' over ' + length + ' beats, ' + points.length + ' editable points'
    );
    chart.innerHTML = `${grid}
      <path class="fx-area" d="${line} L ${right} ${bottom} L ${left} ${bottom} Z"/>
      <path d="${line}" stroke="var(--accent)" stroke-width="2.5" fill="none"/>
      ${visible
        .map(
          (p) => `<circle cx="${x(p.beat)}" cy="${y(p.value)}" r="${p === selected ? 6.5 : 5}"
          stroke="var(--accent)" stroke-width="2.5" fill="${p === selected ? 'var(--accent)' : 'var(--panel)'}"/>`
        )
        .join('')}`;
    if (selected) {
      pointField.value = points.indexOf(selected);
      timeField.value = round(selected.beat);
      valueField.value = shown(key, selected.value);
    } else {
      timeField.value = valueField.value = '';
    }
    setCursor(position);
  }
  function announce() {
    menu();
    paint();
    change(key);
  }
  function focusLane() {
    selected = lane()[0] || null;
    const label = $('.fx-point-value');
    label.innerHTML = 'Value ' + numeric(key, fx[key], 'Point value');
    valueField = label.querySelector('input');
    valueField.onchange = () => {
      if (!selected) return;
      selected.value = readNumber(key, valueField, selected.value);
      announce();
    };
    menu();
    paint();
  }
  function shift(beat, value) {
    const next = round(clamp(beat, 0, length));
    const points = lane();
    if (!points.some((p) => p !== selected && p.beat === next)) selected.beat = next;
    selected.value = quantize(key, value);
    points.sort((a, b) => a.beat - b.beat);
    paint();
    change(key);
  }
  function insert(beat, value) {
    if (lane().length >= 4096) return;
    const points = (fx.automation[key] ??= []);
    // A single tap midway through a fresh lane should already create motion.
    if (!points.length && beat > 0) points.push({ beat: 0, value: fx[key] });
    selected = points.find((p) => p.beat === beat);
    if (!selected) {
      selected = { beat, value: quantize(key, value) };
      points.push(selected);
      points.sort((a, b) => a.beat - b.beat);
    }
    announce();
  }
  function erase() {
    delete fx.automation[key];
    selected = null;
    announce();
  }
  function ramp(up) {
    const { min, max } = controls[key];
    const a = key === 'volume' ? Math.min(1, fx.volume || 1) : max;
    fx.automation[key] = [
      { beat: 0, value: up ? min : a },
      { beat: length, value: up ? a : min },
    ];
    selected = lane()[1];
    announce();
  }
  function getPointer(e) {
    const r = chart.getBoundingClientRect();
    const { left, right, top, bottom } = bounds;
    const cx = e.clientX - r.left,
      cy = e.clientY - r.top;
    const { min, max } = controls[key];
    const raw = clamp((cx - left) / (right - left), 0, 1) * length;
    const tick = e.shiftKey ? 0.001 : Math.min(0.125, length / 16);
    const beat = round(clamp(Math.round(raw / tick) * tick, 0, length));
    return {
      cx,
      cy,
      beat: cx >= right ? length : beat,
      value: quantize(key, min + ((max - min) * (bottom - cy)) / (bottom - top)),
    };
  }
  chart.onpointerdown = (e) => {
    if (drag !== null || e.button !== 0 || !bounds) return;
    const { cx, cy, beat, value } = getPointer(e);
    const { x, y, left, right, top, bottom } = bounds;
    if (cx < left - 10 || cx > right + 10 || cy < top - 10 || cy > bottom + 10) return;
    let near = null,
      min = e.pointerType === 'touch' ? 23 : 13;
    for (const p of lane()) {
      const dist = Math.hypot(x(p.beat) - cx, y(p.value) - cy);
      if (dist < min) {
        min = dist;
        near = p;
      }
    }
    if (near) {
      selected = near;
      paint();
    } else if (lane().length < 4096) insert(beat, value);
    else return;
    drag = e.pointerId;
    chart.setPointerCapture(drag);
  };
  chart.onpointermove = (e) => {
    if (e.pointerId !== drag || !selected) return;
    const { beat, value } = getPointer(e);
    shift(beat, value);
  };
  chart.onlostpointercapture = () => {
    drag = null;
  };
  timeField.onchange = () => {
    if (selected)
      shift(
        Number.isFinite(timeField.valueAsNumber) ? timeField.valueAsNumber : selected.beat,
        selected.value
      );
  };
  select.onchange = () => {
    key = select.value;
    focusLane();
    change(key, false);
  };
  pointField.onchange = () => {
    selected = lane()[+pointField.value];
    paint();
  };
  add.onclick = () => {
    const points = lane().filter((p) => p.beat <= length);
    let beat = 0;
    if (points.length && points[0].beat === 0) {
      if (points.at(-1).beat < length) beat = length;
      else {
        let gap = 0;
        for (let i = 1; i < points.length; i++) {
          const size = points[i].beat - points[i - 1].beat;
          if (size > gap) {
            gap = size;
            beat = round(points[i - 1].beat + gap / 2);
          }
        }
      }
    }
    insert(beat, valueAt(fx, key, beat));
  };
  remove.onclick = () => {
    const points = lane();
    const i = points.indexOf(selected);
    if (i < 0) return;
    points.splice(i, 1);
    if (!points.length) return erase();
    selected = points[Math.min(i, points.length - 1)];
    announce();
  };
  clear.onclick = erase;
  $('[data-action=ramp-up]').onclick = () => ramp(true);
  $('[data-action=ramp-down]').onclick = () => ramp(false);
  focusLane();
  const observer = new ResizeObserver(paint);
  observer.observe(chart);
  return { setCursor, destroy: () => observer.disconnect() };
}
