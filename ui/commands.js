import { editors, addons } from '../config.js';
import { menu, $ } from './common.js';
import { icon } from './icons.js';
import { esc, uid, snap } from '../core/helpers.js';
import { layer, colors, duplicateSource, sampleProject } from '../core/model.js';
import { place } from '../core/lanes.js';

export function commands(app) {
  const u = app.ui,
    guard = () => {
      if (app.selected().some(([t]) => t.locked)) {
        app.toast('Unlock the layer first');
        return true;
      }
      return false;
    };
  const forEditor = (name, ...entries) => (editors[name] ? entries : []);
  const files = (mode) => () => app.open('files', mode);
  function edit() {
    const b = app.block;
    if (!b || guard()) return;
    if (!editors[b.kind === 'audio' ? 'media' : b.kind]) return blockDetails();
    if (b.kind === 'audio') app.open('media', 'edit', b.id);
    else app.open(b.kind, b.ref);
  }
  function copy() {
    const selected = app.selected();
    if (!selected.length) return;
    u.clipboard = structuredClone(selected.map(([t, b]) => ({ index: app.project.tracks.indexOf(t), b })));
    app.transport.tools();
    app.toast('Copied ' + u.clipboard.length + ' block' + (u.clipboard.length === 1 ? '' : 's'));
  }
  function paste(fromDuplicate = false, independent = false) {
    if (!u.clipboard?.length) return;
    const list = structuredClone(u.clipboard),
      p = app.project;
    const firstIndex = Math.min(...list.map((a) => a.index));
    const base = fromDuplicate ? firstIndex : p.tracks.indexOf(app.track);
    const firstBeat = Math.min(...list.map((a) => a.b.start));
    const target = fromDuplicate
      ? Math.max(...list.map((a) => a.b.start + a.b.length))
      : snap(u.position, p.snap);
    if (list.some((x) => p.tracks[x.index + base - firstIndex]?.locked))
      return app.toast('Unlock the destination layer first');
    if (
      list.some(
        ({ b }) =>
          !{ pattern: p.patterns, audio: p.assets, sound: p.sounds }[b.kind].some((s) => s.id === b.ref)
      )
    )
      return app.toast('The copied source is no longer in this project');
    app.commit('Paste blocks', () => {
      u.ids = [];
      const groups = new Map();
      for (const { index, b } of list) {
        const i = index + base - firstIndex;
        while (i >= p.tracks.length) p.tracks.push(layer(p.tracks.length));
        const t = p.tracks[i];
        b.start = target + b.start - firstBeat;
        b.id = uid();
        if (b.group) {
          if (!groups.has(b.group)) groups.set(b.group, uid());
          b.group = groups.get(b.group);
        }
        if (independent) duplicateSource(p, b);
        t.blocks.push(b);
        place(t, b);
        u.ids.push(b.id);
      }
      u.trackId = p.tracks[base].id;
      u.scope = 'block';
    });
    app.timeline.reveal(target);
  }
  function duplicate(independent = false) {
    if (!app.block || guard()) return;
    copy();
    paste(true, independent);
  }
  function group() {
    if (guard()) return;
    const id = app.block?.group ? null : uid();
    app.commit(id ? 'Group blocks' : 'Ungroup blocks', () => {
      for (const [, b] of app.selected()) {
        if (id) b.group = id;
        else delete b.group;
      }
    });
  }
  async function remove() {
    const selected = app.selected();
    if (!selected.length || guard()) return;
    if (
      !(await app.confirm(
        'Delete ' +
          (selected.length === 1 ? '“' + selected[0][1].name + '”' : selected.length + ' selected blocks') +
          '?',
        true
      ))
    )
      return;
    app.commit('Delete blocks', (p) => {
      for (const t of p.tracks) {
        t.blocks = t.blocks.filter((b) => !u.ids.includes(b.id));
        place(t);
      }
      u.ids = [];
    });
  }
  async function rename(obj) {
    const name = await app.prompt('Name', obj.name);
    if (name) app.commit('Rename', () => (obj.name = name));
  }
  function addLayer() {
    const t = layer(app.project.tracks.length);
    u.ids = [];
    u.trackId = t.id;
    u.scope = 'track';
    app.commit('Add layer', (p) => p.tracks.push(t));
    $('#scroll').scrollTop = $('#scroll').scrollHeight;
  }
  async function deleteLayer() {
    const t = app.track;
    if (t.locked) return app.toast('Unlock this layer before deleting it');
    if (!(await app.confirm('Delete “' + t.name + '” and all ' + t.blocks.length + ' blocks on it?', true)))
      return;
    app.commit('Delete layer', (p) => {
      p.tracks.splice(p.tracks.indexOf(t), 1);
      if (!p.tracks.length) p.tracks.push(layer(0));
      u.ids = [];
      u.trackId = p.tracks[0].id;
    });
  }
  function blockDetails() {
    if (guard()) return;
    const b = app.block,
      t = app.track;
    const { el, close } = app.dialog('Block settings', { width: 500 });
    el.innerHTML = `<form class="au-stack">
      <label>Block name<input class="wide" required name="name" maxlength="80" value="${esc(b.name)}"></label>
      <div class="au-fields"><label>Start bar<input name="bar" type="number" required min="1" max="100000" value="${Math.floor(b.start / 4) + 1}"></label>
      <label>Beat in bar<input name="beat" type="number" required min="1" step="any" max="4.999999" value="${1 + (b.start % 4)}"></label>
      <label>Length in beats<input name="length" required type="number" min=".001" step="any" max="100000" value="${b.length}"></label></div>
      <label>When resized<select name="mode" class="wide">${[
        ['loop', 'Loop the contents'],
        ['trim', 'Trim the contents'],
        ['stretch', 'Stretch to fit'],
      ]
        .map(
          ([v, n]) =>
            '<option value="' + v + '" ' + (b.mode === v ? 'selected' : '') + '>' + n + '</option>'
        )
        .join('')}</select></label>
      ${b.kind === 'sound' ? '<div class="au-fields"><label>Note (MIDI)<input type="number" name="note" min="0" max="127" value="' + b.note + '"></label><label>Beats per sound<input name="cycle" type="number" min=".0625" max="128" step="any" value="' + b.loopBeats + '"></label></div>' : ''}
      ${b.kind !== 'sound' || app.project.sounds.find((s) => s.id === b.ref)?.assetId ? '<label><input type="checkbox" name="reverse" ' + (b.reverse ? 'checked' : '') + '> Reverse ' + (b.kind === 'pattern' ? 'note order' : 'audio') + '</label>' : ''}
      <div class="dialog-actions"><button class="primary">Apply</button></div></form>`;
    el.querySelector('form').onsubmit = (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      app.commit('Edit block settings', () => {
        b.name = f.get('name').trim() || b.name;
        b.start = (+f.get('bar') - 1) * 4 + (+f.get('beat') - 1);
        b.length = +f.get('length');
        b.mode = f.get('mode');
        b.reverse = f.has('reverse');
        if (f.has('cycle')) {
          b.loopBeats = +f.get('cycle');
          b.note = +f.get('note');
        }
        place(t, b);
      });
      close();
      app.timeline.reveal(b.start);
    };
  }
  function blockMenu(btn, ev) {
    const b = app.block;
    if (!b) return;
    const many = u.ids.length > 1;
    menu(
      btn,
      [
        ...forEditor(b.kind === 'audio' ? 'media' : b.kind, [
          'edit',
          b.kind === 'audio' ? 'Edit cut' : 'Edit ' + b.kind,
          edit,
        ]),
        ['settings', 'Block settings', blockDetails],
        ...forEditor('effects', ['sliders', 'Effects', () => app.open('effects', 'block')]),
        ['repeat', 'Select this range', () => app.range({ start: b.start, end: b.start + b.length })],
        null,
        ['copy', 'Copy', copy, 'Ctrl C'],
        ['paste', 'Paste', () => paste(), 'Ctrl V', !u.clipboard],
        ['link', 'Duplicate', () => duplicate(), 'Ctrl D'],
        ...(b.kind === 'audio' ? [] : [['unlink', 'Independent copy', () => duplicate(true)]]),
        ...(many || b.group
          ? [[b.group ? 'unlink' : 'link', b.group ? 'Ungroup' : 'Group blocks', group]]
          : []),
        null,
        ['trash', many ? 'Delete blocks' : 'Delete block', remove, 'Del'],
      ],
      ev
    );
  }
  function layerMenu(btn, ev) {
    const t = app.track,
      p = app.project,
      i = p.tracks.indexOf(t);
    const shift = (d) =>
      app.commit('Reorder layers', () => {
        p.tracks.splice(i, 1);
        p.tracks.splice(i + d, 0, t);
      });
    menu(
      btn,
      [
        ['edit', 'Rename layer', () => rename(t)],
        ...forEditor('effects', [
          'sliders',
          'Layer effects',
          () => app.open('effects', 'track'),
          '',
          t.locked,
        ]),
        [
          'sparkles',
          'Layer colour',
          () => {
            const { el, close } = app.dialog('Layer colour', { width: 372 });
            el.className += ' row';
            el.style.flexWrap = 'wrap';
            colors.forEach((c, i) => {
              const b = document.createElement('button');
              b.style.cssText = 'width:54px;height:54px;background:' + c + ';color:#191b21';
              b.ariaLabel = ['Mint', 'Violet', 'Peach', 'Blue', 'Pink', 'Gold', 'Aqua', 'Green'][i];
              if (t.color === c) b.innerHTML = icon('check');
              b.onclick = () => {
                app.commit('Change colour', () => (t.color = c));
                close();
              };
              el.append(b);
            });
          },
        ],
        [
          t.locked ? 'unlock' : 'lock',
          t.locked ? 'Unlock layer' : 'Lock layer',
          () => app.commit('Lock layer', () => (t.locked = !t.locked)),
        ],
        ['layers', 'Move up', () => shift(-1), '', i === 0],
        ['layers', 'Move down', () => shift(1), '', i === p.tracks.length - 1],
        ['paste', 'Paste at playhead', () => paste(), '', !u.clipboard],
        null,
        ['plus', 'Add layer', addLayer],
        ['trash', 'Delete layer', deleteLayer, '', t.locked],
      ],
      ev
    );
  }
  function templates() {
    const { el, close } = app.dialog('New project', { width: 450 });
    el.classList.add('au-stack');
    for (const [value, name, desc, img] of [
      ['blank', 'Blank song', 'Three empty layers', 'plus'],
      ['bloom', 'Midnight Bloom', 'Six-layer electronic pop demo', 'piano'],
      ['beat', 'Fresh beats', 'A beat and a bassline', 'drum'],
      ['chill', 'Afterglow', 'Gentle chords and a wide pad', 'waves'],
    ]) {
      const btn = document.createElement('button');
      btn.className = 'template';
      btn.innerHTML = icon(img, 22) + '<span>' + name + '<small>' + desc + '</small></span>';
      btn.onclick = async () => {
        if (
          !(await app.confirm(
            'Start “' + name + '”? This replaces your current arrangement and clears undo history.'
          ))
        )
          return;
        if (
          editors.files &&
          !(await app.flush()) &&
          !(await app.confirm('Local save is unavailable. Continue without a backup?'))
        )
          return;
        close();
        app.replace(sampleProject(value), new Map());
      };
      el.append(btn);
    }
  }
  function projectMenu(btn) {
    menu(btn, [
      ['plus', 'New project', templates],
      ['edit', 'Rename song', () => rename(app.project)],
      ...forEditor(
        'files',
        null,
        ['folder', 'Open project', files('open'), 'Ctrl O'],
        ['save', 'Save project file', files('save'), 'Ctrl S'],
        ['clock', 'Local history', files('recover')],
        ['download', 'Export music', files('export')]
      ),
      null,
      ...forEditor('effects', ['sliders', 'Project effects', () => app.open('effects', 'project')]),
      ...forEditor('repeats', ['repeat', 'Repeat sections', () => app.open('repeats')]),
      ...Object.entries(addons).map(([key, addon]) => [
        addon.icon || 'plus',
        addon.title,
        () => app.open(key),
      ]),
      ['help', 'Help & shortcuts', help],
    ]);
  }
  function help() {
    const { el } = app.dialog('Making music in Audero', { width: 580 });
    el.classList.add('au-help');
    for (const [title, text] of [
      [
        'Start a song',
        'Open the song name to start a blank project or choose a template. Simple mode hides advanced controls. Switch back to Studio at any time.',
      ],
      [
        'Add a sound',
        'Tap an instrument icon to listen, tap its name to edit it, or drag it onto any layer. The + button places it at the playhead. Use Sound builder to design an instrument and Pattern builder to sequence notes.',
      ],
      [
        'Arrange blocks',
        'Drag a block or either edge to move or resize it. Overlaps temporarily stack on the same layer. Use the block menu for loop, trim or stretch. Double-click a block to edit its contents. Shift-click several blocks to group them.',
      ],
      [
        'Work on a section',
        'Drag across the bar numbers to select a range. Play, loop, export or zoom to the selection. Draw above the numbers for a saved repeat section. Select the stacked layers icon beside Repeat to see the playback order.',
      ],
      [
        'Control the mix',
        'Drag a dial up or right to increase its value. Double-click to reset it. Effects includes automation. M mutes a layer and S isolates it. Use the time display for metronome, count-in and listening speed.',
      ],
      [
        'Save and share',
        'Local history belongs to this browser. Download a .audero project before clearing site data or changing devices. Export WAV or MP3 for listeners, or MIDI for notes. Audio stays on your device.',
      ],
      [
        'Keyboard shortcuts',
        'Space plays or pauses. Home returns to the start. Delete removes blocks. Ctrl or ⌘ with C, V, D, Z and Shift Z gives copy, paste, duplicate, undo and redo. Ctrl or ⌘ with S saves and O opens. Escape clears a range.',
      ],
    ]) {
      el.insertAdjacentHTML('beforeend', '<div><h3>' + title + '</h3><p>' + text + '</p></div>');
    }
  }
  document.addEventListener('keydown', (e) => {
    if (
      document.querySelector('dialog[open]') ||
      e.target.closest('input,select,textarea,[contenteditable]')
    )
      return;
    const key = e.key.toLowerCase(),
      mod = e.ctrlKey || e.metaKey;
    const act = mod
      ? {
          c: copy,
          v: () => paste(),
          d: () => duplicate(),
          z: e.shiftKey ? app.redo : app.undo,
          y: app.redo,
          s: files('save'),
          o: files('open'),
          g: group,
        }[key]
      : {
          ' ': app.transport.play,
          home: () => {
            app.range(null);
            app.transport.seek(0);
            $('#scroll').scrollLeft = 0;
          },
          escape: () => app.range(null),
          delete: remove,
          backspace: remove,
          '?': help,
        }[key];
    if (!act || e.altKey) return;
    e.preventDefault();
    if (!e.repeat) act();
  });
  return {
    edit,
    copy,
    paste: () => paste(),
    duplicate,
    remove,
    rename,
    addLayer,
    deleteLayer,
    blockMenu,
    layerMenu,
    projectMenu,
    help,
  };
}
