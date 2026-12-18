import { editors, startup, addons } from './config.js';
import { createEngine } from './audio/engine.js';
import { history } from './core/history.js';
import { sampleProject, clip, reconcile } from './core/model.js';
import { uid, snap } from './core/helpers.js';
import { place } from './core/lanes.js';
import { $, dialog, toast, prompt, confirm } from './ui/common.js';
import { transport } from './ui/transport.js';
import { inspector } from './ui/inspector.js';
import { library } from './ui/library.js';
import { timeline } from './ui/timeline.js';
import { commands } from './ui/commands.js';

const u = {
  position: 0,
  selection: null,
  ids: [],
  trackId: null,
  scope: 'block',
  simple: startup.simple,
  span: 0,
  count: false,
  loop: false,
  metro: false,
  follow: true,
  running: false,
  rate: 1,
  clipboard: null,
};
try {
  u.simple = (localStorage.getItem('audero-mode') || (startup.simple ? 'simple' : 'studio')) === 'simple';
} catch {}
let audio, storage;
const state = history(sampleProject(startup.template), (message) => {
  if (message) toast(message);
  if (u.running) app.engine.refresh({ to: u.selection?.end });
  app.render();
  storage?.autosave(app);
});
const loaded = new Map();
async function load(name) {
  const create = editors[name] ?? addons[name]?.load;
  if (!create) throw Error('This editor is not enabled.');
  if (!loaded.has(name)) {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = './features/' + name + '.css';
    document.head.append(css);
    loaded.set(
      name,
      create().catch((e) => {
        loaded.delete(name);
        throw e;
      })
    );
  }
  return loaded.get(name);
}
const app = {
  ui: u,
  history: state,
  dialog,
  prompt,
  toast,
  confirm,
  buffers: new Map(),
  get project() {
    return state.project;
  },
  get simple() {
    return u.simple;
  },
  get selection() {
    return u.selection;
  },
  get position() {
    return u.position;
  },
  get track() {
    return this.project.tracks.find((t) => t.id === u.trackId) || this.project.tracks[0];
  },
  get block() {
    return this.track?.blocks.find((b) => b.id === u.ids[0]) ?? null;
  },
  selected() {
    return this.project.tracks.flatMap((t) =>
      t.blocks.filter((b) => u.ids.includes(b.id)).map((b) => [t, b])
    );
  },
  context() {
    if (!audio || audio.state === 'closed')
      audio = new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume().catch(() => toast('Tap Play to enable sound'));
    return audio;
  },
  async open(name, ...args) {
    try {
      this.stop();
      $('#studio').classList.remove('library-open');
      const feature = await load(name);
      return await feature.open(this, ...args);
    } catch (e) {
      console.error(e);
      toast(e.message || 'Could not open this editor.');
    }
  },
  commit: state.commit,
  undo: state.undo,
  redo: state.redo,
  flush() {
    return storage?.flush(app) ?? false;
  },
  stop() {
    app.transport?.stop();
  },
  insert(data, trackId, beat, init) {
    const t = this.project.tracks.find((t) => t.id === trackId) || this.track;
    if (t.locked) {
      toast('Unlock this layer to add a block');
      return;
    }
    const b = clip({ ...data, id: uid(), start: snap(beat ?? u.position, this.project.snap) });
    this.commit('Add block', (p) => {
      init?.(p);
      t.blocks.push(b);
      place(t, b);
      u.trackId = t.id;
      u.ids = [b.id];
      u.scope = 'block';
    });
    this.timeline.reveal(b.start);
    return b;
  },
  select(t, b, multi = false) {
    u.trackId = t.id;
    const ids = b
      ? b.group
        ? this.project.tracks.flatMap((x) => x.blocks.filter((y) => y.group === b.group).map((y) => y.id))
        : [b.id]
      : [];
    if (b && multi && u.ids.includes(b.id)) u.ids = u.ids.filter((id) => !ids.includes(id));
    else u.ids = [...new Set([...(b ? [b.id] : []), ...ids, ...(multi ? u.ids : [])])];
    if (u.ids.length && !this.block)
      u.trackId = this.selected().find(([, v]) => v.id === u.ids[0])?.[0].id || t.id;
    u.scope = this.block ? 'block' : 'track';
    document
      .querySelectorAll('.layer')
      .forEach((el) => el.classList.toggle('active', el.dataset.track === u.trackId));
    document
      .querySelectorAll('.clip')
      .forEach((el) => el.classList.toggle('picked', u.ids.includes(el.dataset.block)));
    this.inspector.render();
    this.transport.tools();
  },
  range(s) {
    if (u.running) this.stop();
    u.span = 0;
    u.selection = s;
    if (s) u.position = s.start;
    this.timeline.mark();
    this.timeline.cursor();
    this.transport.time();
    this.transport.tools();
  },
  fileDrop(file) {
    if (file.name.toLowerCase().endsWith('.audero')) this.open('files', 'open', file);
    else this.open('media', 'import', file);
  },
  replace(p, buffers, save = true) {
    this.stop();
    state.replace(reconcile(p));
    this.buffers = buffers;
    const t = p.tracks[0];
    u.trackId = t.id;
    u.ids = t.blocks.length ? [t.blocks[0].id] : [];
    u.scope = u.ids.length ? 'block' : 'track';
    u.position = 0;
    u.span = 0;
    u.selection = null;
    u.clipboard = null;
    this.timeline.reset();
    this.library.reset();
    this.render();
    if (save) storage?.autosave(app);
  },
  render() {
    document.title = this.project.name + ' · Audero';
    $('#studio').classList.toggle('simple-mode', u.simple);
    const active = this.selected();
    u.ids = u.ids.filter((id) => active.some(([, v]) => v.id === id));
    u.trackId = active.find(([, v]) => v.id === u.ids[0])?.[0].id || this.track.id;
    this.transport.header();
    this.transport.tools();
    this.library.render();
    this.timeline.render();
    this.inspector.render();
  },
};
app.engine = createEngine(app);
app.transport = transport(app);
app.inspector = inspector(app);
app.timeline = timeline(app);
app.library = library(app);
Object.assign(app, commands(app));
document.addEventListener('dragover', (e) => {
  if (e.dataTransfer.types.includes('Files')) e.preventDefault();
});
document.addEventListener('drop', (e) => {
  if (!e.dataTransfer.files.length || e.defaultPrevented) return;
  e.preventDefault();
  if (!document.querySelector('dialog')) app.fileDrop(e.dataTransfer.files[0]);
});
window.addEventListener('audero:autosave', ({ detail }) => {
  if (detail.id !== app.project.id) return;
  const btn = $('#save');
  if (btn) {
    btn.title =
      { saved: 'Saved locally', saving: 'Saving locally…', error: 'Local save failed' }[detail.status] +
      ' · Download project (Ctrl+S)';
    btn.classList.toggle('danger', detail.status === 'error');
  }
});
for (const name of ['sound', 'pattern', 'media', 'effects', 'repeats', 'files']) {
  if (!editors[name]) document.body.classList.add('without-' + name);
}
if (editors.files) {
  try {
    storage = await load('files');
  } catch (e) {
    console.warn(e);
    toast('Local history unavailable');
  }
}
const last = await storage?.restore(app);
app.replace(last?.project ?? app.project, last?.buffers ?? new Map(), false);
