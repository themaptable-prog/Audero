// Imported media is owned once by the project. Each block or playable instrument
// stores its own source interval. A cancelled edit leaves the project unchanged.
import { uid, esc } from '../core/helpers.js';
import { icon } from '../ui/icons.js';
import { place } from '../core/lanes.js';
import { waveform, clock } from './media-waveform.js';
import { capture, monitor } from './media-capture.js';

const titles = {
  import: 'Import audio or video',
  record: 'Record a sound',
  asset: 'Create a cut',
  edit: 'Edit audio block',
};
const errorNote = (message) => (message ? `<p class="am-error" role="alert">${esc(message)}</p>` : '');
const micProblem = (error) =>
  ({
    NotAllowedError:
      'Microphone permission was denied. Check the microphone setting for this site before trying again.',
    NotFoundError: 'No microphone was found. Connect one or import a sound instead.',
    NotReadableError: 'The microphone is busy or unavailable. Close other recording apps and try again.',
    SecurityError: 'Recording is blocked by your browser. Try opening Audero directly over HTTPS.',
  })[error.name] ||
  error.message ||
  'Could not record audio. Please try again.';

async function fingerprint(bytes) {
  if (!globalThis.crypto?.subtle) return;
  try {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(digest)].map((n) => n.toString(16).padStart(2, '0')).join('');
  } catch {
    /* Deduplication remains optional on older devices. */
  }
}

export function open(app, mode = 'import', id) {
  app.stop();
  let closed = false,
    generation = 0,
    release = () => {};
  const dialog = app.dialog(titles[mode] || titles.import, {
    width: 780,
    onClose() {
      closed = true;
      generation++;
      release();
    },
  });
  const root = document.createElement('div');
  root.className = 'am-media';
  dialog.el.append(root);
  const $ = (sel) => root.querySelector(sel);

  function page(html) {
    release();
    release = () => {};
    const key = ++generation;
    root.innerHTML = html;
    return () => !closed && key === generation;
  }

  function chooser(message = '') {
    page(`${errorNote(message)}
      <input type="file" accept="audio/*,video/*,.wav,.mp3,.m4a,.mp4,.mov,.ogg,.webm,.flac,.aac" hidden>
      <button class="am-drop">
        ${icon('upload', 32)}
        <strong>Choose a file or drop it here</strong>
        <span>Audio stays on this device. Only sound is taken from videos.</span>
      </button>
      <div class="am-footer">
        <small>WAV, MP3, M4A, MP4 or other formats your browser can read</small>
        <button data-mic>${icon('mic')} Record instead</button>
      </div>
      ${
        app.project.assets.length
          ? `<label class="am-recent">Reuse a source
        <select><option value="">Choose from this project</option>
          ${app.project.assets.map((a) => `<option value="${esc(a.id)}">${esc(a.name)} · ${clock(a.duration)}</option>`).join('')}
        </select></label>`
          : ''
      }`);
    const input = $('input'),
      drop = $('.am-drop');
    drop.onclick = () => input.click();
    input.onchange = () => {
      if (input.files[0]) load(input.files[0]);
    };
    drop.ondragover = (e) => {
      e.preventDefault();
      e.stopPropagation();
      drop.classList.add('is-over');
    };
    drop.ondragleave = () => drop.classList.remove('is-over');
    drop.ondrop = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer.files[0]) load(e.dataTransfer.files[0]);
    };
    $('[data-mic]').onclick = () => app.open('media', 'record');
    if ($('select'))
      $('select').onchange = (e) => {
        if (e.target.value) existing(e.target.value);
      };
  }

  function existing(assetId, block) {
    const asset = app.project.assets.find((a) => a.id === assetId);
    const buffer = app.buffers.get(assetId);
    if (!asset || !buffer)
      return chooser(
        'This audio is missing from the project. Choose the original file to import it again.'
      );
    edit(asset, buffer, block);
  }

  async function load(file) {
    if (!file.size) return chooser('This file is empty. Try another audio or video file.');
    const active = page(
      `<div class="am-reading" role="status">${icon('waveform', 32)} Reading ${esc(file.name)}…</div>`
    );
    let ctx, bytes;
    try {
      ctx = app.context();
      bytes = await file.arrayBuffer();
    } catch {
      if (active()) chooser('This file could not be read. Try a smaller file or different format.');
      return;
    }
    if (!active()) return;
    const sourceHash = await fingerprint(bytes);
    if (!active()) return;
    const match =
      sourceHash && app.project.assets.find((a) => a.sourceHash === sourceHash && app.buffers.has(a.id));
    if (match) return existing(match.id);
    const candidate = { id: uid(), name: (file.name.replace(/\.[^.]+$/, '') || 'Audio').slice(0, 90) };
    if (sourceHash) candidate.sourceHash = sourceHash;
    let buffer;
    try {
      buffer = await ctx.decodeAudioData(bytes);
    } catch {
      if (active()) extract(file, candidate, ctx);
      return;
    }
    if (active()) edit(candidate, buffer);
  }

  // Some browser containers work through an HTML media element only. Offer
  // real-time playback into a silent PCM sink without asking for a microphone.
  function extract(file, asset, ctx) {
    const active = page(`<div class="am-reading">${icon('waveform', 32)}
      <strong>${esc(file.name)}</strong>
      <span>This file needs an extra decoding step. Audero can try to read its audio silently in real time.</span>
      <div class="am-toolbar"><button data-back>Choose another file</button><button class="primary" data-read>Read audio</button></div>
      <output role="status"></output></div>`);
    $('[data-back]').onclick = () => chooser();
    $('[data-read]').onclick = async (e) => {
      e.currentTarget.disabled = true;
      $('output').textContent = 'Reading…';
      app.context();
      const player = document.createElement('video');
      player.playsInline = true;
      const url = URL.createObjectURL(file);
      let writer;
      release = () => {
        player.onended = player.onerror = player.ontimeupdate = null;
        writer?.dispose();
        player.pause();
        player.removeAttribute('src');
        player.load();
        URL.revokeObjectURL(url);
      };
      const fail = () => {
        if (active())
          chooser(
            'No playable audio track was found. Try another browser, or an audio-only WAV or MP3 file.'
          );
      };
      try {
        const input = ctx.createMediaElementSource(player);
        writer = await capture(ctx, input, 2);
        if (!active()) return writer.dispose();
        player.onerror = fail;
        player.ontimeupdate = () => {
          $('output').textContent =
            clock(player.currentTime, 0) +
            (Number.isFinite(player.duration) ? ' / ' + clock(player.duration, 0) : '');
        };
        player.onended = async () => {
          try {
            const buffer = await writer.finish();
            if (!active()) return;
            const audible = Array.from({ length: buffer.numberOfChannels }, (_, c) => c).some((c) =>
              buffer.getChannelData(c).some((x) => x !== 0)
            );
            if (!audible) return fail();
            edit(asset, buffer);
          } catch {
            fail();
          }
        };
        player.src = url;
        await player.play();
        if (active()) writer.start();
      } catch {
        fail();
      }
    };
  }

  function record(message = '') {
    const supported = !!navigator.mediaDevices?.getUserMedia;
    const problem = supported
      ? message
      : 'Recording needs a microphone and a secure page. Open Audero over HTTPS or use a local development server.';
    const active = page(`${errorNote(problem)}
      <div class="am-recorder">
        <div class="am-state" role="status">Ready to record</div>
        <time>0:00.00</time>
        <canvas width="1000" height="150" role="img" aria-label="Live microphone signal"></canvas>
        <label class="am-check"><input type="checkbox" data-count> Count in four beats</label>
        <button class="am-record" ${supported ? '' : 'disabled'}>${icon('mic')} Start recording</button>
      </div>
      <div class="am-footer">
        <small>Microphone access starts when you press record and ends when you stop.</small>
        <button data-import>${icon('upload')} Import a file</button>
      </div>`);
    const button = $('.am-record'),
      state = $('.am-state'),
      timer = $('time'),
      option = $('[data-count]');
    let stream,
      writer,
      frame,
      cue,
      stopMeter,
      recording = false;
    const stopTracks = () => {
      stream?.getTracks().forEach((track) => {
        track.onended = null;
        track.stop();
      });
      stream = null;
    };
    $('[data-import]').onclick = () => app.open('media', 'import');
    release = () => {
      recording = false;
      clearTimeout(cue);
      cancelAnimationFrame(frame);
      stopTracks();
      stopMeter?.();
      writer?.dispose();
    };
    const fail = (error) => {
      if (active()) record(micProblem(error));
    };
    async function stop() {
      if (!active() || !recording) return;
      recording = false;
      button.disabled = true;
      cancelAnimationFrame(frame);
      state.textContent = 'Preparing audio…';
      try {
        const pending = writer.finish();
        stopTracks();
        const buffer = await pending;
        if (active()) {
          const number = app.project.assets.length + 1;
          edit({ id: uid(), name: 'Recording ' + number }, buffer);
        }
      } catch (error) {
        fail(error);
      }
    }
    function start(ctx) {
      if (!active()) return;
      state.textContent = 'Recording';
      state.classList.add('is-live');
      writer.start();
      recording = true;
      button.innerHTML = icon('stop') + ' Stop recording';
      button.onclick = stop;
      stream.getAudioTracks()[0].onended = stop;
      const at = ctx.currentTime;
      function tick() {
        timer.textContent = clock(ctx.currentTime - at);
        frame = requestAnimationFrame(tick);
      }
      tick();
    }
    button.onclick = async () => {
      button.disabled = true;
      option.disabled = true;
      $('[data-import]').hidden = true;
      state.textContent = 'Waiting for microphone access…';
      try {
        const ctx = app.context();
        // This is the only permission request, reached by a deliberate click.
        stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        if (!active()) return stopTracks();
        const source = ctx.createMediaStreamSource(stream);
        writer = await capture(ctx, source);
        if (!active()) return writer.dispose();
        stopMeter = monitor(source, $('canvas'));
        button.disabled = false;
        if (!option.checked) return start(ctx);
        button.textContent = 'Cancel count-in';
        button.onclick = () => record();
        let beats = 4;
        function tick() {
          if (!active()) return;
          if (!beats) return start(ctx);
          state.textContent = 'Starting in ' + beats;
          const tone = ctx.createOscillator(),
            amp = ctx.createGain();
          tone.frequency.value = beats === 4 ? 880 : 660;
          const t = ctx.currentTime;
          amp.gain.setValueAtTime(0.08, t);
          amp.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
          tone.connect(amp).connect(ctx.destination);
          tone.start(t);
          tone.stop(t + 0.08);
          beats--;
          cue = setTimeout(tick, 60000 / app.project.bpm);
        }
        tick();
      } catch (error) {
        fail(error);
      }
    };
  }

  function edit(asset, buffer, block) {
    asset = { ...asset, duration: buffer.duration };
    const owned = () => app.project.assets.some((a) => a.id === asset.id);
    const fit = block && block.mode !== 'stretch' && Math.abs(block.length - block.loopBeats) < 0.0001;
    page(`<div class="am-info">
        <div class="am-title">${icon('waveform', 22)}<strong>${esc(asset.name)}</strong></div>
        <small>${clock(buffer.duration)} · ${buffer.numberOfChannels === 1 ? 'Mono' : buffer.numberOfChannels === 2 ? 'Stereo' : buffer.numberOfChannels + ' channels'} · ${buffer.sampleRate / 1000} kHz</small>
      </div>
      <small>Drag across the waveform to select a cut. Move either edge to fine-tune it.</small>
      <div data-wave></div>
      <div class="am-options">
        <label>${block ? 'Block name' : 'Cut name'}<input data-name type="text" maxlength="90" value="${esc(block?.name || asset.name)}"></label>
        ${
          block
            ? `<label class="am-check"><input type="checkbox" data-fit ${fit ? 'checked' : ''}> Fit block to cut</label>`
            : `<label class="am-check"><input type="checkbox" data-more> Keep slicing</label>`
        }
      </div>
      <small>The project keeps the full audio once, including parts outside this cut. Your original file stays untouched.</small>
      <div class="am-actions">
        ${!owned() ? `<button class="ghost" data-store>${icon('save')} Keep source</button>` : ''}
        ${mode === 'record' ? '<button class="ghost" data-retry>Retake</button>' : ''}
        <span class="spacer"></span>
        <button data-instrument>${icon('piano')} Make instrument</button>
        ${block ? '<button data-copy>Add as copy</button>' : ''}
        <button class="primary" data-apply>${block ? icon('check') + ' Apply cut' : icon('plus') + ' Add block'}</button>
      </div>`);
    const view = waveform($('[data-wave]'), app, buffer, block);
    release = () => view.dispose();
    const name = () => $('[data-name]').value.trim() || asset.name;
    function addSource(p) {
      if (p.assets.some((a) => a.id === asset.id)) return;
      app.buffers.set(asset.id, buffer);
      p.assets.push(asset);
    }
    if ($('[data-retry]')) $('[data-retry]').onclick = () => record();
    if ($('[data-store]'))
      $('[data-store]').onclick = () => {
        app.commit('Keep audio source', addSource);
        dialog.close();
        app.toast('Source added to this project');
      };
    $('[data-instrument]').onclick = () => {
      const sound = {
        id: uid(),
        name: name(),
        assetId: asset.id,
        ...view.read(),
        root: 60,
        category: 'My sounds',
        color: '#75edc8',
      };
      app.commit('Make sample instrument', (p) => {
        addSource(p);
        p.sounds.push(sound);
      });
      dialog.close();
      app.open('sound', sound.id);
      app.toast(sound.name + ' added to My sounds. Play C4 for the original pitch.');
    };
    let cutIndex = 1,
      nextBeat;
    function apply(asCopy = false) {
      const cut = view.read();
      const loopBeats = ((cut.trimEnd - cut.trimStart) * app.project.bpm) / 60;
      const changes = { name: name(), ...cut, loopBeats };
      const target =
        block && !asCopy
          ? app.project.tracks.find((t) => t.blocks.some((b) => b.id === block.id))
          : app.track;
      if (target?.locked) return app.toast('Unlock the layer first');
      view.stop();
      if (block && !asCopy) {
        if (!target) return app.toast('This block is no longer available');
        if ($('[data-fit]').checked) changes.length = loopBeats;
        app.commit('Edit audio cut', (p) => {
          const track = p.tracks.find((t) => t.id === target.id);
          const edited = track.blocks.find((b) => b.id === block.id);
          Object.assign(edited, changes);
          if (changes.length) place(track, edited);
        });
      } else {
        app.insert(
          { kind: 'audio', ref: asset.id, mode: 'loop', ...changes, length: loopBeats },
          target?.id,
          nextBeat,
          addSource
        );
        if ($('[data-more]')?.checked) {
          const added = app.block;
          if (added) nextBeat = added.start + added.length;
          $('[data-name]').value = asset.name.slice(0, 84) + ' ' + ++cutIndex;
          $('[data-store]')?.remove();
          $('[data-retry]')?.remove();
          app.toast('Block added. Select another cut.');
          return;
        }
      }
      dialog.close();
    }
    if ($('[data-copy]')) $('[data-copy]').onclick = () => apply(true);
    $('[data-apply]').onclick = () => apply();
  }

  if (mode === 'record') record();
  else if (mode === 'edit') {
    const block = app.project.tracks.flatMap((t) => t.blocks).find((b) => b.id === id);
    if (block?.kind === 'audio') existing(block.ref, block);
    else {
      dialog.close();
      app.toast('Select an audio block first');
    }
  } else if (mode === 'asset') existing(id);
  else if (id instanceof File) load(id);
  else chooser();
}
