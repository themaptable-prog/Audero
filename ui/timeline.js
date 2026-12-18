import { editors } from '../config.js';
import { $, button } from './common.js';
import { icon } from './icons.js';
import { esc, clamp, endBeat, snap, lengthText, positionText } from '../core/helpers.js';
import { place, regionLanes } from '../core/lanes.js';
import { drawWave } from './waveforms.js';

export function timeline(app) {
  const u = app.ui,
    host = $('#timeline'),
    scroller = $('#scroll'),
    map = $('#overview');
  let px = 12,
    head = 184,
    total = 64,
    height = 78,
    auto = true,
    visible = 64,
    extra = 0;
  const viewport = () => Math.max(110, scroller.clientWidth - head - 2);
  const scale = () => clamp((100 * Math.log(px / 1.5)) / Math.log(160), 0, 100);
  const anchor = (e) => e.clientX - scroller.getBoundingClientRect().left + scroller.scrollLeft - head;
  const point = (e) => clamp(anchor(e) / px, 0, total);
  const quant = (n) => snap(n, app.project.snap);
  const x = (b) => b * px;
  const getTrack = (e) => e.closest('[data-track]')?.dataset.track;
  const findTrack = (id) => app.project.tracks.find((t) => t.id === id);
  function trackMarkup(t) {
    const lanes = Math.max(1, ...t.blocks.map((b) => b.lane + 1));
    const isActive = app.track === t;
    return `<div class="layer ${t.locked ? 'locked' : ''} ${t.mute || (!t.solo && app.project.tracks.some((q) => q.solo)) ? 'silent' : ''} ${isActive ? 'active' : ''}" data-track="${esc(t.id)}" style="height:${lanes * height}px;--t:${t.color}">
      <div class="track-head">
        <div class="row name-row"><span class="layer-ico">${icon(t.icon, 18)}</span><button class="track-label ellipsis" data-cmd="name" title="Rename ${esc(t.name)}">${esc(t.name)}</button>
        <button class="ghost mini" data-cmd="menu" aria-label="Layer options" title="Layer options">${icon('more', 17)}</button></div>
        <div class="row layer-actions">
          <button title="Mute" aria-label="Mute ${esc(t.name)}" aria-pressed="${!!t.mute}" data-cmd="mute">M</button>
          <button title="Solo" aria-label="Solo ${esc(t.name)}" aria-pressed="${!!t.solo}" data-cmd="solo">S</button>
          <input type="range" aria-label="${esc(t.name)} volume" title="Layer volume" value="${t.fx.volume}" max="1.5" min="0" step=".01">
          <button title="${t.locked ? 'Unlock' : 'Lock'} layer" class="track-lock" aria-label="Lock ${esc(t.name)}" aria-pressed="${!!t.locked}" data-cmd="locked">${icon(t.locked ? 'lock' : 'unlock', 13)}</button>
        </div>
      </div>
      <div class="bed">${t.blocks
        .map(
          (
            b
          ) => `<div role="button" tabindex="0" aria-label="${esc(b.name)}, ${lengthText(b.length)}, bar ${positionText(b.start)}" class="clip ${u.ids.includes(b.id) ? 'picked' : ''}" data-block="${esc(b.id)}" style="left:${x(b.start)}px;top:${height * b.lane + 5}px;width:${Math.max(4, x(b.length) - 2)}px;height:${height - 10}px">
        <div class="clip-name"><span class="ellipsis">${esc(b.name)}</span>${b.group ? icon('link', 13) : b.mode === 'loop' && b.length > b.loopBeats ? icon('repeat', 12) : ''}</div>
        <canvas aria-hidden="true"></canvas><b class="handle resize-left"></b><b class="handle resize-right"></b></div>`
        )
        .join('')}
      </div></div>`;
  }
  function render() {
    const p = app.project;
    head = parseFloat(getComputedStyle(scroller).getPropertyValue('--head')) || 186;
    const length = Math.max(16, Math.ceil(endBeat(p) / 4) * 4);
    if (auto) px = Math.max(1.5, viewport() / Math.min(length, innerWidth < 640 ? 16 : 64));
    visible = viewport() / px;
    total = Math.min(
      1000000,
      Math.max(
        64,
        extra,
        length + 16,
        Math.ceil((u.selection?.end || 0) / 4) * 4 + 8,
        Math.ceil(visible / 4) * 4
      )
    );
    height = clamp(Math.floor((scroller.clientHeight - 116) / 6), app.simple ? 79 : 72, 104);
    const rr = regionLanes(p.repeats);
    const rowHeight = app.simple ? 29 : 25;
    let ticks = '';
    const skip = 4 * Math.max(1, Math.ceil(26 / (4 * px)));
    for (let i = 0; i < total; i += skip)
      ticks += '<span style="left:' + x(i) + 'px">' + (i / 4 + 1) + '</span>';
    host.style.cssText =
      '--ruler-top:' +
      (editors.repeats ? rr.count * rowHeight + 8 : 0) +
      'px;--unit:' +
      px +
      'px;--measure:' +
      4 * px +
      'px;--lane:' +
      height +
      'px;width:' +
      (x(total) + head) +
      'px';
    host.innerHTML = `
      <div class="markers">
       <div class="repeat-head sticky">${button('repeat', 'repeat', 'Create a repeat', 'add-repeat', '<span>Repeat</span>', 15)}${button('order', 'layers', 'View playback order', 'ico ghost', '', 15)}</div>
       <div class="repeat-row" style="height:${rr.count * rowHeight + 8}px">
        ${p.repeats.length ? '' : '<span class="repeat-hint">Drag here to repeat a section</span>'}
        ${p.repeats.map((r) => `<button class="region" data-region="${esc(r.id)}" style="left:${x(r.start)}px;top:${rr.map.get(r.id) * rowHeight + 4}px;width:${x(r.end - r.start) - 2}px;height:${rowHeight - 2}px" title="${esc(r.name)} · ${r.count} plays"><b class="handle resize-left"></b>${icon('repeat', 13)}<span class="ellipsis">${esc(r.name)}</span><strong>${r.count}×</strong><b class="handle resize-right"></b></button>`).join('')}
       </div>
       <div class="sticky layers-title"><span>Layers</span>${button('new-layer', 'plus', 'Add layer', 'ico ghost', '', 16)}</div>
       <div class="ruler">${ticks}</div>
      </div>
      ${p.tracks.map(trackMarkup).join('')}
      <div class="layer-bottom">${button('new-layer', 'plus', 'Add layer', 'ghost', 'Add layer', 16)}${button('extend', 'plus', 'Extend timeline by 16 bars', 'ghost', '16 bars', 15)}</div>
      <div id="range"></div><div id="playhead"></div><div id="drop-line"></div>`;
    host.querySelectorAll('.layer').forEach((row, i) => {
      const t = p.tracks[i];
      row.querySelectorAll('canvas').forEach((c, j) => drawWave(c, app, t, t.blocks[j]));
      const input = row.querySelector('input');
      input.oninput = () => (input.title = Math.round(input.value * 100) + '%');
      input.onchange = () => app.commit('Adjust layer volume', () => (t.fx.volume = +input.value));
    });
    drawMap();
    mark();
    cursor();
    const slider = $('#tools input');
    if (slider) slider.value = scale();
  }
  function mark() {
    const s = u.selection,
      el = $('#range');
    if (!el) return;
    el.hidden = !s;
    if (s) {
      el.style.left = head + x(s.start) + 'px';
      el.style.width = x(s.end - s.start) + 'px';
    }
  }
  function cursor(follow = false) {
    const el = $('#playhead');
    if (!el) return;
    const pos = x(u.position);
    el.style.left = head + pos + 'px';
    if (follow && u.follow && (pos > scroller.scrollLeft + viewport() - 1 || pos < scroller.scrollLeft))
      scroller.scrollLeft = Math.max(0, pos - 12);
    el.hidden = pos < scroller.scrollLeft - 0.5;
    if ($('#map-time')) $('#map-time').style.left = Math.min(100, (100 * u.position) / total) + '%';
  }
  function drawMap() {
    const tracks = app.project.tracks;
    map.innerHTML =
      '<div class="mini-map">' +
      tracks
        .map(
          (t) =>
            '<div>' +
            t.blocks
              .map(
                (b) =>
                  '<i style="background:' +
                  t.color +
                  ';left:' +
                  (b.start * 100) / total +
                  '%;width:' +
                  (b.length * 100) / total +
                  '%"></i>'
              )
              .join('') +
            '</div>'
        )
        .join('') +
      '<i id="map-window"></i><i id="map-time"></i></div>';
    mapScroll();
  }
  function mapScroll() {
    const el = $('#map-window');
    if (!el) return;
    el.style.left = (100 * scroller.scrollLeft) / x(total) + '%';
    el.style.width = Math.min(100, (100 * visible) / total) + '%';
  }
  scroller.onscroll = () => {
    mapScroll();
    cursor();
  };
  map.onpointerdown = (e) => {
    const box = map.firstElementChild.getBoundingClientRect();
    const move = (ev) =>
      (scroller.scrollLeft = ((ev.clientX - box.left) / box.width) * x(total) - viewport() / 2);
    move(e);
    drag(e, move, () => {});
  };
  function zoom(value, centre) {
    auto = false;
    const f =
      centre ??
      (u.position >= scroller.scrollLeft / px && u.position < (scroller.scrollLeft + viewport()) / px
        ? u.position
        : scroller.scrollLeft / px + visible * 0.5);
    const offset = x(f) - scroller.scrollLeft;
    px = 1.5 * 160 ** (clamp(value, 0, 100) / 100);
    render();
    scroller.scrollLeft = x(f) - offset;
    cursor();
  }
  function fit() {
    const s = u.selection,
      from = s?.start ?? 0,
      to = s?.end ?? endBeat(app.project);
    auto = false;
    px = clamp(viewport() / Math.max(0.125, to - from), 0.1, 240);
    render();
    scroller.scrollLeft = x(from);
    cursor();
  }
  scroller.addEventListener(
    'wheel',
    (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        zoom(scale() - e.deltaY * 0.05, point(e));
      }
    },
    { passive: false }
  );
  function drag(start, move, end, cancel = render) {
    const ac = new AbortController(),
      options = { signal: ac.signal };
    const run = (ev) => {
      if (ev.pointerId === start.pointerId) move(ev);
    };
    const finish = (ev) => {
      if (ev.pointerId !== start.pointerId) return;
      ac.abort();
      end(ev);
    };
    const abort = () => {
      ac.abort();
      cancel();
    };
    window.addEventListener('pointermove', run, options);
    window.addEventListener('pointerup', finish, options);
    window.addEventListener('pointercancel', abort, options);
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape') abort();
      },
      options
    );
    window.addEventListener('blur', abort, options);
  }
  function timeRange(e, isRepeat) {
    const start = quant(point(e));
    let moved = false;
    const previous = u.selection;
    drag(
      e,
      (ev) => {
        if (!moved && Math.abs(ev.clientX - e.clientX) < 5) return;
        moved = true;
        const target = quant(point(ev));
        u.selection = {
          start: Math.min(start, target),
          end: Math.max(start + (target === start ? app.project.snap : 0), target),
        };
        mark();
      },
      (ev) => {
        if (isRepeat) {
          const s = moved ? u.selection : { start, end: start + 4 };
          u.selection = previous;
          mark();
          app.open('repeats', undefined, s);
        } else if (moved) app.range(u.selection);
        else {
          u.selection = null;
          app.transport.seek(start);
          mark();
          app.transport.tools();
        }
      },
      () => {
        u.selection = previous;
        mark();
      }
    );
  }
  function resize(start, len, change, left, right) {
    const step = app.project.snap;
    if (left) {
      const at = clamp(quant(start + change), 0, Math.max(0, start + len - step));
      return [at, start + len - at];
    }
    if (right) return [start, Math.max(step, quant(len + change))];
    return [quant(start + change), len];
  }
  function blockDown(e, elem) {
    const t = findTrack(getTrack(elem)),
      b = t.blocks.find((v) => v.id === elem.dataset.block);
    const left = e.target.matches('.resize-left'),
      right = e.target.matches('.resize-right');
    const multi = e.shiftKey || e.metaKey || e.ctrlKey;
    if (multi || !u.ids.includes(b.id) || app.block !== b) app.select(t, b, multi);
    if (multi || t.locked || !u.ids.includes(b.id)) return;
    const list = app.selected();
    if (list.some(([layer]) => layer.locked)) return;
    const active = list.map(([a, c]) => [a, c, host.querySelector('[data-block="' + c.id + '"]')]);
    const earliest = Math.min(...list.map(([, c]) => c.start));
    let dest = t,
      delta = 0,
      len = b.length,
      moved = false;
    const baseIndex = app.project.tracks.indexOf(t),
      tracks = app.project.tracks;
    const nextTrack = (a) => tracks[tracks.indexOf(a) + tracks.indexOf(dest) - baseIndex];
    drag(
      e,
      (ev) => {
        if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return;
        moved = true;
        const change = (ev.clientX - e.clientX) / px;
        const [at, size] = resize(b.start, b.length, change, left, right);
        delta = left || right ? at - b.start : Math.max(-earliest, at - b.start);
        len = size;
        if (!left && !right) {
          const candidate = findTrack(getTrack(document.elementFromPoint(ev.clientX, ev.clientY) || elem));
          dest = candidate || t;
          if (active.some(([layer]) => !nextTrack(layer) || nextTrack(layer).locked)) dest = t;
        }
        for (const [a, c, node] of active) {
          if (c !== b && (left || right)) continue;
          const offset =
            host.querySelector('[data-track="' + nextTrack(a).id + '"]').offsetTop -
            node.closest('.layer').offsetTop;
          node.style.transform = 'translate(' + x(delta) + 'px,' + offset + 'px)';
          node.classList.add('dragging');
          if (left || right) node.style.width = Math.max(4, x(len) - 2) + 'px';
        }
      },
      () => {
        if (!moved) return;
        const changed = new Set();
        app.commit(left || right ? 'Resize block' : 'Move blocks', () => {
          for (const [a, c] of list) {
            if (c !== b && (left || right)) continue;
            const target = nextTrack(a);
            changed.add(a);
            changed.add(target);
            if (a !== target) {
              a.blocks.splice(a.blocks.indexOf(c), 1);
              target.blocks.push(c);
            }
            c.start = Math.max(0, c.start + delta);
            if (c === b) c.length = len;
          }
          for (const a of changed) place(a, a === dest ? b : null);
          u.trackId = dest.id;
        });
        render();
      }
    );
  }
  function regionDown(e, el) {
    const r = app.project.repeats.find((v) => v.id === el.dataset.region);
    const left = e.target.matches('.resize-left'),
      right = e.target.matches('.resize-right');
    let result;
    drag(
      e,
      (ev) => {
        if (!result && Math.abs(ev.clientX - e.clientX) < 4) return;
        result = resize(r.start, r.end - r.start, (ev.clientX - e.clientX) / px, left, right);
        el.style.left = x(result[0]) + 'px';
        el.style.width = x(result[1]) - 2 + 'px';
      },
      () => {
        if (!result) {
          app.open('repeats', r.id);
          return;
        }
        app.commit('Move repeat', () => {
          r.start = result[0];
          r.end = r.start + result[1];
        });
        render();
      }
    );
  }
  host.onpointerdown = (e) => {
    if (e.button !== 0 || e.target.closest('input')) return;
    const elem = e.target.closest('.clip'),
      reg = e.target.closest('[data-region]');
    if (elem) {
      e.preventDefault();
      blockDown(e, elem);
    } else if (reg) regionDown(e, reg);
    else if (e.target.closest('.ruler,.repeat-row')) timeRange(e, !!e.target.closest('.repeat-row'));
    else if (e.target.closest('.bed')) {
      const t = findTrack(getTrack(e.target));
      app.select(t);
      timeRange(e, false);
    }
  };
  host.onclick = (e) => {
    const cmd = e.target.closest('[data-cmd]')?.dataset.cmd;
    const a = e.target.closest('[data-act]')?.dataset.act;
    const id = getTrack(e.target);
    if (a === 'repeat' || a === 'order') app.open('repeats', undefined, undefined, a === 'order');
    if (a === 'new-layer') app.addLayer();
    if (a === 'extend') {
      extra = total + 64;
      render();
      scroller.scrollLeft = x(extra - 64);
    }
    if (!id || !e.target.closest('.track-head') || e.target.closest('input')) return;
    const t = findTrack(id);
    if (['mute', 'solo', 'locked'].includes(cmd)) app.commit('Toggle ' + cmd, () => (t[cmd] = !t[cmd]));
    else {
      app.select(t);
      if (cmd === 'name') app.rename(t);
      if (cmd === 'menu') app.layerMenu(e.target.closest('button'));
    }
  };
  host.oncontextmenu = (e) => {
    const el = e.target.closest('.clip'),
      t = findTrack(getTrack(e.target));
    if (!t) return;
    e.preventDefault();
    if (el) {
      if (!u.ids.includes(el.dataset.block))
        app.select(
          t,
          t.blocks.find((b) => b.id === el.dataset.block)
        );
      app.blockMenu(el, e);
    } else {
      app.select(t);
      if (e.target.closest('.bed')) app.transport.seek(quant(point(e)));
      app.layerMenu(e.target, e);
    }
  };
  host.ondblclick = (e) => {
    const el = e.target.closest('.clip');
    if (el) {
      app.edit();
    } else if (editors.pattern && e.target.closest('.bed')) app.open('pattern');
  };
  host.onkeydown = (e) => {
    if (e.target.matches('.clip') && ['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault();
      const t = findTrack(getTrack(e.target)),
        b = t.blocks.find((b) => b.id === e.target.dataset.block);
      if (t.locked) return app.toast('Unlock this layer to move its blocks');
      app.select(t, b);
      const change = e.key === 'ArrowRight' ? app.project.snap : -app.project.snap;
      const affected = app.selected();
      if (affected.some(([a]) => a.locked)) return app.toast('Unlock the selected layers first');
      const offset = Math.max(change, -Math.min(...affected.map(([, c]) => c.start)));
      app.commit(e.shiftKey ? 'Resize block' : 'Move blocks', () => {
        if (e.shiftKey) b.length = Math.max(app.project.snap, b.length + change);
        else for (const [, c] of affected) c.start += offset;
        for (const [a] of affected) place(a, a === t ? b : null);
      });
      app.timeline.reveal(b.start);
      host.querySelector('[data-block="' + b.id + '"]')?.focus({ preventScroll: true });
    }
    if (e.key === 'Enter' && e.target.matches('.clip')) {
      const t = findTrack(getTrack(e.target));
      app.select(
        t,
        t.blocks.find((b) => b.id === e.target.dataset.block)
      );
      app.edit();
    }
    if (e.key === 'Enter' && e.target.dataset.region) app.open('repeats', e.target.dataset.region);
  };
  host.ondragover = (e) => {
    e.preventDefault();
    const el = $('#drop-line');
    el.style.display = 'block';
    el.style.left = head + x(quant(point(e))) + 'px';
  };
  host.ondragleave = () => ($('#drop-line').style.display = 'none');
  host.ondrop = (e) => {
    e.preventDefault();
    $('#drop-line').style.display = 'none';
    const t = findTrack(getTrack(e.target)) || app.track;
    const at = quant(point(e));
    app.select(t);
    app.transport.seek(at);
    if (e.dataTransfer.files.length) app.fileDrop(e.dataTransfer.files[0]);
    else app.library.drop(e.dataTransfer.getData('text/plain'), t.id, at);
  };
  new ResizeObserver(() => {
    if (app.project) render();
  }).observe(scroller);
  return {
    render,
    mark,
    cursor,
    zoom,
    fit,
    scale,
    reset() {
      auto = true;
      extra = 0;
      scroller.scrollLeft = scroller.scrollTop = 0;
    },
    reveal(beat) {
      if (beat < scroller.scrollLeft / px || beat > (scroller.scrollLeft + viewport()) / px - 0.5)
        scroller.scrollLeft = Math.max(0, x(beat) - viewport() * 0.22);
    },
  };
}
