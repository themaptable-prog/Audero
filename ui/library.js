import { $, button, menu } from './common.js';
import { icon } from './icons.js';
import { esc, uid, snap } from '../core/helpers.js';
import { packs, editors, startup } from '../config.js';

const glyph = {
  Keys: 'piano',
  Melody: 'music',
  Atmosphere: 'waves',
  Drums: 'drum',
  Bass: 'guitar',
  Effects: 'sparkles',
  Electronic: 'activity',
  Orchestra: 'piano',
  'My sounds': 'waveform',
};
const special = {
  bell: 'bell',
  pluck: 'guitar',
  cloud: 'waves',
  lead: 'waveform',
  hat: 'activity',
  clap: 'sparkles',
};
const tabs = ['Sounds', 'Patterns', 'Files'];
export function library(app) {
  const el = $('#library');
  let tab = 0,
    query = '',
    filter = '',
    stop = null;
  function sources() {
    const p = app.project;
    return [p.sounds, p.patterns, p.assets][tab].map((s) => {
      const cat =
        tab === 2
          ? 'Recording'
          : tab === 1
            ? p.sounds.find((x) => x.id === s.soundId)?.category
            : s.category;
      const type = ['sound', 'pattern', 'audio'][tab];
      const label =
        tab === 0
          ? cat
          : tab === 1
            ? s.length % 4 === 0
              ? s.length / 4 + ' bar' + (s.length === 4 ? '' : 's')
              : s.length + ' beats'
            : s.duration.toFixed(1) + 's';
      const color = s.color || p.sounds.find((x) => x.id === s.soundId)?.color || '#75edc8';
      return {
        s,
        cat,
        type,
        label,
        color,
        img: tab === 2 ? 'waveform' : tab === 1 ? 'grid' : special[s.id] || glyph[cat] || 'music',
      };
    });
  }
  function payload(item) {
    const { s, type } = item;
    const length =
      tab === 0 ? startup.soundBeats : tab === 1 ? s.length : (s.duration * app.project.bpm) / 60;
    return {
      ref: s.id,
      name: s.name,
      kind: type,
      length,
      loopBeats: length,
      ...(tab === 2 ? { trimStart: 0, trimEnd: s.duration } : {}),
    };
  }
  function drop(id, tid = app.track.id, at = snap(app.position, app.project.snap)) {
    const item = sources().find((x) => x.s.id === id);
    if (!item) return;
    const b = app.insert(payload(item), tid, at);
    if (b) {
      app.toast('Added ' + b.name + ' to ' + app.track.name);
      el.parentNode.classList.remove('library-open');
    }
  }
  function listen(item, node) {
    stop?.();
    stop = null;
    if (node.classList.contains('auditioning')) {
      node.classList.remove('auditioning');
      return;
    }
    el.querySelector('.auditioning')?.classList.remove('auditioning');
    const { s } = item;
    if (tab === 0) {
      stop = app.engine.preview(s.id, 60, s.category === 'Atmosphere' ? 1.8 : 1.05);
      setTimeout(() => node.classList.remove('auditioning'), 1120);
    } else if (tab === 1) {
      app.stop();
      const temp = structuredClone(app.project);
      temp.tracks = [
        {
          ...temp.tracks[0],
          mute: false,
          solo: false,
          fx: {},
          blocks: [{ ...payload(item), id: uid(), start: 0, mode: 'trim', fx: {} }],
        },
      ];
      temp.repeats = [];
      app.engine.play({
        project: temp,
        to: s.length,
        onEnd: () => {
          node.classList.remove('auditioning');
          stop = null;
        },
      });
      stop = () => app.engine.stop();
    } else {
      const ctx = app.context(),
        src = ctx.createBufferSource();
      src.buffer = app.buffers.get(s.id);
      src.connect(ctx.destination);
      src.start();
      src.onended = () => node.classList.remove('auditioning');
      stop = () => src.stop();
    }
    node.classList.add('auditioning');
  }
  function list() {
    const box = $('#sound-list'),
      offset = box.scrollTop;
    const all = sources().filter(
      (a) =>
        (!filter || a.cat === filter) &&
        (a.s.name + ' ' + a.cat).toLowerCase().includes(query.toLowerCase())
    );
    box.innerHTML = all
      .map(
        ({ s, img, label, color }) => `
      <div class="source-row" data-ref="${esc(s.id)}" style="--c:${color}" draggable="true">
      <button class="src-listen" title="Listen to ${esc(s.name)}" aria-label="Listen to ${esc(s.name)}"><span>${icon(img, 19)}</span>${icon('play', 15)}</button>
      <button class="src-title" title="Edit ${esc(s.name)}"><strong class="ellipsis">${esc(s.name)}</strong><span>${esc(label)}</span></button>
      <button class="ghost ico src-add" title="Add ${esc(s.name)} to timeline" aria-label="Add ${esc(s.name)} to timeline">${icon('plus', 16)}</button></div>`
      )
      .join('');
    if (!all.length)
      box.innerHTML =
        '<div class="empty-library">' +
        (tab === 2 && !query
          ? 'Record a sound or import audio or video to start your collection.'
          : 'No matching sounds') +
        '</div>';
    if (
      tab === 0 &&
      !filter &&
      !query &&
      packs.orchestra &&
      !app.project.sounds.some((s) => s.category === 'Orchestra')
    )
      box.innerHTML += button('pack', 'plus', 'Add orchestra pack', 'ghost', 'Add orchestra pack');
    box.scrollTop = offset;
    for (const node of box.querySelectorAll('.source-row')) {
      const item = all.find((x) => x.s.id === node.dataset.ref);
      node.ondragstart = (e) => {
        e.dataTransfer.setData('text/plain', item.s.id);
        e.dataTransfer.effectAllowed = 'copy';
      };
      node.ondragend = () => {
        const d = $('#drop-line');
        if (d) d.style.display = 'none';
      };
      node.querySelector('.src-add').onclick = () => drop(item.s.id);
      node.querySelector('.src-title').onclick = () => {
        if (!editors[tab === 2 ? 'media' : item.type]) return listen(item, node);
        stop?.();
        stop = null;
        tab === 2 ? app.open('media', 'asset', item.s.id) : app.open(item.type, item.s.id);
      };
      node.querySelector('.src-listen').onclick = () => listen(item, node);
      node.oncontextmenu = (e) => {
        e.preventDefault();
        menu(
          node,
          [
            ['plus', 'Add block', () => drop(item.s.id)],
            ['edit', tab === 2 ? 'Cut audio' : 'Edit', () => node.querySelector('.src-title').click()],
            ...(tab === 0 && editors.pattern
              ? [['grid', 'Make a pattern', () => app.open('pattern', undefined, item.s.id)]]
              : []),
            ...(tab === 0 && editors.files
              ? [['download', 'Export sound', () => app.open('files', 'export', { soundId: item.s.id })]]
              : []),
          ],
          e
        );
      };
    }
  }
  function render() {
    const old = $('#sound-list')?.scrollTop || 0;
    const cats = [...new Set(app.project.sounds.map((s) => s.category))];
    if (filter && !cats.includes(filter)) filter = '';
    el.innerHTML = `<div class="lib-head row">${icon('library', 19)}<h2>Library</h2><span class="spacer"></span>
    ${button('new', 'plus', 'Create or import', 'ghost ico')}${button('hide', 'x', 'Close library', 'ghost ico show-library')}</div>
    <label class="src-search">${icon('search', 16)}<input type="search" aria-label="Search library" placeholder="Search ${tabs[tab].toLowerCase()}" value="${esc(query)}"></label>
    <div class="lib-tabs">${tabs.map((n, i) => '<button data-tab="' + i + '" aria-pressed="' + (tab === i) + '">' + n + '</button>').join('')}</div>
    ${tab === 0 ? `<div class="filter-line"><select aria-label="Sound category"><option value="">All sounds</option>${cats.map((c) => '<option ' + (c === filter ? 'selected' : '') + '>' + esc(c) + '</option>').join('')}${packs.orchestra && !cats.includes('Orchestra') ? '<option value="@pack">+ Orchestra pack</option>' : ''}</select><small>${app.project.sounds.filter((s) => !filter || s.category === filter).length}</small></div>` : ''}
    <div id="sound-list"></div>
    <div class="library-create">
      ${editors.sound ? button('sound', 'waveform', 'Sound builder', 'builder-btn', 'Sound builder') : ''}
      ${editors.pattern ? button('pattern', 'grid', 'Pattern builder', 'builder-btn', 'Pattern builder') : ''}
      ${editors.media ? '<div class="row">' + button('import', 'upload', 'Import audio or video', '', 'Import', 16) + button('record', 'mic', 'Record microphone', '', 'Record', 16) + '</div>' : ''}
    </div>`;
    list();
    $('#sound-list').scrollTop = old;
    el.querySelector('input').oninput = (e) => {
      query = e.target.value;
      list();
    };
    if (tab === 0)
      el.querySelector('select').onchange = (e) => {
        if (e.target.value === '@pack') {
          addPack();
          return;
        }
        filter = e.target.value;
        render();
      };
  }
  async function addPack() {
    try {
      app.toast('Loading orchestral instruments…');
      const pack = await packs.orchestra.load();
      const added = await pack.install(app);
      tab = 0;
      filter = 'Orchestra';
      query = '';
      render();
      app.toast(added ? 'Added ' + added + ' orchestral instruments' : 'Orchestra pack is installed');
    } catch (e) {
      filter = '';
      render();
      app.toast(e.message);
    }
  }
  el.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.tab != null) {
      stop?.();
      stop = null;
      tab = +b.dataset.tab;
      query = '';
      filter = '';
      render();
      $('#sound-list').scrollTop = 0;
      return;
    }
    const a = b.dataset.act;
    if (a === 'new')
      menu(b, [
        ...(editors.sound ? [['waveform', 'New sound', () => app.open('sound')]] : []),
        ...(editors.pattern ? [['grid', 'New pattern', () => app.open('pattern')]] : []),
        ...(editors.media
          ? [
              ['upload', 'Import audio or video', () => app.open('media', 'import')],
              ['mic', 'Record', () => app.open('media', 'record')],
            ]
          : []),
        ...(packs.orchestra ? [['piano', 'Orchestra pack', addPack]] : []),
      ]);
    if (a === 'sound' || a === 'pattern') app.open(a);
    if (a === 'record' || a === 'import') app.open('media', a);
    if (a === 'pack') addPack();
    if (a === 'hide') el.parentNode.classList.remove('library-open');
  };
  return {
    render,
    drop,
    reset() {
      filter = '';
      query = '';
      tab = 0;
    },
    cancel() {
      stop?.();
      stop = null;
      el.querySelector('.auditioning')?.classList.remove('auditioning');
    },
  };
}
