// Local history: small project snapshots share immutable, uncompressed audio.
// A transaction writes both stores or neither, even when storage runs out.
import { uid } from '../core/helpers.js';
import { audioPlanes, descriptor, readSavedAudio, validateProject } from './project-file.js';

const identities = new WeakMap();
const newestFirst = (a, b) => b.saved - a.saved;
const sourceKey = (buffer) => {
  if (!identities.has(buffer)) identities.set(buffer, uid());
  return identities.get(buffer);
};
let connection,
  idle,
  latest,
  warned = false;

function database() {
  if (!connection)
    connection = new Promise((resolve, reject) => {
      const dbName = 'Audero v1 ' + location.pathname.replace(/index\.html$/, '');
      const request = indexedDB.open(dbName, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('projects', { keyPath: 'key' });
        request.result.createObjectStore('sources');
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => {
          request.result.close();
          connection = null;
        };
        resolve(request.result);
      };
      request.onerror = () => reject(request.error);
    }).catch((e) => {
      connection = null;
      throw e;
    });
  return connection;
}

async function transaction(mode, work) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['projects', 'sources'], mode);
    let result, exception;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(exception || tx.error || new Error('Local history could not be changed.'));
    const store = tx.objectStore('projects');
    const assets = tx.objectStore('sources');
    const request = store.getAll();
    request.onsuccess = () => {
      try {
        result = work(request.result.sort(newestFirst), store, assets);
      } catch (e) {
        exception = e;
        tx.abort();
      }
    };
  });
}

export const listSaves = () => transaction('readonly', (rows) => rows);
function prune(previous, next, projects, sources) {
  const keep = new Set(next.map((r) => r.key));
  const refs = new Set(next.flatMap((r) => r.refs.map((a) => a.key)));
  for (const row of previous) {
    if (!keep.has(row.key)) projects.delete(row.key);
    for (const ref of row.refs) if (!refs.has(ref.key)) sources.delete(ref.key);
  }
}

export function forget(key) {
  return transaction('readwrite', (rows, projects, sources) =>
    prune(
      rows,
      rows.filter((r) => r.key !== key),
      projects,
      sources
    )
  );
}

function write(project, buffers) {
  return transaction('readwrite', (rows, projects, sources) => {
    const saved = Date.now();
    const head = rows[0];
    const update = head && head.project.id === project.id && saved - head.created < 300000;
    const snapshot = {
      key: update ? head.key : uid(),
      created: update ? head.created : saved,
      saved,
      project,
      refs: [],
    };
    const known = new Set(rows.flatMap((row) => row.refs.map((a) => a.key)));
    for (const asset of project.assets) {
      const buffer = buffers.get(asset.id);
      const source = descriptor(asset, buffer);
      source.key = sourceKey(buffer);
      if (!known.has(source.key)) {
        sources.put(new Blob(audioPlanes(buffer)), source.key);
        known.add(source.key);
      }
      snapshot.refs.push(source);
    }
    projects.put(snapshot);
    const next = [snapshot, ...rows.filter((r) => r.key !== snapshot.key)].slice(0, 12);
    prune(rows, next, projects, sources);
  });
}

export async function readSave(key) {
  const data = await transaction('readonly', (rows, projects, sources) => {
    const row = key ? rows.find((r) => r.key === key) : rows[0];
    if (!row) return null;
    return { row, requests: row.refs.map((ref) => sources.get(ref.key)) };
  });
  if (!data) return null;
  const { row, requests } = data;
  const project = validateProject(row.project);
  const buffers = new Map();
  for (const [i, ref] of row.refs.entries()) {
    if (!requests[i].result) throw new Error('The local recording is no longer available.');
    const buffer = await readSavedAudio(requests[i].result, ref);
    identities.set(buffer, ref.key);
    buffers.set(ref.id, buffer);
  }
  return { project, buffers };
}

function notify(status, id) {
  window.dispatchEvent(new CustomEvent('audero:autosave', { detail: { status, id } }));
}

export async function restore(app) {
  try {
    return await readSave();
  } catch (e) {
    console.warn('Could not recover Audero project', e);
    app.toast('Could not reopen your last local project. Use Open or Recover.');
    return null;
  }
}
export async function flush(app) {
  clearTimeout(idle);
  const snapshot = latest?.app === app ? latest : { app, project: app.project, buffers: app.buffers };
  latest = null;
  const id = snapshot.project.id;
  try {
    await write(structuredClone(snapshot.project), new Map(snapshot.buffers));
    if (!latest) notify('saved', id);
    warned = false;
    return true;
  } catch (e) {
    console.warn('Audero autosave unavailable', e);
    notify('error', id);
    if (!warned) app.toast('Local save unavailable. Download a project file to keep your work.');
    warned = true;
    return false;
  }
}
export function autosave(app) {
  if (latest && latest.project.id !== app.project.id) void flush(latest.app);
  clearTimeout(idle);
  latest = { app, project: app.project, buffers: app.buffers };
  notify('saving', app.project.id);
  idle = setTimeout(() => flush(app), 380);
}
function onHide() {
  if (latest) void flush(latest.app);
}
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', onHide);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) onHide();
  });
}
