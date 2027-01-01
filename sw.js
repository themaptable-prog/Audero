/* Private to this Pages project. Cache only the listed, public app files. */
'use strict';
const ROOT = self.registration.scope;
const PREFIX = 'petejects/' + ROOT + '|';
const CACHE = PREFIX + 'b3bc17ebdfa4637d';
const ASSETS = new Set([
  "app.js",
  "assets/Inter-LICENSE.txt",
  "assets/inter.woff2",
  "assets/logo.svg",
  "assets/orchestra/LICENSE.txt",
  "assets/orchestra/SOURCES.txt",
  "assets/orchestra/cello.wav",
  "assets/orchestra/flute.wav",
  "assets/orchestra/glockenspiel.wav",
  "assets/orchestra/harp.wav",
  "assets/orchestra/marimba.wav",
  "assets/orchestra/piano.wav",
  "assets/orchestra/pizzicato.wav",
  "assets/orchestra/trumpet.wav",
  "assets/orchestra/violin.wav",
  "audio/effects.js",
  "audio/engine.js",
  "audio/midi.js",
  "audio/mp3.js",
  "audio/presets.js",
  "audio/score.js",
  "audio/stretch.js",
  "audio/synth.js",
  "audio/wav.js",
  "config.js",
  "core/helpers.js",
  "core/history.js",
  "core/lanes.js",
  "core/model.js",
  "core/repeats.js",
  "features/effect-curve.js",
  "features/effects.css",
  "features/effects.js",
  "features/files.css",
  "features/files.js",
  "features/media-capture.js",
  "features/media-waveform.js",
  "features/media-worklet.js",
  "features/media.css",
  "features/media.js",
  "features/orchestra.js",
  "features/pattern-audio.js",
  "features/pattern-model.js",
  "features/pattern.css",
  "features/pattern.js",
  "features/project-file.js",
  "features/recovery.js",
  "features/repeats.css",
  "features/repeats.js",
  "features/sound.css",
  "features/sound.js",
  "index.html",
  "manifest.webmanifest",
  "pwa/icon-192.png",
  "pwa/icon-512.png",
  "ui/base.css",
  "ui/commands.js",
  "ui/common.js",
  "ui/icons.js",
  "ui/inspector.css",
  "ui/inspector.js",
  "ui/library.js",
  "ui/timeline.css",
  "ui/timeline.js",
  "ui/transport.js",
  "ui/waveforms.js",
  "ui/workspace.css",
  "vendor/mp3/LAME.txt",
  "vendor/mp3/LGPL-2.0.txt",
  "vendor/mp3/MPL-2.0.txt",
  "vendor/mp3/NOTICE.txt",
  "vendor/mp3/encoder.worker.js"
].map(name => new URL(name, ROOT).href));
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(store =>
    store.addAll([...ASSETS].map(url => new Request(url, {cache: 'reload', credentials: 'omit'})))));
});
self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const key of await caches.keys()) {
    if (key !== CACHE && (key.startsWith(PREFIX))) await caches.delete(key);
  }
  await self.clients.claim();
})()));
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || !req.url.startsWith(ROOT) || req.headers.has('range') || req.headers.has('authorization')) return;
  const key = new URL(req.url);
  key.search = key.hash = '';
  if (key.href === ROOT) key.pathname += 'index.html';
  if (!ASSETS.has(key.href)) return;
  // Canonical URLs only. No query strings, shared links, blobs, or API requests in storage.
  const result = (async () => {
    const store = await caches.open(CACHE);
    const hit = await store.match(key.href);
    if (hit && self.navigator.onLine === false) return hit;
    try {
      const fresh = await fetch(key.href, {cache:'default', credentials:'omit', redirect:'error'});
      if (fresh.status === 200) {
        try { await store.put(key.href, fresh.clone()); } catch (_) { /* storage may be full */ }
      } else if (hit && fresh.status >= 500) return hit;
      return fresh;
    } catch (err) {
      if (hit) return hit;
      throw err;
    }
  })();
  event.respondWith(result);
});
