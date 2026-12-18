import { clamp } from '../core/helpers.js';
import { icon } from '../ui/icons.js';

export function clock(seconds, digits = 2) {
  const units = Math.round(seconds * 10 ** digits),
    minute = 60 * 10 ** digits;
  const part = ((units % minute) / 10 ** digits).toFixed(digits);
  return Math.floor(units / minute) + ':' + part.padStart(digits ? digits + 3 : 2, '0');
}

// Cache the envelope instead of redrawing a long recording on every trim.
function envelope(buffer) {
  const step = 256,
    peaks = new Float32Array(Math.ceil(buffer.length / step));
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < data.length; i++) {
      const j = i >> 8;
      peaks[j] = Math.max(peaks[j], Math.abs(data[i]));
    }
  }
  let top = 0.01;
  for (const peak of peaks) top = Math.max(top, peak);
  return (start, end) => {
    let max = 0;
    if (end - start > step) {
      for (let i = Math.floor(start / step); i < end / step; i++) max = Math.max(max, peaks[i]);
    } else {
      for (let c = 0; c < buffer.numberOfChannels; c++) {
        const data = buffer.getChannelData(c);
        for (let i = Math.floor(start); i < end; i++) max = Math.max(max, Math.abs(data[i]));
      }
    }
    return max / top;
  };
}

function reverseCut(ctx, buffer, start, end) {
  const copy = ctx.createBuffer(buffer.numberOfChannels, end - start, buffer.sampleRate);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    copy.copyToChannel(buffer.getChannelData(c).subarray(start, end), c);
    copy.getChannelData(c).reverse();
  }
  return copy;
}

export function waveform(el, app, buffer, original = {}) {
  el.innerHTML = `
    <div class="am-toolbar">
      <button data-play class="am-play">${icon('play')} Preview</button>
      <button data-loop aria-pressed="false">${icon('repeat')} Loop</button>
      <button data-reverse aria-pressed="${!!original.reverse}">${icon('refresh')} Reverse</button>
      <span class="spacer"></span>
      <button data-zoom title="Zoom to selection" aria-label="Zoom to selection">${icon('zoom-in')}</button>
      <button data-view title="Show full recording" aria-label="Show full recording">${icon('zoom-out')}</button>
    </div>
    <div class="am-wave">
      <canvas role="img" aria-label="Audio waveform. Drag to select a cut, or use the time fields below."></canvas>
      <div class="am-selection">
        <span data-edge="start" class="am-handle"></span>
        <span data-edge="end" class="am-handle"></span>
      </div>
      <div class="am-playhead" hidden></div>
    </div>
    <div class="am-scale muted"><span></span><span></span><span></span></div>
    <div class="am-times">
      <label>Start (s)<input type="number" inputmode="decimal" step="0.001" min="0" data-start></label>
      <label>End (s)<input type="number" inputmode="decimal" step="0.001" min="0" data-end></label>
      <div class="am-duration">Length<output></output></div>
      <button class="ghost" data-all>Use all</button>
    </div>`;
  const $ = (s) => el.querySelector(s);
  const canvas = $('canvas'),
    wave = $('.am-wave'),
    g = canvas.getContext('2d');
  const region = $('.am-selection'),
    playhead = $('.am-playhead'),
    playButton = $('[data-play]');
  const from = $('[data-start]'),
    to = $('[data-end]'),
    rate = buffer.sampleRate;
  const frames = buffer.length,
    range = envelope(buffer);
  const minimum = Math.min(frames, Math.ceil(rate * 0.001));
  let start = clamp(Math.round((original.trimStart || 0) * rate), 0, frames - minimum);
  let end = clamp(Math.round((original.trimEnd || buffer.duration) * rate), start + minimum, frames);
  let left = 0,
    right = frames,
    drag,
    loop = false,
    reverse = !!original.reverse;
  let source, frame;

  function fields() {
    const w = right - left;
    region.style.left = ((start - left) / w) * 100 + '%';
    region.style.width = ((end - start) / w) * 100 + '%';
    from.value = (start / rate).toFixed(3);
    to.value = (end / rate).toFixed(3);
    from.max = Math.floor(((end - minimum) / rate) * 1000) / 1000;
    to.min = Math.ceil(((start + minimum) / rate) * 1000) / 1000;
    to.max = Math.ceil((frames / rate) * 1000) / 1000;
    $('output').textContent = clock((end - start) / rate, 3);
    $('[data-zoom]').disabled = start === left && end === right;
    $('[data-view]').disabled = !left && right === frames;
  }
  function draw() {
    const width = canvas.clientWidth,
      height = canvas.clientHeight,
      dpr = Math.min(devicePixelRatio || 1, 2);
    if (!width || !height) return;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    g.scale(dpr, dpr);
    const divisions = Math.max(1, Math.floor(width / 3));
    g.fillStyle = getComputedStyle(canvas).color;
    for (let i = 0; i < divisions; i++) {
      const a = left + ((right - left) * i) / divisions;
      const b = left + ((right - left) * (i + 1)) / divisions;
      const h = Math.max(2, range(a, b) * height * 0.88);
      g.fillRect((i * width) / divisions, (height - h) / 2, 2, h);
    }
    el.querySelectorAll('.am-scale span').forEach((label, i) => {
      label.textContent = clock((left + ((right - left) * i) / 2) / rate, right - left < 5 * rate ? 3 : 2);
    });
    fields();
  }
  function stop() {
    if (!source) return;
    source.onended = null;
    source.stop();
    source.disconnect();
    source = null;
    cancelAnimationFrame(frame);
    playhead.hidden = true;
    playButton.innerHTML = icon('play') + ' Preview';
  }
  function play() {
    if (source) return stop();
    try {
      const ctx = app.context();
      const seconds = (end - start) / rate,
        offset = reverse ? 0 : start / rate;
      const node = ctx.createBufferSource(),
        volume = ctx.createGain();
      node.buffer = reverse ? reverseCut(ctx, buffer, start, end) : buffer;
      node.loop = loop;
      node.loopStart = offset;
      node.loopEnd = offset + seconds;
      volume.gain.value = 0.72;
      node.connect(volume).connect(ctx.destination);
      const at = ctx.currentTime;
      if (loop) node.start(at, offset);
      else node.start(at, offset, seconds);
      source = node;
      node.onended = stop;
      playhead.hidden = false;
      playButton.innerHTML = icon('stop') + ' Stop';
      function next() {
        const pos = ((ctx.currentTime - at) % seconds) * rate;
        playhead.style.left = (((reverse ? end - pos : start + pos) - left) * 100) / (right - left) + '%';
        frame = requestAnimationFrame(next);
      }
      next();
    } catch {
      stop();
      app.toast('Could not preview this cut. Try a shorter section.');
    }
  }
  playButton.onclick = play;
  $('[data-loop]').onclick = (e) => {
    loop = !loop;
    e.currentTarget.setAttribute('aria-pressed', String(loop));
    if (source) {
      stop();
      play();
    }
  };
  $('[data-reverse]').onclick = (e) => {
    reverse = !reverse;
    e.currentTarget.setAttribute('aria-pressed', String(reverse));
    if (source) {
      stop();
      play();
    }
  };
  const view = (a, b) => {
    left = a;
    right = b;
    draw();
  };
  $('[data-zoom]').onclick = () => view(start, end);
  $('[data-view]').onclick = () => view(0, frames);
  $('[data-all]').onclick = () => {
    stop();
    start = 0;
    end = frames;
    view(0, frames);
  };
  from.onchange = to.onchange = (e) => {
    stop();
    const raw = e.target.valueAsNumber;
    if (!Number.isFinite(raw)) return fields();
    if (e.target === from) start = clamp(Math.round(raw * rate), 0, end - minimum);
    else end = clamp(Math.round(raw * rate), start + minimum, frames);
    if (start < left || end > right) view(0, frames);
    else fields();
  };

  const location = (e) => {
    const box = wave.getBoundingClientRect();
    return clamp(left + Math.round(((e.clientX - box.left) * (right - left)) / box.width), left, right);
  };
  wave.onpointerdown = (e) => {
    if (e.button !== 0 || drag) return;
    stop();
    e.preventDefault();
    wave.setPointerCapture(e.pointerId);
    drag = {
      id: e.pointerId,
      anchor: location(e),
      edge: e.target.dataset.edge,
      x: e.clientX,
      changed: false,
    };
  };
  wave.onpointermove = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const x = location(e);
    if (!drag.changed && Math.abs(e.clientX - drag.x) < 2) return;
    drag.changed = true;
    if (drag.edge === 'start') start = Math.min(x, end - minimum);
    else if (drag.edge === 'end') end = Math.max(x, start + minimum);
    else {
      start = Math.min(x, drag.anchor, right - minimum);
      end = Math.max(x, drag.anchor, start + minimum);
    }
    fields();
  };
  wave.onpointerup = (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const x = location(e);
    if (!drag.changed && !drag.edge) {
      if (Math.abs(x - start) < Math.abs(x - end)) start = Math.min(x, end - minimum);
      else end = Math.max(x, start + minimum);
      fields();
    }
    drag = null;
  };
  wave.onlostpointercapture = () => {
    drag = null;
  };
  const observer = new ResizeObserver(draw);
  observer.observe(canvas);
  draw();
  return {
    read: () => ({ trimStart: start / rate, trimEnd: end / rate, reverse }),
    stop,
    dispose() {
      stop();
      observer.disconnect();
    },
  };
}
