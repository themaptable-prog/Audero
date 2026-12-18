import { editors } from '../config.js';
import { $, button } from './common.js';
import { icon } from './icons.js';
import { esc, clamp, lengthText } from '../core/helpers.js';
import { controls } from '../audio/effects.js';

const format = (k, v) =>
  k === 'pan'
    ? v === 0
      ? 'Centre'
      : Math.round(Math.abs(v) * 100) + (v < 0 ? ' L' : ' R')
    : k === 'speed'
      ? parseFloat(v.toFixed(2)) + '×'
      : k === 'pitch'
        ? (v > 0 ? '+' : '') + v + ' st'
        : Math.round(v * 100) + '%';
export function inspector(app) {
  const el = $('#inspector'),
    u = app.ui;
  function render() {
    const b = app.block,
      t = app.track,
      p = app.project;
    if (!b && u.scope === 'block') u.scope = 'track';
    const obj = { block: b, track: t, project: p }[u.scope] || p;
    const isClip = obj === b,
      locked = t.locked && obj !== p;
    const keys = app.simple
      ? ['volume', 'speed', 'pitch', 'echo']
      : ['volume', 'pan', 'speed', 'pitch', 'reverb', 'echo'];
    const canEdit = editors[b?.kind === 'audio' ? 'media' : b?.kind];
    const editor = !canEdit
      ? 'Block settings'
      : b?.kind === 'audio'
        ? 'Edit cut'
        : b?.kind === 'pattern'
          ? 'Edit pattern'
          : 'Edit sound';
    const caption = isClip
      ? lengthText(b.length) + ' · ' + t.name
      : obj === t
        ? t.blocks.length + ' blocks'
        : p.tracks.length + ' layers';
    el.style.setProperty('--t', obj === p ? 'var(--accent)' : t.color);
    el.innerHTML = `<div class="inspect-top row">
      <div class="scope-tabs">${[
        ['block', 'Block'],
        ['track', 'Layer'],
        ['project', 'Project'],
      ]
        .map(
          ([v, k]) =>
            '<button data-scope="' +
            v +
            '" aria-pressed="' +
            (u.scope === v) +
            '" ' +
            (v === 'block' && !b ? 'disabled' : '') +
            '>' +
            k +
            '</button>'
        )
        .join('')}</div>
      <div class="spacer"></div>
      ${isClip ? button('duplicate', 'copy', 'Duplicate block', 'ghost compact', '<span>Duplicate</span>', 15) : ''}
      ${obj !== p ? button('delete', 'trash', 'Delete ' + (isClip ? 'block' : 'layer'), 'ghost ico', '', 16) : ''}
      ${button('more', 'more', 'More actions', 'ghost ico')}
    </div>
    <div class="inspect-body">
      <div class="subject row">
        <div class="subject-ico">${icon(obj === p ? 'layers' : isClip ? { audio: 'waveform', pattern: 'grid', sound: 'music' }[b.kind] : t.icon, 22)}</div>
        <div><button data-act="name" class="subject-name ellipsis" title="Rename ${esc(obj.name)}">${esc(obj.name)}</button><div class="clip-info ellipsis">${esc(caption)}</div></div>
      </div>
      <div class="knobs">${keys
        .map((k) => {
          const c = controls[k],
            v = obj.fx[k] ?? c.initial;
          return `<label class="knob-col"><span>${c.label}</span><div class="dial"><i></i><input type="range" aria-label="${u.scope} ${c.label}" data-key="${k}" step="${c.step}" min="${c.min}" max="${c.max}" value="${v}" ${locked ? 'disabled' : ''}></div><output>${format(k, v)}</output></label>`;
        })
        .join('')}</div>
      <div class="subject-actions">${isClip ? button('edit', b.kind === 'audio' ? 'scissors' : b.kind === 'pattern' ? 'grid' : 'waveform', editor, '', editor, 16) : ''}
        ${button('fx', 'sliders', 'Effects and automation', 'fx-open', 'Effects', 16)}
      </div>
    </div>`;
    const inputs = el.querySelectorAll('input');
    inputs.forEach((input) => {
      const k = input.dataset.key,
        c = controls[k],
        dial = input.parentNode;
      const show = () => {
        const val = +input.value;
        const f = ((val - c.min) / (c.max - c.min)) * 275;
        dial.style.setProperty('--sweep', f + 'deg');
        dial.nextElementSibling.textContent = format(k, val);
        input.setAttribute('aria-valuetext', format(k, val));
      };
      show();
      const save = () => app.commit('Change ' + c.label, () => (obj.fx[k] = +input.value));
      input.oninput = show;
      input.onchange = save;
      input.onpointerdown = (e) => {
        if (e.button !== 0 || locked) return;
        e.preventDefault();
        input.focus();
        input.setPointerCapture(e.pointerId);
        const start = +input.value;
        input.onpointermove = (ev) => {
          if (!input.hasPointerCapture(e.pointerId)) return;
          const f = (ev.clientX - e.clientX - (ev.clientY - e.clientY)) / (ev.shiftKey ? 800 : 155);
          input.value = clamp(start + f * (c.max - c.min), c.min, c.max);
          show();
        };
        input.onpointerup = () => {
          input.onpointermove = null;
          save();
        };
        input.onpointercancel = () => {
          input.onpointermove = null;
          input.value = start;
          show();
        };
      };
      input.ondblclick = () => {
        input.value = c.initial;
        save();
      };
    });
    if (locked)
      el.querySelectorAll('[data-act]:not([data-act="more"])').forEach((b) => (b.disabled = true));
    el.onclick = (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const a = btn.dataset.act;
      if (btn.dataset.scope) {
        u.scope = btn.dataset.scope;
        render();
      }
      if (a === 'name') app.rename(obj);
      if (a === 'edit') app.edit();
      if (a === 'delete') isClip ? app.remove() : app.deleteLayer();
      if (a === 'duplicate') app.duplicate();
      if (a === 'fx') app.open('effects', u.scope);
      if (a === 'more') isClip ? app.blockMenu(btn) : obj === t ? app.layerMenu(btn) : app.projectMenu(btn);
    };
  }
  return { render };
}
