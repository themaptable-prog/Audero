import { editors } from '../config.js';
import { $, button, menu } from './common.js';
import { icon } from './icons.js';
import { clamp, endBeat, esc, lengthText } from '../core/helpers.js';

export function transport(app) {
  const u = app.ui;
  const host = $('#top'),
    toolbar = $('#tools');
  const options = () => ({ rate: u.rate, loop: u.loop, metronome: u.metro, countIn: u.count ? 4 : 0 });
  function play() {
    if (u.running) {
      stop();
      return;
    }
    app.library.cancel();
    const s = u.selection;
    const to = s?.end ?? endBeat(app.project);
    if (u.position >= to - 1e-5 || u.position < (s?.start || 0)) u.position = s?.start || 0;
    try {
      const from = s?.start ?? 0;
      const resume = u.position > from || u.span ? { beat: u.position, index: u.span || 0 } : null;
      app.engine.play(
        {
          ...options(),
          from,
          to,
          repeats: !s,
          onBeat(beat, { remaining, index }) {
            u.span = index;
            u.position = beat;
            time(remaining);
            app.timeline.cursor(true);
          },
          onEnd() {
            u.span = 0;
            u.running = false;
            u.position = u.selection?.start || 0;
            app.timeline.cursor();
            update();
          },
        },
        resume
      );
      u.running = true;
      update();
    } catch (e) {
      app.toast(e.message);
    }
  }
  function stop(reset = false) {
    app.library?.cancel();
    app.engine.stop();
    u.running = false;
    if (reset) {
      u.span = 0;
      u.position = u.selection?.start || 0;
    }
    app.timeline.cursor();
    update();
  }
  function seek(beat) {
    const again = u.running;
    stop();
    u.span = 0;
    u.position = Math.max(0, beat);
    time();
    app.timeline.cursor();
    if (again) play();
  }
  function time(remaining = 0) {
    const s = (Math.max(0, u.position) * 60) / (app.project.bpm * app.project.fx.speed);
    const pad = (n) => String(n).padStart(2, '0');
    const clock = $('#clock');
    if (clock)
      clock.textContent = remaining
        ? 'In ' + remaining
        : pad(Math.floor(s / 60)) + ':' + pad(Math.floor(s % 60)) + '.' + pad(Math.floor(s * 100) % 100);
  }
  function update() {
    const b = host.querySelector('[data-act="play"]');
    if (!b) return;
    b.innerHTML = icon(u.running ? 'pause' : 'play', 20);
    b.title = b.ariaLabel = u.running
      ? 'Pause (Space)'
      : u.selection
        ? 'Play selection (Space)'
        : 'Play (Space)';
    time();
  }
  function header() {
    host.innerHTML = `
      <div class="brand"><img src="./assets/logo.svg" alt="">Audero</div>
      <button data-act="project" class="project-name" title="Project menu"><span class="ellipsis">${esc(app.project.name)}</span>${icon('chevron-down', 16)}</button>
      <button data-act="save" class="ico ghost" id="save" title="Save project file (Ctrl+S)" aria-label="Save project file">${icon('save')}</button>
      <div class="transport row">
        ${button('home', 'skip', 'Return to start')}${button('play', 'play', 'Play (Space)', 'play')}
        ${button('stop', 'stop', 'Stop and return')}${button('loop', 'repeat', 'Loop playback', 'ico ghost' + (u.loop ? ' on' : ''))}
        <button id="clock" data-act="timing" title="Playback options">00:00.00</button>
        <label class="bpm"><input id="bpm" aria-label="Project tempo in beats per minute" type="number" min="30" max="300" step="1" value="${app.project.bpm}"><span>BPM</span></label>
        ${button('metro', 'metro', 'Metronome', 'ico ghost' + (u.metro ? ' on' : ''))}
      </div>
      <div class="right-top row"><div class="switch"><button data-act="simple" aria-pressed="${app.simple}">Simple</button><button data-act="studio" aria-pressed="${!app.simple}">Studio</button></div>
      ${button('help', 'help', 'Help and shortcuts')}${button('export', 'download', 'Export music', 'primary export', '<span>Export</span>', 17)}</div>`;
    update();
    $('#bpm').onchange = (e) =>
      app.commit('Set tempo', (p) => (p.bpm = clamp(Math.round(+e.target.value || p.bpm), 30, 300)));
  }
  function tools() {
    const s = u.selection;
    toolbar.innerHTML = `
     ${button('library', 'library', 'Show or hide library', 'ico ghost show-library')}
     <h2>Arrangement</h2><i class="divider"></i>
     ${button('undo', 'undo', 'Undo (Ctrl+Z)')}${button('redo', 'redo', 'Redo (Ctrl+Shift+Z)')}
     <i class="divider hide-sm"></i>
     ${button('copy', 'copy', 'Copy selected blocks (Ctrl+C)', 'ico ghost hide-sm')}${button('paste', 'paste', 'Paste at playhead (Ctrl+V)', 'ico ghost hide-sm')}
     ${button('delete', 'trash', 'Delete selection', 'ico ghost hide-sm')}
     <div class="spacer"></div>
     ${s ? button('clear-selection', 'x', 'Clear selection', 'selection-btn', lengthText(s.end - s.start), 14) : ''}
     <button data-act="timing" title="Playback speed" class="rate-button ghost">${u.rate}×</button>
     <label class="snap">${icon('magnet', 16)}<select title="Snap to grid" aria-label="Snap to grid" id="snap">
     ${[
       [4, '1 bar'],
       [2, '2 beats'],
       [1, '1 beat'],
       [0.5, '½ beat'],
       [0.25, '¼ beat'],
       [0.125, '⅛ beat'],
     ]
       .map(
         ([v, n]) =>
           '<option value="' + v + '" ' + (app.project.snap === v ? 'selected' : '') + '>' + n + '</option>'
       )
       .join('')}
     </select></label><i class="divider"></i>
     <div class="zoom row">${button('out', 'minus', 'Zoom out')}<input type="range" aria-label="Timeline zoom" min="0" max="100" value="${app.timeline.scale()}">${button('in', 'plus', 'Zoom in')}${button('fit', 'fit', s ? 'Zoom to selection' : 'Fit entire project')}</div>
     ${button('options', 'more', 'Arrangement actions', 'ico ghost show-options')}`;
    $('#snap').onchange = (e) => app.commit('Change snap', (p) => (p.snap = +e.target.value));
    toolbar.querySelector('input').oninput = (e) => app.timeline.zoom(+e.target.value);
    const enable = (name, on) => (toolbar.querySelector('[data-act="' + name + '"]').disabled = !on);
    enable('undo', app.history.canUndo);
    enable('redo', app.history.canRedo);
    enable('copy', !!app.block);
    enable('paste', !!u.clipboard);
    enable('delete', !!app.block);
  }
  function timing() {
    const { el, close } = app.dialog('Playback', { width: 390 });
    el.innerHTML = `<div class="au-stack"><label>Listen at<select class="wide" id="playrate">${[0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map((r) => '<option ' + (u.rate === r ? 'selected' : '') + ' value="' + r + '">' + r + '×' + (r === 1 ? ' · Original speed' : '') + '</option>').join('')}</select></label>
    <span class="muted">Listening speed leaves the exported mix unchanged.</span>
    ${[
      ['loop', 'Loop the song or selection'],
      ['metro', 'Metronome'],
      ['count', 'Count in four beats'],
      ['follow', 'Follow playhead'],
    ]
      .map(
        ([k, n]) =>
          '<label class="row"><input type="checkbox" data-option="' +
          k +
          '" ' +
          (u[k] ? 'checked' : '') +
          '>' +
          n +
          '</label>'
      )
      .join('')}</div>
    <div class="dialog-actions"><button class="primary">Done</button></div>`;
    el.querySelector('button').onclick = close;
    el.onchange = (e) => {
      const k = e.target.dataset.option;
      if (k) u[k] = e.target.checked;
      else u.rate = +e.target.value;
      header();
      tools();
      if (u.running) app.engine.refresh(options());
    };
  }
  function action(e) {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const a = btn.dataset.act;
    if (a === 'play') play();
    else if (a === 'stop') stop(true);
    else if (a === 'home') {
      u.selection = null;
      seek(0);
      $('#scroll').scrollLeft = 0;
      app.timeline.mark();
      tools();
    } else if (a === 'loop' || a === 'metro') {
      u[a] = !u[a];
      header();
      if (u.running) app.engine.refresh(options());
    } else if (a === 'timing') timing();
    else if (a === 'options')
      menu(btn, [
        ['clock', 'Playback options', timing],
        ['copy', 'Copy', app.copy],
        ['paste', 'Paste', app.paste],
        ['trash', 'Delete', app.remove],
        ...(editors.repeats ? [['repeat', 'Repeat sections', () => app.open('repeats')]] : []),
        ['help', 'Help', app.help],
      ]);
    else if (a === 'simple' || a === 'studio') {
      u.simple = a === 'simple';
      try {
        localStorage.setItem('audero-mode', a);
      } catch {}
      app.render();
    } else if (a === 'delete') app.remove();
    else if (a === 'project') app.projectMenu(btn);
    else if (a === 'save' || a === 'export') app.open('files', a);
    else if (a === 'in' || a === 'out') app.timeline.zoom(app.timeline.scale() + (a === 'in' ? 8 : -8));
    else if (a === 'fit') app.timeline.fit();
    else if (a === 'clear-selection') app.range(null);
    else if (a === 'library') $('#studio').classList.toggle('library-open');
    else app[a]?.();
  }
  host.onclick = toolbar.onclick = action;
  return { header, tools, play, stop, seek, time };
}
