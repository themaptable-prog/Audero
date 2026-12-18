import { uid, esc, clamp } from '../core/helpers.js';
import { icon } from '../ui/icons.js';
import { patternAudio } from './pattern-audio.js';
import {
  pitches,
  scales,
  pitchRows,
  rowOf,
  atRow,
  isDrum,
  kitIds,
  quantize,
  transform,
  uniqueNotes,
  starter,
  keyBindings,
} from './pattern-model.js';

const copy = (data) => JSON.parse(JSON.stringify(data));
const opt = (value, label, checked = false) =>
  `<option value="${esc(String(value))}" ${checked ? 'selected' : ''}>${esc(String(label))}</option>`;
const btn = (key, glyph, text, title = text, cls = '') =>
  `<button type="button" data-pb="${key}" class="${cls}" title="${title}" aria-label="${title}">${glyph ? icon(glyph, 16) : ''}${text}</button>`;

export function open(app, patternId, soundId) {
  app.stop();
  const p = app.project;
  const sounds = p.sounds;
  const melodic = sounds.filter((s) => !isDrum(s));
  const lookup = new Map(sounds.map((s) => [s.id, s]));
  const original = p.patterns.find((pattern) => pattern.id === patternId);
  if (original && (original.length > 256 || original.length < 0.125 || original.notes.length > 16000)) {
    app.toast('This pattern exceeds the editor limit of 64 bars or 16,000 notes.');
    return;
  }
  const active = app.block;
  const linked = original
    ? p.tracks.flatMap((t) => t.blocks).filter((b) => b.kind === 'pattern' && b.ref === original.id)
    : [];
  const targeted =
    original && active?.kind === 'pattern' && active.ref === original.id && !app.track?.locked;
  const kit = sounds.filter(isDrum).sort((a, b) => {
    const order = (id) => (kitIds.includes(id) ? kitIds.indexOf(id) : 100);
    return order(a.id) - order(b.id);
  });
  let drums = original
    ? !!(original.notes.length && original.notes.every((n) => n.soundId))
    : !!isDrum(lookup.get(soundId));
  const initial = melodic.find((s) => s.id === soundId) || lookup.get('pluck') || melodic[0] || sounds[0];
  let draft = original
    ? copy(original)
    : {
        id: uid(),
        name: (drums ? 'Beat ' : 'Melody ') + (p.patterns.length + 1),
        length: 4,
        soundId: initial.id,
        notes: starter(drums ? 'beat' : 'melody', 60, 'Pentatonic', 4),
      };
  if (!original && drums) {
    // A custom instrument made from a drum should sound in the starter beat.
    const drum = lookup.get(soundId);
    const trigger = drum.baseId || drum.id;
    const hits = draft.notes.filter((n) => n.soundId === trigger);
    if (hits.length) for (const n of hits) n.soundId = drum.id;
    else draft.notes.push({ time: 0, duration: 0.5, midi: 60, velocity: 0.8, soundId: drum.id });
  }
  // Centre the keyboard on the source material when opening an arrangement.
  const pitchesUsed = draft.notes.filter((n) => !n.soundId).map((n) => n.midi);
  if (pitchesUsed.length && !Number.isInteger(draft.base)) {
    const octave = Math.floor((Math.min(...pitchesUsed) + Math.max(...pitchesUsed)) / 24);
    draft.base = Math.min(96, 12 * octave);
  }
  draft.base = Number.isInteger(draft.base) ? clamp(draft.base, 0, 107) : 60;
  draft.scale = Object.hasOwn(scales, draft.scale) ? draft.scale : 'Pentatonic';
  const hinted = draft.notes.some((n) => n.time % 0.5 || n.duration % 0.5) ? 0.25 : 0.5;
  draft.step = [0.125, 0.25, 0.5, 1].includes(draft.step) ? draft.step : hinted;
  // Preserve individual note voices from imported musical patterns.
  if (isDrum(lookup.get(draft.soundId))) {
    for (const n of draft.notes) n.soundId ||= draft.soundId;
    drums = true;
    draft.soundId = initial.id;
  }
  let studio = !app.simple,
    playing = false,
    recording = false,
    disposed = false;
  let rows = [],
    selection = new Set(),
    clipboard = [],
    cursor = 0,
    drag = null,
    boxMode = false,
    metro = false;
  let pasteAfter = null,
    defaultVelocity = 0.82,
    midiAccess,
    midiOn = false,
    midiInputs = [];
  const undo = [],
    redo = [],
    held = new Map();
  const dialog = app.dialog('Pattern builder', { width: 1000, onClose: dispose });
  const root = document.createElement('div');
  root.className = 'pb-root';
  dialog.el.append(root);
  const $ = (selector) => root.querySelector(selector);

  const action = (key) => $(`[data-pb="${key}"]`);
  const pressed = (element, value) => element.setAttribute('aria-pressed', String(value));
  const events = new AbortController();
  const audio = patternAudio(app, () => draft, paintPosition);
  const lengths = [...new Set([4, 8, 12, 16, 32, draft.length])].sort((a, b) => a - b);
  const soundsByCategory = Map.groupBy
    ? Map.groupBy(melodic, (s) => s.category || 'Sounds')
    : new Map([['Sounds', melodic]]);
  const instrumentOptions = [...soundsByCategory]
    .map(
      ([category, list]) =>
        `<optgroup label="${esc(category)}">${list.map((s) => opt(s.id, s.name)).join('')}</optgroup>`
    )
    .join('');
  root.innerHTML = `
    <div class="pb-line pb-main">
      <input class="pb-name" aria-label="Pattern name" maxlength="60" placeholder="Pattern name">
      <div class="pb-toggle" role="group" aria-label="Pattern lanes">
        ${btn('melody', 'piano', 'Melody', 'Melody lanes')}
        ${btn('drums', 'drum', 'Drums', 'Drum lanes')}
      </div>
      <select class="pb-instrument" aria-label="Melody instrument">${instrumentOptions}</select>
      <span class="pb-kit-label muted" hidden>Drum kit</span>
      <div class="spacer"></div>
      ${btn('mode', 'sliders', 'Studio', 'Show Studio controls')}
    </div>
    <div class="pb-line pb-voice-tools">
      <select class="pb-length" aria-label="Pattern length">${lengths.map((n) => opt(n, n % 4 ? n + ' beats' : n / 4 + (n === 4 ? ' bar' : ' bars'))).join('')}</select>
      <select class="pb-step" aria-label="Grid resolution">
        ${opt(1, '¼ notes') + opt(0.5, '⅛ notes') + opt(0.25, '1/16 notes') + opt(0.125, '1/32 notes')}
      </select>
      <div class="pb-key-tools">
        <select class="pb-key" aria-label="Root note">${pitches.map((x, i) => opt(i, x)).join('')}</select>
        <select class="pb-scale" aria-label="Scale lock">${Object.keys(scales)
          .map((x) => opt(x, x))
          .join('')}</select>
        <select class="pb-oct" aria-label="Octave">${Array.from({ length: 9 }, (_, i) => opt(i, 'Oct ' + (i - 1))).join('')}</select>
      </div>
      <select class="pb-template" aria-label="Replace active lanes with starter pattern"></select>
    </div>
    <div class="pb-line pb-transport">
      ${btn('play', 'play', 'Play loop', 'Play pattern loop', 'primary')}
      ${btn('record', '', 'Record', 'Record keyboard into loop with four-beat count-in', 'pb-record')}
      ${btn('metro', 'clock', '', 'Metronome')}
      ${btn('midi', 'piano', 'MIDI', 'Connect a MIDI keyboard')}
      ${btn('snap', 'check', 'Quantise', 'Snap selected notes or all visible notes to the grid')}
      <span class="pb-pos" aria-live="off"></span>
      <div class="spacer"></div>
      ${btn('undo', 'undo', '', 'Undo note edit') + btn('redo', 'redo', '', 'Redo note edit')}
    </div>
    <div class="pb-scroll">
      <div class="pb-roll">
        <div class="pb-corner">${icon('music', 15)}</div>
        <div class="pb-ruler"></div>
        <div class="pb-labels"></div>
        <div class="pb-grid" role="group" aria-label="Pattern notes">
          <div class="pb-rows"></div>
          <div class="pb-notes"></div>
          <div class="pb-progress" hidden></div>
          <div class="pb-rect" hidden></div>
        </div>
      </div>
    </div>
    <input class="pb-position" type="range" aria-label="Scroll pattern horizontally" min="0" max="1000" value="0" hidden>
    <div class="pb-line pb-edit">
      ${btn('select', 'move', 'Select', 'Drag a box to select several notes')}
      ${btn('all', '', 'All', 'Select all visible notes')}
      ${btn('copy', 'copy', '', 'Copy notes')}
      ${btn('paste', 'plus', 'Paste', 'Paste notes at cursor')}
      ${btn('remove', 'trash', '', 'Delete selected notes')}
      <span class="pb-selected muted"></span>
      <label class="pb-velocity">Velocity <input type="range" min="1" max="100" aria-label="Note velocity"><output></output></label>
    </div>
    <div class="pb-hint muted"></div>
    <div class="pb-line pb-footer">
      <span class="pb-count muted"></span>
      <div class="spacer"></div>
      ${
        original
          ? `<select class="pb-link" aria-label="Save options">
        ${opt('linked', linked.length ? 'Update ' + linked.length + ' block' + (linked.length > 1 ? 's' : '') : 'Update original')}
        ${targeted ? opt('single', 'Only this block') : ''}
        ${opt('copy', 'Save as copy')}
      </select>`
          : ''
      }
      ${btn('save', 'save', 'Save pattern', 'Save pattern in library')}
      ${btn('add', 'plus', 'Add block', 'Save and add to arrangement', 'primary')}
    </div>
    <div class="pb-announce" aria-live="polite"></div>
  `;

  function snapshot() {
    return JSON.stringify(draft);
  }
  function history(before) {
    if (before === snapshot()) return;
    undo.push(before);
    if (undo.length > 80) undo.shift();
    redo.length = 0;
    updateEdits();
  }
  function travel(source, dest) {
    if (!source.length) return;
    stop();
    dest.push(snapshot());
    draft = JSON.parse(source.pop());
    selection.clear();
    cursor = 0;
    pasteAfter = null;
    refresh();
  }
  function syncDrumRows() {
    const extra = [...new Set(draft.notes.filter((n) => n.soundId).map((n) => n.soundId))];
    const ids = [...new Set([...kit.map((s) => s.id), ...extra])];
    return ids.map((soundId) => ({
      name: lookup.get(soundId)?.name || 'Missing sound',
      soundId,
      midi: 60,
    }));
  }
  function refresh() {
    $('.pb-name').value = draft.name;
    $('.pb-instrument').value = draft.soundId;
    $('.pb-instrument').hidden = drums;
    $('.pb-kit-label').hidden = !drums;
    $('.pb-key-tools').hidden = drums;
    $('.pb-key').value = draft.base % 12;
    $('.pb-scale').value = draft.scale;
    $('.pb-oct').value = Math.floor(draft.base / 12);
    if (!lengths.includes(draft.length)) {
      lengths.push(draft.length);
      lengths.sort((a, b) => a - b);
      $('.pb-length').innerHTML = lengths
        .map((n) => opt(n, n % 4 ? n + ' beats' : n / 4 + (n === 4 ? ' bar' : ' bars')))
        .join('');
    }
    $('.pb-length').value = draft.length;
    $('.pb-step').value = draft.step;
    $('.pb-template').innerHTML =
      opt('', 'Start with…') +
      (drums
        ? opt('beat', 'Backbeat') + opt('bounce', 'Bounce')
        : opt('melody', 'Melody') + opt('chords', 'Chords') + opt('arpeggio', 'Arpeggio')) +
      opt('clear', 'Clear lanes');
    root.classList.toggle('pb-studio', studio);
    action('midi').hidden = !studio && !midiOn;
    action('snap').hidden = !studio;
    $('.pb-velocity').hidden = !studio;
    $('.pb-key').hidden = !studio;
    $('.pb-oct').hidden = !studio;
    $('.pb-step').hidden = !studio;
    pressed(action('mode'), studio);
    pressed(action('melody'), !drums);
    pressed(action('drums'), drums);
    pressed(action('metro'), metro);
    rows = drums ? syncDrumRows() : pitchRows(draft.base, draft.scale, draft.notes);
    const inKey = rows.filter((r) => !r.outside);
    if (!drums) inKey.reverse();
    for (const [i, row] of inKey.entries()) row.key = keyBindings[i];
    const cells = Math.ceil(draft.length / draft.step);
    const visibleSteps = Math.min(16, cells);
    root.style.setProperty('--pb-steps', cells);
    root.style.setProperty('--pb-beats', draft.length);
    root.style.setProperty('--pb-rows', rows.length);
    root.style.setProperty('--pb-min', Math.max(cells * 26, visibleSteps * 30) + 'px');
    root.style.setProperty('--pb-label', drums ? '98px' : '72px');
    $('.pb-ruler').innerHTML = Array.from(
      { length: draft.length },
      (_, i) =>
        `<button type="button" class="${i % 4 === 0 ? 'pb-downbeat' : ''}" data-time="${i}" aria-label="Place cursor at beat ${i + 1}">${i % 4 === 0 ? Math.floor(i / 4) + 1 + '.1' : (i % 4) + 1}</button>`
    ).join('');
    $('.pb-labels').innerHTML = rows
      .map(
        (r, i) =>
          `<button type="button" data-pitch="${i}" class="${r.outside ? 'pb-outside' : ''}" title="Play ${esc(r.name)}${r.key ? ' (' + esc(r.key.toUpperCase()) + ')' : ''}"><span>${esc(r.name)}</span>${r.key ? `<kbd>${esc(r.key.toUpperCase())}</kbd>` : ''}</button>`
      )
      .join('');
    $('.pb-rows').innerHTML = rows
      .map((r) => `<div class="${r.outside ? 'pb-outside' : ''}"></div>`)
      .join('');
    const color = lookup.get(draft.soundId)?.color;
    root.style.setProperty('--pb-voice', /^#[a-f0-9]{6}$/i.test(color) ? color : 'var(--accent)');
    drawNotes();
    paintPosition(cursor);
  }

  function visible() {
    return draft.notes.filter((n) => !!n.soundId === drums);
  }
  function updateEdits() {
    const n = selection.size;
    action('undo').disabled = !undo.length;
    action('redo').disabled = !redo.length;
    action('copy').disabled = action('remove').disabled = !n;
    action('paste').disabled = !clipboard.length || !!clipboard[0].soundId !== drums;
    action('all').disabled = action('snap').disabled = !visible().length;
    action('melody').classList.toggle(
      'pb-filled',
      draft.notes.some((n) => !n.soundId)
    );
    action('drums').classList.toggle(
      'pb-filled',
      draft.notes.some((n) => n.soundId)
    );
    pressed(action('select'), boxMode);
    $('.pb-selected').textContent = n ? n + ' selected' : '';
    const velocity = Math.round(100 * ([...selection][0]?.velocity ?? defaultVelocity));
    $('.pb-velocity input').value = velocity;
    $('.pb-velocity output').value = velocity + '%';
    $('.pb-count').textContent = draft.notes.length + ' notes  ·  ' + p.bpm + ' BPM';
    $('.pb-hint').textContent = recording
      ? 'Play the row keys or use the letter keys to record. Tap Stop to finish.'
      : boxMode
        ? 'Drag across notes to select a group. Drag a note to move the group or its end to resize.'
        : 'Tap a cell to add a note, tap a note to remove it. Drag to move or stretch. Play the letter keys to try sounds.';
  }
  function drawNotes() {
    const oldFocus = document.activeElement?.dataset?.ni;
    const html = [];
    for (let i = 0; i < draft.notes.length; i++) {
      const n = draft.notes[i];
      const row = rowOf(rows, n);
      if (row === -1) continue;
      const c = lookup.get(n.soundId)?.color;
      const color = /^#[a-f0-9]{6}$/i.test(c) ? c : 'var(--pb-voice)';
      const x = (n.time / draft.length) * 100,
        w = (n.duration / draft.length) * 100;
      const top = (row / rows.length) * 100;
      const label =
        rows[row].name +
        ', beat ' +
        (n.time + 1) +
        ', length ' +
        n.duration +
        ', velocity ' +
        Math.round(100 * n.velocity) +
        '%';
      html.push(`<button type="button" class="pb-note" aria-label="${esc(label)}" aria-pressed="${selection.has(n)}" title="${esc(label)}" data-ni="${i}" style="left:${x}%;width:${w}%;top:${top}%;--pb-fill:${color};--pb-power:${Math.round(50 + 50 * n.velocity)}%">
        <span>${w > 7 && !drums ? esc(rows[row].name) : ''}</span><i></i></button>`);
    }
    $('.pb-notes').innerHTML = html.join('');
    if (oldFocus !== undefined) $(`[data-ni="${oldFocus}"]`)?.focus({ preventScroll: true });
    updateEdits();
  }
  function paintPosition(value) {
    const beat = Math.max(0, value);
    const indicator = $('.pb-progress');
    indicator.hidden = !playing && cursor === 0;
    indicator.style.left = (100 * beat) / draft.length + '%';
    const display =
      value < -0.12
        ? 'Count ' + Math.min(4, Math.ceil(-value))
        : 'Bar ' + (Math.floor(beat / 4) + 1) + ' · ' + (Math.floor(beat % 4) + 1);
    if ($('.pb-pos').textContent !== display) $('.pb-pos').textContent = display;
    if (playing && value >= 0 && !drag) {
      const scroll = $('.pb-scroll'),
        grid = $('.pb-grid');
      const left = Math.floor((grid.clientWidth * beat) / draft.length),
        label = $('.pb-labels').clientWidth;
      if (left < scroll.scrollLeft - 1 || left > scroll.scrollLeft + scroll.clientWidth - label - 4)
        scroll.scrollLeft = left;
    }
  }

  function controls() {
    action('play').innerHTML = playing ? icon('stop', 16) + 'Stop' : icon('play', 16) + 'Play loop';
    action('play').title = playing ? 'Stop playback' : 'Play pattern loop';
    action('play').setAttribute('aria-label', playing ? 'Stop playback' : 'Play loop');
    action('record').textContent = recording ? 'Recording' : 'Record';
    pressed(action('record'), recording);
    root.classList.toggle('pb-recording', recording);
    updateEdits();
  }
  function run(record = false) {
    stop();
    playing = true;
    recording = record;
    try {
      audio.start(record ? 0 : cursor, record, metro);
    } catch (err) {
      app.toast('Audio unavailable. ' + err.message);
      stop();
    }
    controls();
  }
  function stop() {
    for (const token of [...held.keys()]) keyUp(token);
    playing = recording = false;
    audio.stop();
    paintPosition(cursor);
    controls();
  }
  function preview(n) {
    app.engine.preview(
      n.soundId || draft.soundId,
      n.midi,
      Math.max(0.2, Math.min(1, (n.duration * 60) / p.bpm)),
      n.velocity
    );
  }

  function keyDown(token, row, velocity = defaultVelocity) {
    if (!row || held.has(token)) return;
    const note = atRow({ velocity, duration: draft.step, time: 0 }, row);
    audio.press(token, note);
    const beat = audio.current();
    const capture = recording && beat >= -draft.step * 0.5;
    const idx = rowOf(rows, note);
    const label = $(`[data-pitch="${idx}"]`);
    label?.classList.add('pb-held');
    held.set(token, { label, note, beat, capture });
    if (capture) {
      const before = snapshot();
      note.time = quantize(Math.max(0, beat), draft.step) % draft.length;
      note.duration = Math.min(note.duration, draft.length - note.time);
      selection.clear();
      draft.notes = uniqueNotes(draft.notes, [note]);
      if (idx < 0) refresh();
      else drawNotes();
      history(before);
    }
  }
  function keyUp(token) {
    const hit = held.get(token);
    if (!hit) return;
    held.delete(token);
    hit.label?.classList.remove('pb-held');
    audio.release(token);
    if (hit.capture && draft.notes.includes(hit.note) && !hit.note.soundId) {
      const duration = quantize(audio.current() - hit.beat, draft.step);
      hit.note.duration = clamp(duration, draft.step, draft.length - hit.note.time);
      drawNotes();
    }
  }

  function removeSelection() {
    if (!selection.size) return;
    const before = snapshot();
    draft.notes = draft.notes.filter((n) => !selection.has(n));
    selection.clear();
    pasteAfter = null;
    cursor = 0;
    drawNotes();
    history(before);
  }
  function copySelection() {
    if (!selection.size) return;
    clipboard = copy([...selection]);
    const last = Math.max(...clipboard.map((n) => n.time + n.duration));
    pasteAfter = last;
    cursor = last >= draft.length ? 0 : last;
    updateEdits();
    if (!playing) paintPosition(cursor);
    $('.pb-announce').textContent = clipboard.length + ' notes copied';
  }
  function paste() {
    if (action('paste').disabled) return;
    const span =
      Math.max(...clipboard.map((n) => n.time + n.duration)) - Math.min(...clipboard.map((n) => n.time));
    const before = snapshot();
    const start = pasteAfter ?? cursor;
    if (start + span > draft.length + 1e-7) {
      const nextLength = Math.ceil((start + span) / 4) * 4;
      if (nextLength > 256) {
        app.toast('Choose an earlier beat to fit these notes.');
        return;
      }
      stop();
      draft.length = nextLength;
      app.toast('Pattern extended to ' + nextLength / 4 + ' bars');
    }
    const offset = start - Math.min(...clipboard.map((n) => n.time));
    const group = clipboard.map((n) => ({ ...n, time: n.time + offset }));
    selection = new Set(group);
    draft.notes = uniqueNotes(draft.notes, group);
    pasteAfter = start + span;
    cursor = pasteAfter >= draft.length ? 0 : pasteAfter;
    refresh();
    history(before);
  }
  function shiftSelection(edit) {
    if (!selection.size) return;
    const before = snapshot();
    const group = [...selection];
    transform(group, rows, draft.length, draft.step, edit).forEach((note, i) =>
      Object.assign(group[i], note)
    );
    draft.notes = uniqueNotes(draft.notes, group);
    drawNotes();
    history(before);
  }

  // Capture on the grid itself. Replacing the painted notes cannot cancel a drag.
  const grid = $('.pb-grid');
  const scroll = $('.pb-scroll'),
    position = $('.pb-position');
  function scrollState() {
    const max = scroll.scrollWidth - scroll.clientWidth;
    position.hidden = max < 2;
    position.value = max > 0 ? (scroll.scrollLeft * 1000) / max : 0;
  }
  scroll.onscroll = scrollState;
  position.oninput = () => {
    scroll.scrollLeft = (Number(position.value) * (scroll.scrollWidth - scroll.clientWidth)) / 1000;
  };
  const observer = new ResizeObserver(scrollState);
  observer.observe(scroll);
  observer.observe(grid);
  function point(e) {
    const b = grid.getBoundingClientRect();
    return {
      x: clamp((e.clientX - b.left) / b.width, 0, 0.999999),
      y: clamp((e.clientY - b.top) / b.height, 0, 0.999999),
    };
  }
  grid.onpointerdown = (e) => {
    if (e.button !== 0 || drag || !rows.length) return;
    const location = point(e),
      button = e.target.closest('[data-ni]');
    const n = button && draft.notes[Number(button.dataset.ni)];
    const modifier = e.shiftKey || e.metaKey || e.ctrlKey;
    e.preventDefault();
    grid.setPointerCapture(e.pointerId);
    const before = snapshot();
    const time = Math.floor((location.x * draft.length) / draft.step) * draft.step;
    const row = rows[Math.floor(location.y * rows.length)];
    const mode = n ? (e.target.tagName === 'I' ? 'stretch' : 'move') : boxMode || modifier ? 'box' : 'draw';
    const chosen = selection.has(n);
    const previous = [...selection];
    if (n) {
      if (!modifier && !boxMode && !chosen) selection.clear();
      selection.add(n);
    } else if (mode === 'draw') {
      const note = atRow(
        { time, velocity: defaultVelocity, duration: Math.min(draft.step, draft.length - time) },
        row
      );
      draft.notes.push(note);
      selection = new Set([note]);
      preview(note);
    } else if (!modifier) selection.clear();
    drag = {
      id: e.pointerId,
      location,
      button,
      n,
      chosen,
      previous,
      modifier,
      before,
      mode,
      group: [...selection],
      x: e.clientX,
      y: e.clientY,
      time,
      moved: false,
      start: copy([...selection]),
    };
    drawNotes();
  };
  grid.onpointermove = (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
    drag.moved = true;
    const pt = point(e),
      dx = quantize((pt.x - drag.location.x) * draft.length, draft.step);
    const dy = Math.round((pt.y - drag.location.y) * rows.length);
    if (drag.mode === 'box') {
      const minX = Math.min(pt.x, drag.location.x),
        maxX = Math.max(pt.x, drag.location.x);
      const minY = Math.min(pt.y, drag.location.y),
        maxY = Math.max(pt.y, drag.location.y);
      const rect = $('.pb-rect');
      rect.hidden = false;
      Object.assign(rect.style, {
        left: minX * 100 + '%',
        top: minY * 100 + '%',
        width: (maxX - minX) * 100 + '%',
        height: (maxY - minY) * 100 + '%',
      });
      selection = new Set(drag.modifier ? drag.previous : []);
      for (const note of visible()) {
        const y = rowOf(rows, note);
        if (
          (note.time + note.duration) / draft.length > minX &&
          note.time / draft.length < maxX &&
          (y + 1) / rows.length > minY &&
          y / rows.length < maxY
        )
          selection.add(note);
      }
    } else if (drag.mode === 'draw') {
      const note = drag.group[0];
      const end = Math.floor((pt.x * draft.length) / draft.step) * draft.step;
      note.time = Math.min(drag.time, end);
      note.duration = Math.min(Math.abs(end - drag.time) + draft.step, draft.length - note.time);
    } else {
      const group = transform(drag.start, rows, draft.length, draft.step, {
        dx,
        dy,
        stretch: drag.mode === 'stretch',
      });
      group.forEach((note, i) => Object.assign(drag.group[i], note));
    }
    drawNotes();
  };
  function endDrag(e, cancel = false) {
    if (!drag || drag.id !== e.pointerId) return;
    const d = drag;
    drag = null;
    $('.pb-rect').hidden = true;
    if (cancel) {
      draft = JSON.parse(d.before);
      selection.clear();
      refresh();
      return;
    }
    if (!d.moved && d.n) {
      if (d.modifier || boxMode) {
        if (d.chosen) selection.delete(d.n);
      } else if (d.mode === 'move') {
        selection.clear();
        draft.notes = draft.notes.filter((n) => n !== d.n);
      }
    } else if (d.mode === 'box' && !d.moved) {
      cursor = d.time;
      pasteAfter = null;
      if (!playing) paintPosition(cursor);
    } else if (d.moved && d.n) preview(d.n);
    draft.notes = uniqueNotes(draft.notes, [...selection]);
    drawNotes();
    history(d.before);
  }
  grid.onpointerup = (e) => endDrag(e);
  grid.onpointercancel = (e) => endDrag(e, true);
  grid.onlostpointercapture = (e) => endDrag(e, true);
  grid.onclick = (e) => {
    if (e.detail !== 0) return;
    const target = e.target.closest('[data-ni]');
    if (!target) return;
    const n = draft.notes[Number(target.dataset.ni)];
    if (selection.has(n)) selection.delete(n);
    else selection.add(n);
    preview(n);
    drawNotes();
  };
  $('.pb-ruler').onclick = (e) => {
    const target = e.target.closest('[data-time]');
    if (!target) return;
    const bounds = target.getBoundingClientRect();
    const offset = e.detail
      ? Math.floor(clamp((e.clientX - bounds.left) / bounds.width, 0, 0.99999) / draft.step) * draft.step
      : 0;
    cursor = Number(target.dataset.time) + offset;
    pasteAfter = null;
    if (playing && !recording) run();
    if (!playing) paintPosition(cursor);
  };
  $('.pb-labels').onpointerdown = (e) => {
    const key = e.target.closest('[data-pitch]');
    if (!key || e.button !== 0) return;
    e.preventDefault();
    $('.pb-labels').setPointerCapture(e.pointerId);
    keyDown('pointer' + e.pointerId, rows[Number(key.dataset.pitch)]);
  };
  $('.pb-labels').onpointerup =
    $('.pb-labels').onpointercancel =
    $('.pb-labels').onlostpointercapture =
      (e) => keyUp('pointer' + e.pointerId);
  $('.pb-labels').onclick = (e) => {
    if (e.detail !== 0) return;
    const key = e.target.closest('[data-pitch]');
    if (!key) return;
    const token = 'enter' + e.timeStamp;
    keyDown(token, rows[Number(key.dataset.pitch)]);
    setTimeout(() => keyUp(token), 225);
  };

  function changeScale() {
    const before = snapshot();
    draft.base = Number($('.pb-oct').value) * 12 + Number($('.pb-key').value);
    draft.scale = $('.pb-scale').value;
    refresh();
    history(before);
  }
  $('.pb-key').onchange = $('.pb-oct').onchange = $('.pb-scale').onchange = changeScale;
  $('.pb-length').onchange = async (e) => {
    const length = Number(e.target.value);
    if (length === draft.length) return;
    stop();
    if (length < draft.length && draft.notes.some((n) => n.time + n.duration > length)) {
      const sure = await app.confirm('Trim notes that extend beyond the new pattern length?');
      if (!sure) {
        e.target.value = draft.length;
        return;
      }
    }
    const before = snapshot();
    draft.length = length;
    draft.notes = draft.notes
      .filter((n) => n.time < length)
      .map((n) => ({ ...n, duration: Math.min(n.duration, length - n.time) }));
    selection.clear();
    cursor = 0;
    pasteAfter = null;
    refresh();
    history(before);
  };
  $('.pb-step').onchange = (e) => {
    const before = snapshot();
    draft.step = Number(e.target.value);
    refresh();
    history(before);
  };
  $('.pb-template').onchange = (e) => {
    const name = e.target.value;
    if (!name) return;
    const before = snapshot();
    selection.clear();
    const other = draft.notes.filter((n) => !!n.soundId !== drums);
    draft.notes = uniqueNotes(other, starter(name, draft.base, draft.scale, draft.length));
    cursor = 0;
    pasteAfter = null;
    refresh();
    history(before);
  };
  $('.pb-name').oninput = (e) => (draft.name = e.target.value);
  $('.pb-instrument').onchange = (e) => {
    const before = snapshot();
    draft.soundId = e.target.value;
    refresh();
    history(before);
    if (!playing) app.engine.preview(draft.soundId, draft.base, 0.65, defaultVelocity);
  };
  let velocityBefore;
  $('.pb-velocity input').oninput = (e) => {
    velocityBefore ??= snapshot();
    defaultVelocity = Number(e.target.value) / 100;
    for (const note of selection) note.velocity = defaultVelocity;
    drawNotes();
  };
  $('.pb-velocity input').onchange = () => {
    if (velocityBefore) history(velocityBefore);
    velocityBefore = null;
    const [n] = selection;
    if (n && !playing) preview(n);
  };
  function tab(value) {
    if (drums === value) return;
    for (const key of [...held.keys()]) keyUp(key);
    drums = value;
    selection.clear();
    boxMode = false;
    refresh();
    $('.pb-scroll').scrollTop = 0;
  }
  action('melody').onclick = () => tab(false);
  action('drums').onclick = () => tab(true);
  action('mode').onclick = () => {
    studio = !studio;
    refresh();
  };
  action('select').onclick = () => {
    boxMode = !boxMode;
    updateEdits();
  };
  action('snap').onclick = () => {
    const before = snapshot(),
      group = selection.size ? [...selection] : visible();
    for (const n of group) {
      n.time = clamp(quantize(n.time, draft.step), 0, Math.max(0, draft.length - draft.step));
      n.duration = Math.min(draft.length - n.time, Math.max(draft.step, quantize(n.duration, draft.step)));
    }
    draft.notes = uniqueNotes(draft.notes, group);
    selection = new Set(draft.notes.filter((n) => group.includes(n)));
    drawNotes();
    history(before);
  };
  action('all').onclick = () => {
    selection = new Set(visible());
    drawNotes();
  };
  action('copy').onclick = copySelection;
  action('paste').onclick = paste;
  action('remove').onclick = removeSelection;
  action('undo').onclick = () => travel(undo, redo);
  action('redo').onclick = () => travel(redo, undo);
  action('play').onclick = () => (playing ? stop() : run());
  action('record').onclick = () => (recording ? stop() : run(true));
  action('metro').onclick = () => {
    metro = !metro;
    audio.metronome(metro);
    pressed(action('metro'), metro);
  };

  const drumMap = {
    35: 'kick',
    36: 'kick',
    38: 'snare',
    40: 'snare',
    39: 'clap',
    42: 'hat',
    46: 'openhat',
    37: 'rim',
    49: 'crash',
    45: 'tom',
  };
  function midiMessage(event) {
    const [status, note, vel] = event.data;
    const command = status & 240;
    const token = 'midi' + event.target.id + '-' + (status & 15) + '-' + note;
    if (command === 128 || (command === 144 && !vel)) keyUp(token);
    else if (command === 144) {
      const row = drums
        ? rows.find((r) => r.soundId === drumMap[note]) || rows[note % rows.length]
        : { midi: note };
      keyDown(token, row, vel / 127);
    }
  }
  function disconnect() {
    for (const input of midiInputs) input.removeEventListener('midimessage', midiMessage);
    midiInputs = [];
    for (const k of [...held.keys()]) if (k.startsWith('midi')) keyUp(k);
  }
  function bindInputs() {
    disconnect();
    if (!midiOn) return;
    midiInputs = Array.from(midiAccess.inputs.values());
    for (const input of midiInputs) input.addEventListener('midimessage', midiMessage);
    pressed(action('midi'), true);
    action('midi').title = midiInputs.length + ' MIDI inputs connected';
  }
  action('midi').onclick = async () => {
    if (midiOn) {
      midiOn = false;
      midiAccess.removeEventListener('statechange', bindInputs);
      disconnect();
      pressed(action('midi'), false);
      action('midi').title = 'Connect a MIDI keyboard';
      return;
    }
    if (!navigator.requestMIDIAccess) {
      app.toast('This browser does not support Web MIDI. The letter keys still work.');
      return;
    }
    try {
      action('midi').disabled = true;
      midiAccess = await navigator.requestMIDIAccess();
      if (disposed) return;
      midiOn = true;
      bindInputs();
      midiAccess.addEventListener('statechange', bindInputs);
      app.toast(
        midiInputs.length
          ? midiInputs.length + ' MIDI inputs connected'
          : 'MIDI enabled. Connect a keyboard to play.'
      );
    } catch {
      app.toast('MIDI access unavailable. You can still play the letter keys.');
    } finally {
      action('midi').disabled = false;
    }
  };
  function handleKeys(e) {
    if (!root.isConnected || disposed || e.target.closest?.('input,select,textarea,[contenteditable]'))
      return;
    if (e.target !== document.body && !(root.closest('dialog') || root).contains(e.target)) return;
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    const arrow = ['arrowleft', 'arrowright', 'arrowup', 'arrowdown'];
    if (mod && k === 'z') (e.shiftKey ? action('redo') : action('undo')).click();
    else if (mod && k === 'y') action('redo').click();
    else if (mod && k === 'a') action('all').click();
    else if (mod && k === 'c') copySelection();
    else if (mod && k === 'v') paste();
    else if (k === 'delete' || k === 'backspace') removeSelection();
    else if (selection.size && arrow.includes(k)) {
      shiftSelection({
        dx: k === 'arrowleft' ? -draft.step : k === 'arrowright' ? draft.step : 0,
        dy: k === 'arrowup' ? -1 : k === 'arrowdown' ? 1 : 0,
        stretch: e.shiftKey,
      });
    } else if (k === ' ' && !e.target.closest?.('button')) action('play').click();
    else if (!mod && !e.altKey && rows.some((r) => r.key === k)) {
      if (!e.repeat)
        keyDown(
          e.code || k,
          rows.find((r) => r.key === k)
        );
    } else return;
    e.preventDefault();
    e.stopPropagation();
  }
  document.addEventListener('keydown', handleKeys, { capture: true, signal: events.signal });
  document.addEventListener('keyup', (e) => keyUp(e.code || e.key.toLowerCase()), {
    signal: events.signal,
  });
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) stop();
    },
    { signal: events.signal }
  );
  window.addEventListener(
    'blur',
    () => {
      for (const k of [...held.keys()]) keyUp(k);
    },
    { signal: events.signal }
  );

  function save(add) {
    stop();
    if (!draft.notes.length) {
      app.toast('Add at least one note to save a pattern.');
      return;
    }
    if (add && app.track?.locked) {
      app.toast('Unlock the layer before adding a block.');
      return;
    }
    const link = $('.pb-link')?.value || 'new';
    draft.name = draft.name.trim() || 'My pattern';
    if (link === 'single' || link === 'copy') {
      draft.id = uid();
      if (draft.name === original.name) draft.name += ' copy';
    }
    const item = copy(draft);
    const updatePattern = (project) => {
      const index = project.patterns.findIndex((pt) => pt.id === item.id);
      if (index >= 0) project.patterns[index] = item;
      else project.patterns.push(item);
      for (const track of project.tracks)
        for (const block of track.blocks) {
          if (block.kind !== 'pattern' || !original || block.ref !== original.id) continue;
          if (link !== 'linked' && !(link === 'single' && block.id === active.id)) continue;
          block.ref = item.id;
          if (block.name === original.name) block.name = item.name;
          block.loopBeats = item.length;
        }
    };
    dialog.close();
    if (add) {
      app.insert(
        { kind: 'pattern', name: item.name, length: item.length, ref: item.id, loopBeats: item.length },
        app.track?.id,
        app.position,
        updatePattern
      );
    } else {
      app.commit(original ? 'Edit pattern' : 'Save pattern', updatePattern);
      app.toast('Pattern saved');
    }
  }
  function dispose() {
    disposed = true;
    events.abort();
    observer.disconnect();
    stop();
    app.engine.stop();
    disconnect();
    midiAccess?.removeEventListener('statechange', bindInputs);
  }
  action('save').onclick = () => save(false);
  action('add').onclick = () => save(true);
  refresh();
  controls();
}
