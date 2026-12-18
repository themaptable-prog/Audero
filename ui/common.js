import { icon } from './icons.js';
import { esc, clamp } from '../core/helpers.js';
export const $ = (s) => document.querySelector(s);
export function button(action, image, label, cls = 'ghost ico', content = '', size = 18) {
  return (
    '<button data-act="' +
    action +
    '" class="' +
    cls +
    '" title="' +
    esc(label) +
    '" aria-label="' +
    esc(label) +
    '">' +
    (image ? icon(image, size) : '') +
    content +
    '</button>'
  );
}
let active = null,
  timer;
export function toast(message) {
  let host = $('#feedback') || document.createElement('div');
  host.id = 'feedback';
  (document.querySelector('dialog:last-of-type') || document.body).append(host);
  host.textContent = message;
  clearTimeout(timer);
  timer = setTimeout(() => (host.textContent = ''), 3200);
}
function modal(title, { width = 840, onClose } = {}) {
  const root = document.createElement('dialog');
  root.style.width = width + 'px';
  root.setAttribute('aria-label', title);
  root.innerHTML =
    '<div class="dialog-head row"><h2>' +
    esc(title) +
    '</h2><div class="spacer"></div><button class="ghost ico" aria-label="Close">' +
    icon('x', 21) +
    '</button></div><div class="dialog-body"></div>';
  const el = root.lastElementChild;
  const close = () => {
    if (!root.isConnected) return;
    if (root.querySelector('#feedback')) document.body.append($('#feedback'));
    if (root.open) root.close();
    root.remove();
    if (active?.el === el) active = null;
    onClose?.();
  };
  root.querySelector('button').onclick = close;
  root.addEventListener('cancel', (e) => {
    e.preventDefault();
    close();
  });
  root.addEventListener('close', close);
  document.body.append(root);
  root.showModal();
  return { el, close };
}
export function dialog(title, options) {
  closeMenu();
  active?.close();
  active = modal(title, options);
  return active;
}
function ask(message, value, final = false) {
  return new Promise((resolve) => {
    const text = value !== null;
    const { el, close } = modal(text ? 'Edit name' : final ? 'Confirm deletion' : 'Please confirm', {
      width: 412,
      onClose: () => resolve(text ? null : false),
    });
    el.innerHTML =
      '<form><label>' +
      esc(message) +
      (text ? '<input class="wide" maxlength="90" required value="' + esc(value) + '">' : '') +
      '</label><div class="dialog-actions"><button type="button" class="ghost">Cancel</button><button class="' +
      (final ? 'danger' : 'primary') +
      '">' +
      (text ? 'Save' : final ? 'Delete' : 'Continue') +
      '</button></div></form>';
    el.querySelector('button').onclick = close;
    el.querySelector('form').onsubmit = (e) => {
      e.preventDefault();
      const name = text ? el.querySelector('input').value.trim() : true;
      if (!name) return;
      resolve(name);
      close();
    };
    if (text) el.querySelector('input').select();
    else el.querySelector('button').focus();
  });
}
export const prompt = (message, value = '') => ask(message, value);
export async function confirm(message, double = false) {
  if (!(await ask(message, null))) return false;
  return !double || ask('Delete this item now?', null, true);
}
export function closeMenu() {
  $('.au-menu')?.remove();
}
export function menu(anchor, items, ev) {
  closeMenu();
  const el = document.createElement('div');
  el.className = 'au-menu';
  for (const item of items) {
    if (!item) {
      el.append(document.createElement('hr'));
      continue;
    }
    const [image, text, fn, hint = '', disabled = false] = item;
    const b = document.createElement('button');
    b.innerHTML = icon(image, 17) + esc(text) + (hint ? '<kbd>' + esc(hint) + '</kbd>' : '');
    b.disabled = disabled;
    if (image === 'trash') b.className = 'danger';
    b.onclick = () => {
      closeMenu();
      fn();
    };
    el.append(b);
  }
  document.body.append(el);
  const rect = anchor.getBoundingClientRect(),
    x = ev?.clientX ?? rect.left,
    y = ev?.clientY ?? rect.bottom + 5;
  el.style.left = clamp(x, 8, innerWidth - el.offsetWidth - 8) + 'px';
  el.style.top =
    clamp(
      y + el.offsetHeight > innerHeight && !ev ? rect.top - el.offsetHeight - 5 : y,
      8,
      innerHeight - el.offsetHeight - 8
    ) + 'px';
  el.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
}
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('.au-menu')) closeMenu();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeMenu();
});
