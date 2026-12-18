import { esc, uid, lengthText } from '../core/helpers.js';
import { icon } from '../ui/icons.js';
import { compile } from '../audio/score.js';
import { pack, unpack } from './project-file.js';
import { listSaves, readSave, forget, flush } from './recovery.js';
export { autosave, restore, flush } from './recovery.js';

const clean = (s) =>
  s
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
    .replace(/[. ]+$/g, '')
    .slice(0, 125)
    .trim() || 'Audero';
const errorMessage = (e) => e?.message || 'This file could not be processed.';
const kb = (bytes) =>
  bytes > 1048576 ? (bytes / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB';
function download(blob, name) {
  const a = document.createElement('a');
  a.download = name;
  a.href = URL.createObjectURL(blob);
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

async function save(app) {
  const p = app.project;
  try {
    if (p.assets.length) app.toast('Packing recordings…');
    const file = await pack(p, app.buffers);
    download(file, clean(p.name) + '.audero');
    app.toast('Project download started · ' + kb(file.size));
  } catch (e) {
    app.toast('Project save failed. ' + errorMessage(e));
  }
}

async function install(app, { project, buffers }, dialog) {
  if (
    !(await app.confirm(
      'Open “' + project.name + '” and replace the current arrangement? This clears undo history.'
    ))
  )
    return;
  if (
    !(await flush(app)) &&
    !(await app.confirm('The current project could not be saved locally. Continue without a backup?'))
  )
    return;
  app.stop();
  dialog?.close();
  // A fresh session keeps the previous project recoverable if both files have
  // the same project ID, e.g. two downloads from different stages of a song.
  project.id = uid();
  app.replace(project, buffers);
  app.toast('Opened ' + project.name);
}

async function load(app, file) {
  if (!file) {
    const pick = document.createElement('input');
    pick.type = 'file';
    pick.accept = '.audero';
    pick.onchange = () => {
      if (pick.files?.[0]) load(app, pick.files[0]);
    };
    pick.click();
    return;
  }
  try {
    if (file.size > 1e6) app.toast('Reading project…');
    const data = await unpack(file);
    await install(app, data);
  } catch (e) {
    app.toast('Could not open this project. ' + errorMessage(e));
  }
}

async function recover(app) {
  const dialog = app.dialog('Local history', { width: 600 });
  const root = dialog.el;
  root.innerHTML =
    '<div class="af-history"><div class="muted" role="status">Reading local projects…</div></div>';
  async function refresh() {
    const entries = await listSaves();
    root.firstElementChild.innerHTML =
      '<div class="muted">Up to 12 recent versions are kept in this browser. Download a project file to keep a permanent copy.</div>';
    if (!entries.length)
      root.firstElementChild.insertAdjacentHTML('beforeend', '<div>No saved versions yet.</div>');
    for (const item of entries) {
      const row = document.createElement('div');
      const p = item.project;
      row.className = 'af-revision';
      const title = esc(p.name);
      row.innerHTML = `<div class="af-summary"><strong>${title}</strong><small>${esc(new Date(item.saved).toLocaleString())} · ${p.tracks.length} layer${p.tracks.length === 1 ? '' : 's'}</small></div>
        <button class="ghost" aria-label="Delete local version of ${title}" title="Delete local version">${icon('trash')}</button>
        <button>Open</button>`;
      row.querySelector('button').onclick = async () => {
        if (
          !(await app.confirm(
            'Permanently delete the local version of “' +
              p.name +
              '” saved on ' +
              new Date(item.saved).toLocaleString() +
              '?',
            true
          ))
        )
          return;
        try {
          await forget(item.key);
          await refresh();
        } catch (e) {
          app.toast(errorMessage(e));
        }
      };
      row.lastElementChild.onclick = async () => {
        try {
          const result = await readSave(item.key);
          if (!result) {
            await refresh();
            app.toast('That saved version is no longer available.');
            return;
          }
          await install(app, result, dialog);
        } catch (e) {
          app.toast('Could not open local version. ' + errorMessage(e));
        }
      };
      root.firstElementChild.append(row);
    }
  }
  try {
    await refresh();
  } catch {
    root.firstElementChild.textContent =
      'Local storage is unavailable. Use Open to load a downloaded project.';
  }
}

const option = (value, label, disabled = false) =>
  `<option value="${esc(value)}" ${disabled ? 'disabled' : ''}>${esc(label)}</option>`;
const picker = (name, label, items) =>
  `<label class="af-label" data-row="${name}">${label}<select name="${name}">${items.join('')}</select></label>`;
const toggle = (name, label) =>
  `<label class="af-option" data-row="${name}"><input type="checkbox" name="${name}" checked>${label}</label>`;
const formats = [
  ['wav', 'WAV', 'Lossless audio'],
  ['mp3', 'MP3', 'Smaller file'],
  ['mid', 'MIDI', 'Notes only'],
];
const secs = (n) => Math.floor(n / 60) + ':' + String(Math.floor(n % 60)).padStart(2, '0');

async function renderSound(app, sound, seconds) {
  const { playVoice } = await import('../audio/synth.js');
  const { limiter } = await import('../audio/effects.js');
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * 44100), 44100);
  playVoice(ctx, limiter(ctx, ctx.destination), sound, sound.root ?? 60, 1, 0, seconds, {
    buffers: app.buffers,
  });
  return ctx.startRendering();
}

function exportMix(app, initial = {}) {
  let closed = false;
  const dialog = app.dialog('Export music', {
    width: 570,
    onClose: () => {
      closed = true;
    },
  });
  const p = app.project;
  const selected = app.selection;
  const tracks = p.tracks.filter((t) => t.blocks.length);
  const blocks = tracks.flatMap((t) =>
    t.blocks.map((b) => ({ id: b.id, label: t.name + ' / ' + b.name + ' · beat ' + (1 + b.start) }))
  );
  const form = document.createElement('form');
  form.className = 'af-export';
  form.innerHTML = `
    <div class="af-formats" role="group" aria-label="File format">
      ${formats.map(([key, title, sub], i) => `<button type="button" data-format="${key}" aria-pressed="${i === 0}"><strong>${title}</strong><small>${sub}</small></button>`).join('')}
    </div>
    ${picker('scope', 'Export range', [
      option('project', 'Whole project', !tracks.length),
      option(
        'selection',
        selected
          ? 'Selection · ' + lengthText(selected.end - selected.start)
          : 'Selection · select a range first',
        !selected || !tracks.length
      ),
      option('track', 'One layer', !tracks.length),
      option('block', 'One block', !blocks.length),
      option('sound', 'One instrument'),
    ])}
    ${picker(
      'track',
      'Layer',
      tracks.map((t) => option(t.id, t.name))
    )}
    ${picker(
      'block',
      'Block',
      blocks.map((b) => option(b.id, b.label))
    )}
    ${picker(
      'sound',
      'Instrument',
      p.sounds.map((s) => option(s.id, s.name))
    )}
    ${picker('duration', 'Note length', [option('0.5', 'Short · 0.5 seconds'), option('1', '1 second'), option('2', '2 seconds'), option('4', '4 seconds'), option('8', '8 seconds'), option('auto', 'Whole sample')])}
    ${picker('bitrate', 'MP3 quality', [option('128000', 'Compact · 128 kbps'), option('192000', 'Standard · 192 kbps'), option('320000', 'High · 320 kbps')])}
    <div class="af-options">
      ${toggle('repeats', 'Include repeats')}
      ${toggle('tails', 'Keep effect tails')}
    </div>
    <div class="af-caption muted"></div>
    <label class="af-label">File name<div class="af-file-name"><input name="filename" maxlength="125" required autocomplete="off"><span></span></div></label>
    <div class="af-bottom">
      <div class="af-preview" aria-live="polite"></div>
      <button class="primary" type="submit">${icon('download')} Download</button>
    </div>
    <progress max="1" value="0" hidden></progress>
    <div class="af-error" role="alert" hidden></div>`;
  dialog.el.append(form);
  const $ = (s) => form.querySelector(s);
  const field = (k) => form.elements.namedItem(k);
  const show = (k, on) => {
    $('[data-row="' + k + '"]').hidden = !on;
  };
  const err = $('.af-error'),
    progress = $('progress'),
    submit = $('[type=submit]');
  let type = 'wav',
    nameEdited = false;
  field('bitrate').value = '192000';
  field('duration').value = '2';
  field('scope').value =
    initial.soundId || !tracks.length
      ? 'sound'
      : initial.blockId
        ? 'block'
        : initial.trackId
          ? 'track'
          : initial.scope || 'project';
  function prefer(name, value) {
    if (value && Array.from(field(name).options).some((o) => o.value === value)) field(name).value = value;
  }
  prefer('track', initial.trackId || app.track?.id);
  prefer('block', initial.blockId || app.block?.id);
  prefer('sound', initial.soundId);
  field('filename').oninput = () => {
    nameEdited = true;
  };
  const sound = () => p.sounds.find((s) => s.id === field('sound').value);
  function configureInstrument() {
    const sample = !!sound()?.assetId;
    field('duration').querySelector('[value=auto]').disabled = !sample;
    field('duration').value = sample ? 'auto' : '2';
  }
  configureInstrument();
  function noteLength() {
    const voice = sound();
    if (field('duration').value !== 'auto') return +field('duration').value;
    const length = (voice.trimEnd ?? app.buffers.get(voice.assetId)?.duration) - (voice.trimStart || 0);
    return Math.max(0.01, length * 2 ** (-(voice.octave || 0) - (voice.tune || 0) / 12));
  }
  function options() {
    const scope = field('scope').value;
    const out = {
      repeats: scope !== 'block' && field('repeats').checked,
      tails: field('tails').checked && scope !== 'sound',
    };
    if (scope === 'track') out.trackId = field('track').value;
    if (scope === 'block') out.blockId = field('block').value;
    if (scope === 'selection') {
      out.from = selected.start;
      out.to = selected.end;
    }
    return out;
  }
  function update() {
    const scope = field('scope').value,
      voice = scope === 'sound';
    if (voice && type === 'mid') type = 'wav';
    for (const button of form.querySelectorAll('[data-format]')) {
      button.setAttribute('aria-pressed', String(button.dataset.format === type));
      button.disabled = voice && button.dataset.format === 'mid';
    }
    show('duration', voice);
    show('track', scope === 'track');
    show('block', scope === 'block');
    show('sound', voice);
    show('bitrate', type === 'mp3');
    const anyRepeats = p.repeats.some((r) => r.count > 1) && !voice && scope !== 'block';
    show('repeats', anyRepeats);
    show('tails', type !== 'mid' && !voice);
    $('.af-options').hidden = !anyRepeats && (type === 'mid' || voice);
    $('.af-file-name span').textContent = '.' + type;
    if (!nameEdited) {
      const name =
        scope === 'block'
          ? blocks.find((b) => b.id === field('block').value)?.label
          : scope === 'track'
            ? tracks.find((t) => t.id === field('track').value)?.name
            : scope === 'selection'
              ? 'Selection'
              : '';
      field('filename').value = clean(voice ? sound().name : p.name + (name ? ' - ' + name : ''));
    }
    const caption = $('.af-caption');
    if (type === 'mp3')
      caption.innerHTML =
        'Encoded locally by <a href="https://lame.sourceforge.io/" target="_blank" rel="noreferrer">LAME</a> · <a href="./vendor/mp3/NOTICE.txt" target="_blank" rel="noreferrer">Credits</a>';
    else
      caption.textContent =
        type === 'mid'
          ? 'MIDI contains notes and timing. Recordings, effects and custom instrument sounds stay in the project.'
          : 'Stereo audio · 44.1 kHz · 16-bit PCM';
    err.hidden = true;
    try {
      const score = voice ? null : compile(p, options());
      if (
        score &&
        !score.clips.some((c) => score.spans.some((s) => s.start < c.end && s.end > c.block.start))
      )
        throw new Error('No audible blocks in this range. Check mute, solo and selection.');
      if (type === 'mid' && score && !score.clips.some((c) => c.notes?.length))
        throw new Error('Choose WAV or MP3 for a recording.');
      const seconds = voice ? noteLength() : score.beats * score.beatSeconds;
      const estimate =
        type === 'wav' ? seconds * 44100 * 4 : (seconds * Number(field('bitrate').value)) / 8;
      $('.af-preview').textContent =
        (seconds < 10 ? Number(seconds.toFixed(2)) + ' s' : secs(seconds)) +
        (type !== 'mid' ? ' · ~' + kb(estimate) : '');
      submit.disabled = false;
    } catch (e) {
      $('.af-preview').textContent = '';
      err.textContent = errorMessage(e);
      err.hidden = false;
      submit.disabled = true;
    }
  }
  form.onchange = (e) => {
    if (e.target.name === 'filename') return;
    if (e.target.name === 'sound') configureInstrument();
    if (e.target.name === 'scope') {
      field('tails').checked = !['selection', 'block'].includes(field('scope').value);
      field('repeats').checked = field('scope').value !== 'selection';
    }
    update();
  };
  form.querySelectorAll('[data-format]').forEach(
    (b) =>
      (b.onclick = () => {
        type = b.dataset.format;
        update();
      })
  );
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    app.stop();
    err.hidden = true;
    const controls = Array.from(form.elements).filter((el) => !el.disabled);
    controls.forEach((el) => (el.disabled = true));
    const label = submit.innerHTML;
    submit.textContent = type === 'mid' ? 'Preparing…' : 'Rendering…';
    progress.value = 0;
    progress.hidden = false;
    try {
      const fileName = clean(field('filename').value) + '.' + type;
      let blob;
      if (type === 'mid') {
        const { midi } = await import('../audio/midi.js');
        blob = midi(p, options());
      } else {
        const stages = type === 'mp3' ? 0.7 : 0.95;
        const audio =
          field('scope').value === 'sound'
            ? await renderSound(app, sound(), noteLength())
            : await app.engine.render({
                ...options(),
                onProgress: (v) => {
                  progress.value = v * stages;
                },
              });
        if (closed) return;
        progress.value = stages;
        if (type === 'mp3') {
          submit.textContent = 'Encoding…';
          const { mp3 } = await import('../audio/mp3.js');
          blob = await mp3(audio, +field('bitrate').value, (f) => {
            progress.value = stages + (1 - stages) * f;
          });
        } else {
          const { wav } = await import('../audio/wav.js');
          blob = wav(audio);
        }
      }
      if (closed) return;
      download(blob, fileName);
      dialog.close();
      app.toast('Download started · ' + kb(blob.size));
    } catch (e) {
      err.textContent = errorMessage(e);
      err.hidden = false;
    } finally {
      controls.forEach((el) => (el.disabled = false));
      submit.innerHTML = label;
      progress.hidden = true;
    }
  };
  update();
}

export function open(app, mode = 'open', argument) {
  if (mode === 'save') return save(app);
  if (mode === 'open') return load(app, argument);
  if (mode === 'recover') return recover(app);
  if (mode === 'export') return exportMix(app, argument);
  throw new Error('Unknown file operation.');
}
