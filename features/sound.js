import { esc, uid, clamp } from '../core/helpers.js';
import { icon } from '../ui/icons.js';
import { editors, startup } from '../config.js';
import { playVoice, patchFor, presets, waveNames, waveAt } from '../audio/synth.js';

const factoryIds = new Set(presets.map((s) => s.id));
const notes = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B', 'C'];
const shortcuts = 'awsedftgyhujk';
const number = (n) => Number(n.toFixed(3));
const pct = (n) => Math.round(n * 100) + '%';
const signed = (n) => (n > 0 ? '+' : '') + number(n);
const seconds = (n) => (n >= 1 ? number(n) + ' s' : Math.round(n * 1000) + ' ms');
const pitch = (n) => signed(n) + ' st';
const freq = (n) => (n >= 1000 ? number(n / 1000) + ' kHz' : number(n) + ' Hz');
const waves = { ...waveNames };
delete waves.custom;

// A control definition maps a real patch value to a range or named choices.
// Simple and Studio edit the same properties, so switching mode loses nothing.
const specs = {
  wave: ['Wave A', waveNames],
  wave2: ['Wave B', waves],
  mix: ['Wave B mix', 0, 1, 0.01, pct],
  interval: ['Wave B pitch', -24, 24, 0.01, pitch],
  detune: ['Detune', -100, 100, 1, (n) => signed(n) + ' ct'],
  octave: ['Octave', -3, 3, 1, signed],
  tune: ['Tune', -36, 36, 1, pitch],
  gain: ['Volume', 0, 1.2, 0.01, pct],
  attack: ['Attack', 0.001, 1.5, 0.001, seconds, 'log'],
  decay: ['Decay', 0.001, 3, 0.001, seconds, 'log'],
  sustain: ['Sustain', 0, 1, 0.01, pct],
  release: ['Release', 0.003, 2, 0.001, seconds, 'log'],
  cutoff: ['Filter cutoff', 80, 20000, 1, freq, 'log'],
  resonance: ['Resonance', 0, 14, 0.1, (n) => number(n) + ' dB'],
  sweep: ['Filter sweep', -48, 48, 1, pitch],
  filterTime: ['Sweep time', 0.002, 2, 0.001, seconds, 'log'],
  bend: ['Pitch bend', -48, 48, 1, pitch],
  bendTime: ['Bend time', 0.002, 2, 0.001, seconds, 'log'],
  wobble: ['Vibrato depth', 0, 150, 1, (n) => Math.round(n) + ' ct'],
  lfoHz: ['LFO speed', 0.1, 24, 0.1, freq],
  noise: ['Noise mix', 0, 1, 0.01, pct],
  noiseHz: ['Noise colour', 100, 15000, 1, freq, 'log'],
  noiseDecay: ['Noise length', 0.01, 3, 0.001, seconds, 'log'],
  noiseType: ['Noise filter', { highpass: 'High pass', lowpass: 'Low pass', bandpass: 'Band pass' }],
  echo: ['Echo', 0, 1, 0.01, pct],
  space: ['Space', 0, 1, 0.01, pct],
  drive: ['Roughness', 0, 1, 0.01, pct],
  root: ['Root note', 24, 96, 1, (n) => notes[n % 12] + (Math.floor(n / 12) - 1)],
  reverse: ['Direction', { false: 'Forward', true: 'Reverse' }],
};
const simpleLabels = {
  cutoff: 'Brightness',
  attack: 'Softness',
  decay: 'Length',
  noiseDecay: 'Length',
  wobble: 'Wobble',
  octave: 'High or low',
  drive: 'Roughness',
  release: 'Fade out',
};
const tabs = {
  Tone: ['wave', 'wave2', 'mix', 'interval', 'detune', 'tune', 'octave', 'gain'],
  Sample: ['root', 'reverse', 'tune', 'octave', 'gain'],
  Envelope: ['attack', 'decay', 'sustain', 'release', 'cutoff', 'resonance', 'sweep', 'filterTime'],
  Motion: ['bend', 'bendTime', 'wobble', 'lfoHz', 'echo', 'space', 'drive'],
  Noise: ['noise', 'noiseHz', 'noiseType', 'noiseDecay'],
};

const field = (p, key, simple) => {
  const [name, min, max, step, format, scale] = specs[key],
    title = (simple && simpleLabels[key]) || name;
  const v = p[key];
  if (typeof min === 'object') {
    return (
      '<label><span>' +
      title +
      '</span><select data-param="' +
      key +
      '">' +
      Object.entries(min)
        .map(
          ([value, name]) =>
            '<option value="' +
            value +
            '"' +
            (value === String(v) ? ' selected' : '') +
            '>' +
            name +
            '</option>'
        )
        .join('') +
      '</select></label>'
    );
  }
  const log = scale === 'log';
  const value = log ? Math.round((1000 * Math.log(clamp(v, min, max) / min)) / Math.log(max / min)) : v;
  return (
    '<label><span>' +
    title +
    '<output>' +
    format(v) +
    '</output></span><input data-param="' +
    key +
    '" type="range" min="' +
    (log ? 0 : min) +
    '" max="' +
    (log ? 1000 : max) +
    '" step="' +
    (log ? 1 : step) +
    '" value="' +
    value +
    '" aria-label="' +
    title +
    '" aria-valuetext="' +
    format(v) +
    '"></label>'
  );
};

function menu(sounds) {
  const groups = new Map();
  for (const s of sounds) {
    const category = s.category || 'My sounds';
    if (!groups.has(category)) groups.set(category, []);
    groups.get(category).push(s);
  }
  return Array.from(
    groups,
    ([category, items]) =>
      '<optgroup label="' +
      esc(category) +
      '">' +
      items.map((s) => '<option value="' + esc(s.id) + '">' + esc(s.name) + '</option>').join('') +
      '</optgroup>'
  ).join('');
}

function piano(octave) {
  let white = 0;
  return notes
    .map((note, i) => {
      const black = note.includes('♯'),
        name = note + (i === 12 ? octave + 1 : octave);
      if (!black) white++;
      const position = black ? ' style="left:' + white * 12.5 + '%"' : '';
      return (
        '<button type="button" data-key="' +
        i +
        '" class="' +
        (black ? 'sb-sharp' : 'sb-natural') +
        '"' +
        position +
        ' aria-label="' +
        name +
        '" title="' +
        name +
        ' (' +
        shortcuts[i].toUpperCase() +
        ')">' +
        (black ? '' : name) +
        '</button>'
      );
    })
    .join('');
}

export function open(app, soundId) {
  app.stop();
  const sounds = app.project.sounds;
  const initial = sounds.find((s) => s.id === soundId) || sounds.find((s) => s.id === 'pluck') || sounds[0];
  if (!initial) {
    app.toast('Add an instrument to start designing.');
    return;
  }
  const target =
    app.block?.kind === 'sound' && app.block.ref === soundId && !app.track?.locked ? app.block.id : null;
  let p = patchFor(initial),
    simple = app.simple,
    active = p.assetId ? 'Sample' : 'Tone';
  let keyOctave = 4,
    dirty = false,
    drawing = false,
    lastPoint = null,
    drawCursor = 0;
  let loopTimer,
    ctx,
    monitor,
    compressor,
    resize,
    selectedKey = 60,
    closed = false;
  const previews = new Map(),
    keysDown = new Set(),
    timers = new Set(),
    drafts = new Map();
  const modal = app.dialog('Sound builder', { width: 880, onClose: cleanup });
  modal.el.innerHTML =
    '<div class="sb-editor">' +
    '<div class="sb-top"><label class="sb-select"><span>Instrument</span><select aria-label="Instrument" data-source>' +
    menu(sounds) +
    '</select></label>' +
    '<button data-cmd="surprise">' +
    icon('shuffle') +
    ' Surprise me</button>' +
    '<div class="sb-mode"><button data-cmd="simple">Simple</button><button data-cmd="studio">Studio</button></div></div>' +
    '<div class="sb-monitors"><div class="sb-screen"><div class="sb-screentop"><span data-scope></span>' +
    '<button class="ghost" data-cmd="draw">' +
    icon('edit', 14) +
    ' Draw wave</button></div>' +
    '<canvas data-wave role="img" aria-label="Waveform preview"></canvas></div>' +
    '<div class="sb-screen"><div class="sb-screentop"><span data-env-title>Volume envelope</span></div>' +
    '<canvas data-env role="img" aria-label="Attack, decay, sustain and release"></canvas></div></div>' +
    '<div class="sb-tabs"></div><div class="sb-fields"></div>' +
    '<div class="sb-player"><button data-cmd="loop">' +
    icon('play', 16) +
    ' Play loop</button>' +
    '<span class="sb-note" title="The last key you play sets the note for this block."></span>' +
    '<span class="sb-tip">Play with A W S E D F T G Y H U J K</span>' +
    '<div class="sb-oct"><button data-cmd="lower" aria-label="Lower keyboard one octave">' +
    icon('minus', 15) +
    '</button>' +
    '<span></span><button data-cmd="higher" aria-label="Raise keyboard one octave">' +
    icon('plus', 15) +
    '</button></div></div>' +
    '<div class="sb-piano" role="group" aria-label="Audition notes"></div>' +
    '<div class="sb-save"><label><span>Sound name</span><input data-name aria-label="Sound name" type="text" maxlength="60"></label>' +
    '<button data-cmd="reset" aria-label="Reset sound" title="Reset to saved settings">' +
    icon('refresh', 17) +
    '</button>' +
    '<button data-cmd="copy">' +
    icon('copy', 16) +
    ' Save copy</button>' +
    '<button data-cmd="save">' +
    icon('save', 16) +
    ' Save changes</button>' +
    '<button data-cmd="pattern">' +
    icon('piano', 16) +
    ' Make pattern</button>' +
    '<button class="primary" data-cmd="add"></button></div></div>';
  const root = modal.el.firstElementChild;
  const q = (s) => root.querySelector(s);
  const cmd = (name) => q('[data-cmd="' + name + '"]');
  const nameInput = q('[data-name]'),
    wave = q('[data-wave]'),
    env = q('[data-env]');
  function cleanup() {
    closed = true;
    endLoop();
    for (const stop of previews.values()) stop();
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    previews.clear();
    window.removeEventListener('keydown', keyDown, true);
    window.removeEventListener('keyup', keyUp, true);
    window.removeEventListener('blur', releaseKeys);
    document.removeEventListener('visibilitychange', pauseOnHide);
    resize?.disconnect();
    if (monitor) {
      monitor.gain.setTargetAtTime(0, ctx.currentTime, 0.005);
      setTimeout(() => compressor.disconnect(), 70);
    }
  }
  function later(f, ms) {
    const id = setTimeout(() => {
      timers.delete(id);
      if (!closed) f();
    }, ms);
    timers.add(id);
  }

  function ensureAudio() {
    ctx = app.context();
    if (!monitor || monitor.context !== ctx) {
      monitor = ctx.createGain();
      monitor.gain.value = 0.67;
      compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -13;
      compressor.ratio.value = 10;
      compressor.attack.value = 0.002;
      monitor.connect(compressor);
      compressor.connect(ctx.destination);
    }
  }
  function audition(midi = 60, duration = 1.15, key = 'test') {
    if (!monitor) ensureAudio();
    previews.get(key)?.();
    const stop = playVoice(ctx, monitor, p, midi, 0.84, ctx.currentTime + 0.006, duration, {
      buffers: app.buffers,
    });
    previews.set(key, stop);
    later(
      () => {
        if (previews.get(key) === stop) previews.delete(key);
      },
      duration * 1000 + 70
    );
  }
  function preview() {
    if (!loopTimer) {
      ensureAudio();
      audition(selectedKey);
    }
  }
  function light(i) {
    const key = q('[data-key="' + i + '"]');
    if (key) key.classList.add('sb-lit');
    later(() => {
      if (!keysDown.has(i)) key?.classList.remove('sb-lit');
    }, 240);
  }
  function toggleLoop() {
    if (loopTimer) {
      endLoop();
      return;
    }
    ensureAudio();
    cmd('loop').innerHTML = icon('stop', 16) + ' Stop loop';
    cmd('loop').setAttribute('aria-pressed', 'true');
    let step = 0,
      next = ctx.currentTime;
    function tick() {
      const kit =
        p.category === 'Drums' || presets.some((s) => s.id === p.baseId && s.category === 'Drums');
      const i = kit ? [0, -1, 0, 0, -1, 0, 0, -1][step % 8] : [0, -1, 4, 7, -1, 9, 7, 4][step % 8];
      if (i >= 0) {
        const midi = (keyOctave + 1) * 12 + i;
        audition(midi, kit ? 0.48 : 0.55, 'loop' + (step % 8));
        light(i);
      }
      step++;
      next = Math.max(next + 0.3, ctx.currentTime + 0.04);
      loopTimer = setTimeout(tick, Math.max(2, (next - ctx.currentTime) * 1000));
    }
    tick();
  }
  function endLoop() {
    clearTimeout(loopTimer);
    loopTimer = null;
    for (const [k, stop] of previews) if (String(k).startsWith('loop')) stop();
    cmd('loop').innerHTML = icon('play', 16) + ' Play loop';
    cmd('loop').setAttribute('aria-pressed', 'false');
  }
  function press(i) {
    if (keysDown.has(i)) return;
    keysDown.add(i);
    selectedKey = (keyOctave + 1) * 12 + i;
    markNote();
    ensureAudio();
    audition(selectedKey, 12, i);
    q('[data-key="' + i + '"]').classList.add('sb-lit');
  }
  function release(i) {
    if (!keysDown.delete(i)) return;
    previews.get(i)?.(ctx.currentTime + 0.025, clamp(p.release, 0.055, 1));
    previews.delete(i);
    q('[data-key="' + i + '"]')?.classList.remove('sb-lit');
  }
  function releaseKeys() {
    for (const i of keysDown) release(i);
  }
  function pauseOnHide() {
    if (document.hidden) {
      releaseKeys();
      endLoop();
    }
  }
  function keyDown(e) {
    if (
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      e.target.closest?.('input,textarea,select,[contenteditable=true]')
    )
      return;
    if (!(root.closest('dialog') || root).contains(e.target) && e.target !== document.body) return;
    const i = e.key.length === 1 ? shortcuts.indexOf(e.key.toLowerCase()) : -1;
    if (i < 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) press(i);
  }
  function keyUp(e) {
    const i = shortcuts.indexOf(e.key.toLowerCase());
    if (keysDown.has(i)) {
      e.preventDefault();
      e.stopPropagation();
      release(i);
    }
  }

  function markNote() {
    const midi = Math.round(selectedKey);
    const text = notes[midi % 12] + (Math.floor(midi / 12) - 1);
    q('.sb-note').textContent = 'Block note · ' + text;
    cmd('add').title = (target ? 'Apply to block' : 'Add block') + ' at ' + text;
    const previous = q('.sb-piano [aria-current=true]');
    previous?.removeAttribute('aria-current');
    q('[data-key="' + (midi - (keyOctave + 1) * 12) + '"]')?.setAttribute('aria-current', 'true');
  }
  function keyboard() {
    q('.sb-piano').innerHTML = piano(keyOctave);
    q('.sb-oct span').textContent = 'Octave ' + keyOctave;
    cmd('lower').disabled = keyOctave <= 1;
    cmd('higher').disabled = keyOctave >= 7;
  }
  function refresh() {
    if (
      !Object.hasOwn(tabs, active) ||
      (active === 'Tone' && p.assetId) ||
      (active === 'Sample' && !p.assetId)
    )
      active = p.assetId ? 'Sample' : 'Tone';
    const keys = simple
      ? [
          'cutoff',
          p.assetId ? 'release' : p.noise > 0.65 ? 'noiseDecay' : 'decay',
          'attack',
          'octave',
          'wobble',
          'drive',
          'echo',
          'space',
        ]
      : tabs[active];
    const groups = Object.keys(tabs).filter((k) => k !== (p.assetId ? 'Tone' : 'Sample'));
    q('.sb-tabs').hidden = simple;
    q('.sb-tabs').innerHTML = groups
      .map((k) => '<button data-tab="' + k + '" aria-pressed="' + (active === k) + '">' + k + '</button>')
      .join('');
    q('.sb-fields').innerHTML = keys.map((k) => field(p, k, simple)).join('');
    cmd('simple').setAttribute('aria-pressed', String(simple));
    cmd('studio').setAttribute('aria-pressed', String(!simple));
    cmd('draw').hidden = !!p.assetId || simple;
    cmd('draw').innerHTML = icon(drawing ? 'check' : 'edit', 14) + (drawing ? ' Done' : ' Draw wave');
    wave.classList.toggle('sb-draw', drawing);
    if (drawing) {
      wave.tabIndex = 0;
      wave.setAttribute(
        'aria-label',
        'Draw oscillator A. Use left and right to select a point, up and down to move it.'
      );
    } else {
      wave.removeAttribute('tabindex');
      wave.setAttribute('aria-label', 'Waveform preview');
    }
    root.style.setProperty('--sb-colour', /^#[\da-f]{6}$/i.test(p.color) ? p.color : '#75edc8');
    q('[data-source]').value = p.id;
    cmd('save').hidden = factoryIds.has(p.id) || p.category === 'Orchestra';
    cmd('pattern').hidden = !editors.pattern;
    cmd('add').innerHTML =
      icon(target ? 'check' : 'plus', 16) + (target ? ' Apply to block' : ' Add block');
    nameInput.value = p.name;
    graph();
  }
  let envelopePoints = [],
    movingNode = null;
  function graph() {
    const data = p.assetId && app.buffers.get(p.assetId);
    q('[data-scope]').textContent = drawing
      ? 'Draw wave A'
      : p.assetId
        ? 'Sample'
        : p.noise > 0.8
          ? 'Noise'
          : waveNames[p.wave] + (p.mix > 0 ? ' + ' + waveNames[p.wave2] : '');
    const canEdit = !simple && p.noise <= 0.65;
    env.classList.toggle('sb-handle', canEdit);
    q('[data-env-title]').textContent = canEdit
      ? 'Envelope · Drag points'
      : p.noise > 0.65
        ? 'Noise envelope'
        : 'Volume envelope';
    for (const canvas of [wave, env]) {
      const w = canvas.clientWidth,
        h = canvas.clientHeight,
        r = Math.min(devicePixelRatio || 1, 2);
      if (!w || !h) continue;
      canvas.width = Math.round(w * r);
      canvas.height = Math.round(h * r);
      const g = canvas.getContext('2d'),
        color = getComputedStyle(root).getPropertyValue('--sb-colour').trim();
      g.scale(r, r);
      g.beginPath();
      for (let i = 1; i < 8; i++) {
        g.moveTo((i * w) / 8, 0);
        g.lineTo((i * w) / 8, h);
      }
      for (let i = 1; i < 4; i++) {
        g.moveTo(0, (i * h) / 4);
        g.lineTo(w, (i * h) / 4);
      }
      g.strokeStyle = '#ffffff12';
      g.lineWidth = 1;
      g.stroke();
      const gradient = g.createLinearGradient(0, 0, 0, h);
      gradient.addColorStop(0, color + '40');
      gradient.addColorStop(1, color + '00');
      g.lineWidth = 1.85;
      g.strokeStyle = color;
      g.lineJoin = 'round';
      g.beginPath();
      if (canvas === wave) {
        const a = data?.getChannelData(0);
        const start = data ? Math.floor((p.trimStart || 0) * data.sampleRate) : 0;
        const stop = data ? Math.floor((p.trimEnd || data.duration) * data.sampleRate) : 0;
        for (let i = 0; i <= w; i++) {
          const x = i / w,
            phase = x * 3.5;
          let v;
          if (drawing) v = p.customWave[Math.min(63, Math.round(x * 63))];
          else if (a)
            v =
              a[
                clamp(
                  Math.round(p.reverse ? stop - 1 - (stop - start) * x : start + (stop - start) * x),
                  0,
                  a.length - 1
                )
              ] || 0;
          else {
            const b = phase * 2 ** ((p.interval + p.detune * 0.01) / 12);
            v = waveAt(p.wave, phase, p.customWave) * (1 - p.mix) + waveAt(p.wave2, b) * p.mix;
            v = (1 - p.noise) * v + p.noise * Math.sin(i * 213.14) * Math.sin(i * 47.2);
          }
          g.lineTo(i, h * (0.5 - 0.42 * clamp(v, -1, 1)));
        }
        g.stroke();
        if (drawing) {
          g.fillStyle = color;
          g.beginPath();
          g.arc((drawCursor * w) / 63, 0.5 * h - 0.42 * h * p.customWave[drawCursor], 4, 0, Math.PI * 2);
          g.fill();
        }
      } else {
        const length = p.noise > 0.65 ? p.noiseDecay : p.decay;
        const sum = p.attack + length + 0.32 + p.release;
        const x1 = (w * p.attack) / sum,
          x2 = x1 + (w * length) / sum,
          x3 = x2 + (w * 0.32) / sum;
        const y = 6 + (1 - (p.noise > 0.65 ? 0 : p.sustain)) * (h - 12);
        const pts = [
          [0, h - 6],
          [x1, 6],
          [x2, y],
          [x3, y],
          [w, h - 6],
        ];
        envelopePoints = pts.slice(1, -1);
        for (const [x, v] of pts) g.lineTo(x, v);
        g.stroke();
        g.lineTo(w, h);
        g.lineTo(0, h);
        g.closePath();
        g.fillStyle = gradient;
        g.fill();
        for (const [x, v] of pts.slice(1, -1)) {
          g.fillStyle = color;
          g.beginPath();
          g.arc(x, v, canEdit ? 4.5 : 3.4, 0, Math.PI * 2);
          g.fill();
        }
      }
    }
  }

  // Drag envelope handles by inverting the same time-to-pixel transform
  // used by the graph. Keyboard users can adjust the matching range fields.
  env.onpointerdown = (e) => {
    if (!env.classList.contains('sb-handle')) return;
    const box = env.getBoundingClientRect();
    const d = envelopePoints.map(([x, y]) => Math.hypot(e.clientX - box.left - x, e.clientY - box.top - y));
    const index = d.indexOf(Math.min(...d));
    if (d[index] > 23) return;
    movingNode = index;
    env.setPointerCapture(e.pointerId);
    active = 'Envelope';
    drawing = false;
    refresh();
    e.preventDefault();
  };
  env.onpointermove = (e) => {
    if (movingNode === null || !env.hasPointerCapture(e.pointerId)) return;
    const box = env.getBoundingClientRect();
    const x = clamp((e.clientX - box.left) / box.width, 0.001, 0.999);
    if (movingNode === 0)
      p.attack = number(clamp((x * (p.decay + 0.32 + p.release)) / (1 - x), 0.001, 1.5));
    else if (movingNode === 1) {
      p.decay = number(clamp((x * (0.32 + p.release)) / (1 - x) - p.attack, 0.001, 3));
      p.sustain = number(clamp(1 - (e.clientY - box.top - 6) / (box.height - 12), 0, 1));
    } else p.release = number(clamp(((1 - x) * (p.attack + p.decay + 0.32)) / x, 0.003, 2));
    dirty = true;
    q('.sb-fields').innerHTML = tabs.Envelope.map((k) => field(p, k, false)).join('');
    graph();
  };
  env.onlostpointercapture = () => {
    if (movingNode !== null) preview();
    movingNode = null;
  };
  function startShape() {
    if (!p.customWave)
      p.customWave = Array.from({ length: 64 }, (_, i) =>
        clamp(waveAt(p.wave === 'custom' ? 'sine' : p.wave, i / 64), -1, 1)
      );
    // Keep a freshly drawn shape audible on noise-only and B-only patches.
    if (p.noise === 1) p.noise = 0.28;
    if (p.mix === 1) p.mix = 0.25;
    p.wave = 'custom';
    dirty = true;
  }
  function draw(e) {
    if (!drawing) return;
    const r = wave.getBoundingClientRect();
    const index = clamp(Math.round(((e.clientX - r.left) / r.width) * 63), 0, 63);
    const value = clamp((0.5 - (e.clientY - r.top) / r.height) / 0.42, -1, 1);
    const prior = lastPoint ?? { index, value };
    for (let i = Math.min(prior.index, index); i <= Math.max(prior.index, index); i++) {
      const f = (i - prior.index) / (index - prior.index || 1);
      p.customWave[i] = number(prior.value + (value - prior.value) * f);
    }
    p.customWave[index] = number(value);
    lastPoint = { index, value };
    drawCursor = index;
    graph();
  }
  wave.onpointerdown = (e) => {
    if (!drawing) return;
    e.preventDefault();
    wave.setPointerCapture(e.pointerId);
    lastPoint = null;
    draw(e);
  };
  wave.onpointermove = (e) => {
    if (wave.hasPointerCapture(e.pointerId)) draw(e);
  };
  wave.onpointerup = (e) => {
    if (drawing) {
      lastPoint = null;
      preview();
    }
  };
  wave.onkeydown = (e) => {
    if (!drawing || !e.key.startsWith('Arrow')) return;
    e.preventDefault();
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft')
      drawCursor = clamp(drawCursor + (e.key === 'ArrowRight' ? 1 : -1), 0, 63);
    else {
      p.customWave[drawCursor] = clamp(
        p.customWave[drawCursor] + (e.key === 'ArrowUp' ? 0.08 : -0.08),
        -1,
        1
      );
      preview();
    }
    graph();
  };

  function uniqueName(base) {
    const clean = base.trim().slice(0, 60) || 'New sound';
    let name = clean,
      i = 2;
    while (app.project.sounds.some((s) => s.name === name)) name = clean.slice(0, 54) + ' ' + i++;
    return name;
  }
  function save(mode) {
    const copy = mode === 'copy' || (mode !== 'save' && dirty);
    let sound = p;
    if (copy || mode === 'save') {
      sound = {
        ...p,
        name: copy ? uniqueName(p.name) : p.name.trim() || 'New sound',
        category: 'My sounds',
        baseId: p.baseId || p.id,
        id: copy ? uid() : p.id,
      };
    }
    if (mode === 'add' && target) {
      app.commit('Change block instrument', (project) => {
        if (copy) project.sounds.push(sound);
        for (const t of project.tracks) {
          const b = t.blocks.find((b) => b.id === target);
          if (b) {
            b.ref = sound.id;
            b.name = sound.name;
            b.note = selectedKey;
            break;
          }
        }
      });
      modal.close();
      return;
    }
    if (mode === 'add') {
      if (app.track?.locked) return app.toast('Unlock this layer before adding a block.');
      modal.close();
      const beats = startup.soundBeats || 1;
      app.insert(
        {
          name: sound.name,
          kind: 'sound',
          ref: sound.id,
          length: beats,
          loopBeats: beats,
          note: selectedKey,
        },
        app.track?.id,
        app.position,
        copy ? (project) => project.sounds.push(sound) : undefined
      );
      return;
    }
    if (copy || mode === 'save') {
      app.commit(copy ? 'Save sound copy' : 'Edit sound', (project) => {
        if (copy) project.sounds.push(sound);
        else {
          const i = project.sounds.findIndex((s) => s.id === p.id);
          if (i >= 0) project.sounds[i] = sound;
          for (const t of project.tracks)
            for (const b of t.blocks) if (b.kind === 'sound' && b.ref === p.id) b.name = sound.name;
        }
      });
    }
    modal.close();
    if (mode === 'pattern') app.open('pattern', null, sound.id);
    else app.toast(sound.name + ' saved to My sounds');
  }
  function load(s, reset = false) {
    if (!s) return;
    if (reset) drafts.delete(s.id);
    else if (dirty) drafts.set(p.id, p);
    p = patchFor(drafts.get(s.id) || s);
    dirty = drafts.has(s.id);
    drawing = false;
    lastPoint = null;
    active = p.assetId ? 'Sample' : 'Tone';
    refresh();
    preview();
  }
  function surprise() {
    const rand = (a, b) => number(a + (b - a) * Math.random());
    const pick = (items) => items[Math.floor(Math.random() * items.length)];
    if (!p.assetId) {
      p.wave = pick(['triangle', 'warm', 'sine', 'chime', 'organ', 'piano']);
      p.wave2 = pick(['triangle', 'sine', 'sawtooth']);
      p.interval = pick([0, 0, 7, 12, 12, 19]);
      p.mix = rand(0.2, 0.5);
      p.detune = Math.round(rand(-15, 15));
      p.noise = rand(0, 0.08);
      p.tune = 0;
      p.octave = pick([-1, 0, 0, 1]);
      p.decay = rand(0.16, 1.4);
      p.attack = rand(0.003, 0.12);
      p.sustain = rand(0.04, 0.6);
      p.bend = 0;
      p.gain = 0.38;
    } else p.tune = pick([-12, -7, 5, 7, 12]);
    p.space = rand(0.08, 0.46);
    p.echo = rand(0.02, 0.37);
    p.release = rand(0.05, 0.62);
    p.cutoff = Math.round(rand(1200, 7000));
    p.wobble = Math.round(rand(0, 23));
    p.name =
      pick(['Solar', 'Moon', 'Crystal', 'Wild', 'Velvet', 'Misty']) +
      ' ' +
      pick(['chime', 'spark', 'tide', 'pulse', 'glow', 'keys']);
    dirty = true;
    drawing = false;
    refresh();
    preview();
  }
  function edit(el) {
    const k = el.dataset.param;
    if (!k) return;
    const [, min, max, , format, scale] = specs[k];
    if (typeof min === 'object') {
      p[k] = k === 'reverse' ? el.value === 'true' : el.value;
      if (k === 'wave') {
        if (p.wave === 'custom') {
          startShape();
          drawing = true;
        } else drawing = false;
        refresh();
      }
    } else {
      p[k] = scale === 'log' ? number(min * (max / min) ** (+el.value / 1000)) : +el.value;
      if (simple && k === 'decay') p.release = clamp(p.decay * 0.48, 0.03, 1);
      const text = format(p[k]);
      el.previousElementSibling.querySelector('output').textContent = text;
      el.setAttribute('aria-valuetext', text);
    }
    dirty = true;
    graph();
  }
  root.addEventListener('input', (e) => {
    if (e.target === nameInput) {
      p.name = e.target.value;
      dirty = true;
    } else if (e.target.type === 'range') edit(e.target);
  });
  root.addEventListener('change', (e) => {
    const el = e.target;
    if (el.matches('[data-source]')) load(sounds.find((s) => s.id === el.value));
    else if (el.dataset.param) {
      if (el.tagName === 'SELECT') edit(el);
      preview();
    }
  });
  root.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const action = b.dataset.cmd;
    if (b.dataset.tab) {
      active = b.dataset.tab;
      drawing = false;
      refresh();
    } else if (b.dataset.key && e.detail === 0) {
      const i = +b.dataset.key;
      selectedKey = (keyOctave + 1) * 12 + i;
      markNote();
      ensureAudio();
      audition(selectedKey);
      light(i);
    } else if (action === 'loop') toggleLoop();
    else if (action === 'lower' || action === 'higher') {
      releaseKeys();
      keyOctave = clamp(keyOctave + (action === 'higher' ? 1 : -1), 1, 7);
      keyboard();
      selectedKey = (keyOctave + 1) * 12;
      markNote();
      preview();
    } else if (action === 'simple' || action === 'studio') {
      simple = action === 'simple';
      drawing = false;
      refresh();
    } else if (action === 'draw') {
      drawing = !drawing;
      if (drawing) {
        active = 'Tone';
        startShape();
      }
      refresh();
      if (drawing) wave.focus();
      else preview();
    } else if (action === 'surprise') surprise();
    else if (action === 'reset')
      load(
        sounds.find((s) => s.id === p.id),
        true
      );
    else if (['copy', 'save', 'add', 'pattern'].includes(action)) save(action);
  });
  q('.sb-piano').addEventListener('pointerdown', (e) => {
    const key = e.target.closest('[data-key]');
    if (!key || e.button !== 0) return;
    e.preventDefault();
    key.setPointerCapture(e.pointerId);
    press(+key.dataset.key);
  });
  q('.sb-piano').addEventListener('lostpointercapture', (e) => {
    if (e.target.dataset.key) release(+e.target.dataset.key);
  });
  window.addEventListener('keydown', keyDown, true);
  window.addEventListener('keyup', keyUp, true);
  window.addEventListener('blur', releaseKeys);
  document.addEventListener('visibilitychange', pauseOnHide);
  resize = new ResizeObserver(graph);
  resize.observe(wave);
  resize.observe(env);
  const current = app.block?.note;
  if (target && Number.isFinite(current)) {
    selectedKey = current;
    keyOctave = clamp(Math.floor(current / 12) - 1, 1, 7);
  }
  keyboard();
  refresh();
  markNote();
}
