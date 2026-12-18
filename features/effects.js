import { controls, defaults, normalizeFX } from '../audio/effects.js';
import { endBeat, esc, lengthText } from '../core/helpers.js';
import { icon } from '../ui/icons.js';
import { curveEditor, numeric, quantize, readNumber, shown } from './effect-curve.js';

// Presets tune the rack only. They leave transport, pan, fades and volume alone.
const styles = {
  Clean: {},
  Warm: { low: 3, high: -2, cutoff: 8500, drive: 0.16, compression: 0.17 },
  Radio: { highpass: 430, cutoff: 3300, mid: 4, drive: 0.36, compression: 0.4 },
  Bounce: { echo: 0.63, echoBeats: 0.75, low: 2, compression: 0.18 },
  Dream: { reverb: 0.71, echo: 0.28, echoBeats: 0.5, high: 2, highpass: 130 },
  Crunch: { drive: 0.73, cutoff: 6200, mid: 2, compression: 0.29 },
};
const groups = [
  ['Mix', 'volume', ['volume', 'pan', 'pitch', 'speed', 'fadeIn', 'fadeOut']],
  ['Tone', 'sliders', ['low', 'mid', 'high', 'highpass', 'cutoff']],
  ['Effects', 'waves', ['reverb', 'echo', 'echoBeats', 'drive', 'compression']],
];
const quick = ['volume', 'pan', 'speed', 'pitch', 'reverb', 'echo'];
const styleKeys = groups.slice(1).flatMap((g) => g[2]);
const labels = { block: 'Block', track: 'Layer', project: 'Project' };
const tabs = { quick: 'Quick mix', rack: 'Studio', automation: 'Automation' };

function controlMarkup(key, fx, stretch) {
  const c = controls[key];
  const auto = fx.automation[key]?.length;
  const locked = key === 'speed' && stretch;
  const field = auto
    ? `<button data-auto="${key}" aria-label="Edit ${c.label} automation">${icon('activity', 14)} Curve</button>`
    : locked
      ? '<span class="muted">Fit to block</span>'
      : numeric(key, fx[key]);
  const log = c.unit === 'Hz';
  const min = log ? 0 : c.min,
    max = log ? 1 : c.max,
    step = log ? 0.001 : c.step;
  return `<div data-fx="${key}" class="fx-control">
    <div><label for="fx-${key}">${c.label}</label>${field}</div>
    <input type="range" id="fx-${key}" min="${min}" max="${max}" step="${step}"
      ${auto || locked ? 'disabled' : ''} aria-label="${c.label}">
  </div>`;
}

function bindSlider(node, fx, change) {
  const k = node.dataset.fx,
    c = controls[k];
  const slider = node.querySelector('input[type=range]');
  const number = node.querySelector('input[type=number]');
  const log = c.unit === 'Hz';
  function sync() {
    slider.value = log ? Math.log(fx[k] / c.min) / Math.log(c.max / c.min) : fx[k];
    slider.setAttribute('aria-valuetext', shown(k, fx[k]) + ' ' + c.unit);
    if (number) number.value = shown(k, fx[k]);
  }
  sync();
  if (!number) return;
  slider.oninput = () => {
    const val = slider.valueAsNumber;
    fx[k] = quantize(k, log ? c.min * Math.pow(c.max / c.min, val) : val);
    sync();
    change();
  };
  number.onchange = () => {
    fx[k] = readNumber(k, number, fx[k]);
    sync();
    change();
  };
  number.onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      number.blur();
    }
  };
  slider.ondblclick = () => {
    fx[k] = c.initial;
    sync();
    change();
  };
}

export function open(app, scope = 'block') {
  const blockId = app.block?.id,
    trackId = app.track?.id;
  if (!scope || !labels[scope]) scope = 'project';
  if (scope === 'block' && !blockId) scope = 'track';
  if (scope === 'track' && !trackId) scope = 'project';
  const layerFor = (p) => p.tracks.find((t) => t.id === trackId);
  const targetFor = (p) => {
    if (scope === 'project') return p;
    const t = layerFor(p);
    return scope === 'track' ? t : t?.blocks.find((b) => b.id === blockId);
  };
  const item = targetFor(app.project);
  if (!item) return app.toast('Choose a block or layer first.');
  if (scope !== 'project' && layerFor(app.project)?.locked)
    return app.toast('Unlock the layer to edit its effects.');
  const isBlock = scope === 'block';
  const length = isBlock ? item.length : endBeat(app.project);
  const offset = isBlock ? item.start : 0;
  const stretch = isBlock && item.mode === 'stretch';
  const before = normalizeFX(item.fx);
  let draft = normalizeFX(before);
  let active = app.simple ? 'quick' : 'rack',
    lane = Object.keys(draft.automation)[0] || 'volume';
  let playing = false,
    disposed = false,
    pending,
    graph,
    original = false,
    lastBeat = -1;

  app.stop();
  const dialog = app.dialog('Effects', {
    width: 880,
    onClose: () => {
      disposed = true;
      graph?.destroy();
      stop();
    },
  });
  const el = document.createElement('div');
  el.className = 'fx-edit';
  dialog.el.append(el);
  const $ = (s) => el.querySelector(s);
  const all = (s) => el.querySelectorAll(s);
  el.innerHTML = `
    <div class="fx-head">
      <div class="fx-subject">
        <span>${labels[scope]} · ${lengthText(length)}</span>
        <strong>${esc(item.name)}</strong>
      </div>
      <div class="fx-listen">
        <button class="ghost" data-original aria-pressed="false" hidden>Compare original</button>
        <button data-preview></button>
      </div>
    </div>
    <div class="fx-tabs" role="group" aria-label="Effects controls">
      ${Object.entries(tabs)
        .map(([k, name]) => `<button data-tab="${k}">${name}</button>`)
        .join('')}
    </div>
    <div class="fx-content"></div>
    <div class="fx-actions">
      <button data-reset class="ghost">${icon('refresh', 15)} Reset</button>
      <div class="spacer"></div>
      <button data-cancel>Cancel</button>
      <button data-apply class="primary">Apply</button>
    </div>`;

  const content = $('.fx-content'),
    preview = $('[data-preview]'),
    compare = $('[data-original]');
  function syncTransport() {
    preview.innerHTML = playing ? icon('stop', 15) + ' Stop' : icon('play', 15) + ' Preview';
    preview.classList.toggle('fx-active', playing);
    compare.hidden = !playing;
    compare.textContent = original ? 'Listening to original' : 'Compare original';
    compare.setAttribute('aria-pressed', String(original));
  }
  function stop() {
    clearTimeout(pending);
    if (playing) app.engine.stop();
    playing = original = false;
    lastBeat = -1;
    graph?.setCursor(-1);
    syncTransport();
  }
  function listen(refresh = false) {
    clearTimeout(pending);
    if (disposed) return;
    const p = structuredClone(app.project);
    const target = targetFor(p);
    if (!target) return stop();
    target.fx = normalizeFX(original ? before : draft);
    const opts = {
      project: p,
      loop: true,
      repeats: false,
      onEnd: stop,
      onBeat: (beat) => {
        lastBeat = beat - offset;
        graph?.setCursor(lastBeat);
      },
    };
    if (isBlock) opts.blockId = blockId;
    if (scope === 'track') {
      opts.trackId = trackId;
      const track = layerFor(p);
      if (track.blocks.length) opts.from = track.blocks.reduce((n, b) => Math.min(n, b.start), Infinity);
    }
    if (!isBlock && app.selection) {
      opts.from = app.selection.start;
      opts.to = app.selection.end;
    }
    try {
      if (refresh && app.engine.playing && app.engine.refresh) app.engine.refresh(opts);
      else app.engine.play(opts);
      playing = app.engine.playing ?? true;
      syncTransport();
    } catch (error) {
      stop();
      app.toast(error.message);
    }
  }
  function changed() {
    if (original) {
      original = false;
      syncTransport();
    }
    if (playing) {
      clearTimeout(pending);
      pending = setTimeout(() => listen(true), 90);
    }
  }
  function setStyle(name) {
    const values = { ...defaults(), ...styles[name] };
    for (const key of styleKeys) draft[key] = values[key];
    // Preserve hand-drawn curves. Their controls show a direct link to edit them.
    draw();
    changed();
  }
  function markStyle() {
    for (const b of all('[data-style]')) {
      const values = { ...defaults(), ...styles[b.dataset.style] };
      const matches = styleKeys.every((k) => draft[k] === values[k] && !draft.automation[k]);
      b.setAttribute('aria-pressed', String(matches));
    }
  }
  function draw() {
    graph?.destroy();
    graph = null;
    for (const b of all('[data-tab]')) b.setAttribute('aria-pressed', String(b.dataset.tab === active));
    if (active === 'automation') {
      graph = curveEditor(content, draft, length, lane, (key, dirty = true) => {
        lane = key;
        if (dirty) changed();
      });
      graph.setCursor(lastBeat);
      return;
    }
    const control = (k) => controlMarkup(k, draft, stretch);
    const presets = `<div class="fx-presets" role="group" aria-label="Effect presets">
      ${Object.keys(styles)
        .map((s) => `<button data-style="${s}">${s}</button>`)
        .join('')}</div>`;
    const body =
      active === 'quick'
        ? `<div class="fx-quick">${quick.map(control).join('')}</div>`
        : `<div class="fx-rack">${groups
            .map(
              ([name, glyph, keys]) =>
                `<section><h3>${icon(glyph, 17)} ${name}</h3>${keys.map(control).join('')}</section>`
            )
            .join('')}</div>`;
    content.innerHTML = presets + body;
    markStyle();
    for (const b of all('[data-style]')) b.onclick = () => setStyle(b.dataset.style);
    for (const n of all('[data-fx]'))
      bindSlider(n, draft, () => {
        markStyle();
        changed();
      });
    for (const b of all('[data-auto]'))
      b.onclick = () => {
        lane = b.dataset.auto;
        active = 'automation';
        draw();
      };
  }
  for (const b of all('[data-tab]'))
    b.onclick = () => {
      active = b.dataset.tab;
      draw();
    };
  preview.onclick = () => (playing ? stop() : listen());
  compare.onclick = () => {
    original = !original;
    listen(true);
  };
  $('[data-cancel]').onclick = () => dialog.close();
  $('[data-reset]').onclick = () => {
    draft = defaults();
    draw();
    changed();
  };
  $('[data-apply]').onclick = () => {
    const target = targetFor(app.project);
    if (!target) return app.toast('The selected item is no longer available.');
    if (scope !== 'project' && layerFor(app.project)?.locked) return app.toast('Unlock the layer first.');
    stop();
    if (JSON.stringify(before) !== JSON.stringify(draft)) {
      app.commit('Edit ' + labels[scope].toLowerCase() + ' effects', (p) => {
        targetFor(p).fx = normalizeFX(draft);
      });
    }
    dialog.close();
  };
  syncTransport();
  draw();
}
