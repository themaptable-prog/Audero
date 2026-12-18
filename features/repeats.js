import { uid, esc, endBeat, lengthText, clamp } from '../core/helpers.js';
import { plan } from '../core/repeats.js';
import { icon } from '../ui/icons.js';

// Song positions are zero-based quarter notes internally. A displayed bar and
// beat are one-based. The end field is the first position after the selection.
const split = (beat) => [Math.floor(beat / 4) + 1, +((beat % 4) + 1).toFixed(8)];
const position = (beat) => {
  const [bar, step] = split(beat);
  return 'Bar ' + bar + ', beat ' + step;
};
export function rangeText({ start, end }) {
  if (start % 4 === 0 && end % 4 === 0) {
    if (end - start === 4) return 'Bar ' + (start / 4 + 1);
    return 'Bars ' + (start / 4 + 1) + '–' + end / 4;
  }
  return position(start) + ' to ' + position(end);
}
export function timecode(seconds) {
  const ms = Math.round(seconds * 1000);
  return (
    Math.floor(ms / 60000) +
    ':' +
    String(Math.floor(ms / 1000) % 60).padStart(2, '0') +
    '.' +
    String(ms % 1000).padStart(3, '0')
  );
}
export function playbackOrder(p) {
  const spans = plan(p);
  const secondsPerBeat = 60 / (p.bpm * (p.fx?.speed || 1));
  const names = new Map(p.repeats.map((r) => [r.start + '-' + r.end, r.name]));
  let beats = 0;
  const rows = spans.map(({ start, end }, i) => {
    const at = beats * secondsPerBeat;
    beats += end - start;
    const next = spans[i + 1];
    const jump = next ? names.get(next.start + '-' + end) || 'Repeat' : null;
    return { start, end, at, jump };
  });
  return { beats, seconds: beats * secondsPerBeat, rows };
}

function numericPosition(label, prefix, beat) {
  const [bar, step] = split(beat);
  return `<fieldset><legend>${label}</legend>
    <label>Bar<input data-field="${prefix}-bar" type="number" min="1" max="250001" step="1" value="${bar}"></label>
    <label>Beat<input data-field="${prefix}-beat" type="number" min="1" max="4.99999999" step="any" value="${step}"></label>
  </fieldset>`;
}

function readPosition(el, key) {
  const bar = el.querySelector('[data-field=' + key + '-bar]').valueAsNumber;
  const beat = el.querySelector('[data-field=' + key + '-beat]').valueAsNumber;
  if (!Number.isInteger(bar) || bar < 1) throw Error('Use whole bar numbers starting at 1.');
  if (!Number.isFinite(beat) || beat < 1 || beat >= 5)
    throw Error('Use a beat from 1 up to 5. Decimal beats such as 2.5 work too.');
  return +((bar - 1) * 4 + (beat - 1)).toFixed(8);
}

// All preview logic runs on draft repeats. Saving or deleting creates one
// history operation. No sound data or pattern data is duplicated.
export function open(app, id, optionalRange, overview = false) {
  app.stop();
  const dialog = app.dialog('Repeat sections', { width: 780, onClose: () => stop() });
  const el = document.createElement('div');
  dialog.el.append(el);
  el.className = 'rp-editor';
  const $ = (s) => el.querySelector(s);
  const all = (s) => el.querySelectorAll(s);
  let editing = null,
    savedId = null,
    initial = null,
    dirty = false;
  let preview,
    draft,
    order,
    visible = 25;
  const regions = () => app.project.repeats;
  const previewIcon = (type) =>
    preview === type
      ? icon('stop', 15) + ' Stop'
      : icon('play', 15) + (type === 'all' ? ' Play all' : ' Play section');
  function sync() {
    for (const button of all('[data-listen]')) {
      button.innerHTML = previewIcon(button.dataset.listen);
      button.classList.toggle('on', button.dataset.listen === preview);
    }
  }
  function stop() {
    if (preview) app.engine.stop();
    preview = null;
    sync();
  }
  function play(type) {
    const was = preview;
    stop();
    if (was === type || !draft) return;
    const opts = {
      project: draft,
      repeats: true,
      onEnd: () => {
        preview = null;
        sync();
      },
    };
    if (type === 'section') Object.assign(opts, { from: editing.start, to: editing.end });
    try {
      app.engine.play(opts);
      preview = type;
      sync();
    } catch (e) {
      app.toast(e.message);
    }
  }
  function createRange() {
    const p = app.project;
    const range = optionalRange || app.selection;
    if (range?.end > range?.start) return { start: range.start, end: range.end };
    if (app.block) return { start: app.block.start, end: app.block.start + app.block.length };
    const start = Math.max(0, Math.floor((app.position || 0) / 4) * 4);
    return { start, end: start + Math.max(4, Math.min(16, endBeat(p) - start)) };
  }
  function edit(existing = null) {
    savedId = existing?.id || null;
    editing = existing
      ? { ...existing }
      : {
          id: uid(),
          name: 'Repeat ' + (regions().length + 1),
          count: 2,
          ...createRange(),
        };
    initial = { ...editing };
    dirty = false;
    render();
  }
  function showAll() {
    editing = savedId = initial = null;
    dirty = false;
    render();
  }
  function read() {
    if (!editing) return;
    const start = readPosition(el, 'start'),
      end = readPosition(el, 'end');
    if (end <= start) throw Error('Place the end after the start of the repeat.');
    if (end > 1000000) throw Error('The end exceeds the project position limit.');
    const count = $('[data-count]').valueAsNumber;
    if (!Number.isInteger(count) || count < 1 || count > 10000)
      throw Error('Choose between 1 and 10,000 plays.');
    const name = $('[data-name]').value.trim() || initial.name || 'Repeat';
    Object.assign(editing, { name, start, end, count });
  }
  function buildOrder() {
    const p = app.project,
      repeats = regions().slice();
    if (editing) {
      const index = repeats.findIndex((r) => r.id === savedId);
      if (index === -1) repeats.push({ ...editing });
      else repeats[index] = { ...editing };
    }
    draft = { ...p, repeats };
    order = playbackOrder(draft);
    const text = lengthText(order.beats) + ' · ' + timecode(order.seconds);
    $('[data-duration]').textContent = text;
    if (editing)
      $('[data-summary]').textContent =
        rangeText(editing) + ' · ' + lengthText(editing.end - editing.start) + ' per pass';
    if ($('details').open) drawRows();
  }
  function update() {
    stop();
    let error = '';
    try {
      read();
      buildOrder();
    } catch (e) {
      error = e.message;
      draft = order = null;
      $('[data-duration]').textContent = 'Unavailable';
      $('[data-list]').replaceChildren();
      if ($('[data-summary]')) $('[data-summary]').textContent = '';
    }
    $('[role=alert]').textContent = error;
    for (const b of all('[data-listen],[data-save]')) b.disabled = !!error;
  }
  function drawRows() {
    if (!order) return;
    const list = $('[data-list]'),
      rows = order.rows;
    const sourceLength = endBeat(draft);
    list.innerHTML = rows
      .slice(0, visible)
      .map(
        (r) => `
      <div class="rp-span">
        <time>${timecode(r.at)}</time>
        <div class="rp-source"><span>${rangeText(r)}</span>
          <div><b style="left:${(100 * r.start) / sourceLength}%;width:${(100 * (r.end - r.start)) / sourceLength}%"></b></div>
        </div>
        <span class="rp-jump">${r.jump ? icon('repeat', 15) + ' ' + esc(r.jump) : 'End'}</span>
      </div>`
      )
      .join('');
    if (rows.length > visible) {
      const button = document.createElement('button');
      button.textContent = 'Show ' + Math.min(25, rows.length - visible) + ' more';
      button.onclick = () => {
        visible += 25;
        drawRows();
      };
      list.append(button);
    }
  }
  function listMarkup() {
    const sorted = regions()
      .slice()
      .sort((a, b) => a.start - b.start || b.end - a.end);
    return `<div class="rp-line"><h3>Sections (${sorted.length})</h3><button class="primary" data-add>${icon('plus', 16)} New repeat</button></div>
      ${
        sorted.length
          ? `<div class="rp-regions">${sorted
              .map(
                (r, i) => `
          <button data-id="${esc(r.id)}">
            <b class="ellipsis">${esc(r.name || 'Repeat ' + (i + 1))}</b>
            <span>${rangeText(r)}</span><strong>×${r.count}</strong>${icon('edit', 16)}
          </button>`
              )
              .join('')}</div>`
          : '<p class="muted">Choose New repeat to play part of the arrangement more than once.</p>'
      }`;
  }
  function fieldsMarkup() {
    return `<div class="rp-line">
      <h3>${savedId ? 'Edit repeat' : 'New repeat'}</h3>
      <button class="ghost" data-overview>${icon('layers', 16)} All repeats (${regions().length})</button>
    </div>
    <div class="rp-fields">
      <label class="rp-name">Name<input data-name maxlength="90" value="${esc(editing.name)}"></label>
      <label>Plays<input data-count type="number" min="1" max="10000" step="1" value="${editing.count}"></label>
    </div>
    <div class="rp-range">
      ${numericPosition('Start at', 'start', editing.start)}
      ${numericPosition('End before', 'end', editing.end)}
    </div>
    <div class="rp-line">
      <strong data-summary></strong>
      <button data-listen="section"></button>
    </div>`;
  }
  function render() {
    stop();
    visible = 25;
    el.innerHTML = `${editing ? fieldsMarkup() : listMarkup()}
      <div class="rp-line rp-total">
        <div><div class="muted">Full arrangement</div><strong data-duration></strong></div>
        <button data-listen="all"></button>
      </div>
      <div role="alert"></div>
      <details ${editing ? '' : 'open'}>
        <summary>Playback order</summary>
        <div data-list></div>
        <p class="muted">Times include project speed and exclude effect tails. Each pass ends at the next jump or the end of the song.</p>
      </details>
      <p class="rp-note">The play count includes the first pass. Repeating a section resets repeats entirely inside it. Overlapping sections keep their own remaining plays.</p>
      <div class="rp-bottom">
        ${savedId ? `<button class="danger ghost" data-delete>${icon('trash', 16)} Delete</button>` : ''}
        <div class="spacer"></div>
        <button data-close>${editing ? 'Cancel' : 'Done'}</button>
        ${editing ? `<button class="primary" data-save>${savedId ? 'Save changes' : 'Add repeat'}</button>` : ''}
      </div>`;
    for (const b of all('[data-listen]')) b.onclick = () => play(b.dataset.listen);
    for (const b of all('[data-id]')) b.onclick = () => edit(regions().find((r) => r.id === b.dataset.id));
    for (const field of all('input'))
      field.oninput = () => {
        dirty = true;
        update();
      };
    if ($('[data-add]')) $('[data-add]').onclick = () => edit();
    if ($('[data-overview]'))
      $('[data-overview]').onclick = async () => {
        stop();
        if (!dirty || (await app.confirm('Discard changes to this repeat and show all sections?')))
          showAll();
      };
    $('details').ontoggle = () => {
      if ($('details').open) drawRows();
    };
    $('[data-close]').onclick = () => dialog.close();
    if ($('[data-delete]'))
      $('[data-delete]').onclick = async () => {
        stop();
        if (
          !(await app.confirm(
            'Delete the repeat “' + initial.name + '”? The music inside it will stay in the project.',
            true
          ))
        )
          return;
        app.commit('Delete repeat', (p) => {
          p.repeats = p.repeats.filter((r) => r.id !== savedId);
        });
        showAll();
      };
    if ($('[data-save]'))
      $('[data-save]').onclick = () => {
        update();
        if (!draft) return;
        if (app.ui) app.ui.selection = null;
        app.commit(savedId ? 'Edit repeat' : 'Add repeat', (p) => {
          p.repeats = draft.repeats;
        });
        dialog.close();
      };
    update();
  }
  if (overview) showAll();
  else edit(id != null ? regions().find((r) => r.id === id) : null);
}
