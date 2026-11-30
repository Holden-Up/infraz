// Small UI building blocks: toasts, context menus, prompt dialog.
import { iconSvg } from './icons.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function h(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

// ---------------------------------------------------------------- toasts
let toastHost;
export function toast(message, kind = 'info') {
  toastHost ||= document.body.appendChild(h('<div class="toasts" role="status" aria-live="polite"></div>'));
  const icon = { info: 'info', success: 'check', error: 'warn' }[kind] || 'info';
  const t = h(`<div class="toast ${kind}">${iconSvg(icon, 15)}<span>${esc(message)}</span></div>`);
  toastHost.append(t);
  while (toastHost.children.length > 4) toastHost.firstChild.remove();
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 250); }, kind === 'error' ? 6000 : 3200);
}

// ---------------------------------------------------------------- menus
let openMenu = null;
export function closeMenu() { openMenu?.remove(); openMenu = null; }

/**
 * items: [{label, icon, kbd, action, danger, disabled, submenu:[...]}, '-' ]
 */
export function showMenu(x, y, items) {
  closeMenu();
  const m = buildMenu(items);
  document.body.append(m);
  const r = m.getBoundingClientRect();
  m.style.left = `${Math.min(x, innerWidth - r.width - 8)}px`;
  m.style.top = `${Math.min(y, innerHeight - r.height - 8)}px`;
  openMenu = m;
  return m;
}

function buildMenu(items) {
  const m = h('<div class="menu" role="menu"></div>');
  for (const it of items) {
    if (it === '-') { m.append(h('<div class="menu-sep"></div>')); continue; }
    if (it.header) { m.append(h(`<div class="menu-header">${esc(it.header)}</div>`)); continue; }
    const b = h(`<button class="menu-item${it.danger ? ' danger' : ''}" role="menuitem" ${it.disabled ? 'disabled' : ''}>
      <span class="mi-icon">${it.swatch ? `<i class="swatch" style="background:${esc(it.swatch)}"></i>` : it.icon ? iconSvg(it.icon, 15) : ''}</span>
      <span class="mi-label">${esc(it.label)}</span>
      ${it.kbd ? `<kbd>${esc(it.kbd)}</kbd>` : ''}${it.submenu ? iconSvg('chevron', 13) : ''}${it.checked ? iconSvg('check', 14) : ''}
    </button>`);
    if (it.submenu) {
      let sub = null;
      b.addEventListener('mouseenter', () => {
        m.querySelectorAll(':scope > .menu').forEach((x) => x.remove());
        sub = buildMenu(it.submenu);
        sub.classList.add('submenu');
        m.append(sub);
        const r = b.getBoundingClientRect();
        const mr = m.getBoundingClientRect();
        const sr = sub.getBoundingClientRect();
        const left = r.right + sr.width > innerWidth ? -sr.width + 4 : mr.width - 4;
        sub.style.left = `${left}px`;
        sub.style.top = `${Math.min(r.top - mr.top - 4, innerHeight - mr.top - sr.height - 8)}px`;
      });
    } else {
      b.addEventListener('mouseenter', () => m.querySelectorAll(':scope > .menu').forEach((x) => x.remove()));
      b.addEventListener('click', (e) => { e.stopPropagation(); closeMenu(); it.action?.(); });
    }
    m.append(b);
  }
  return m;
}

if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', (e) => { if (openMenu && !e.target.closest('.menu')) closeMenu(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
  window.addEventListener('blur', closeMenu);
}

export function menuFromButton(btn, items) {
  const r = btn.getBoundingClientRect();
  return showMenu(r.left, r.bottom + 6, items);
}

// ---------------------------------------------------------------- prompt
export function prompt({ title, label, value = '', placeholder = '', okLabel = 'OK', validate }) {
  return new Promise((resolve) => {
    const d = h(`<dialog class="dialog">
      <form method="dialog">
        <h3>${esc(title)}</h3>
        ${label ? `<label for="dialog-input">${esc(label)}</label>` : ''}
        <input id="dialog-input" name="v" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off" spellcheck="false">
        <p class="dialog-error" hidden></p>
        <div class="dialog-actions">
          <button type="button" class="btn ghost" value="cancel">Cancel</button>
          <button type="submit" class="btn primary" value="ok">${esc(okLabel)}</button>
        </div>
      </form></dialog>`);
    document.body.append(d);
    const input = d.querySelector('input');
    const err = d.querySelector('.dialog-error');
    const done = (v) => { d.close(); d.remove(); resolve(v); };
    d.querySelector('[value=cancel]').addEventListener('click', () => done(null));
    d.addEventListener('cancel', (e) => { e.preventDefault(); done(null); });
    d.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      const v = input.value.trim();
      const msg = validate?.(v);
      if (msg) { err.textContent = msg; err.hidden = false; return; }
      done(v);
    });
    d.showModal();
    input.select();
  });
}

export function confirmDialog({ title, message, okLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    const d = h(`<dialog class="dialog">
      <form method="dialog"><h3>${esc(title)}</h3><p>${esc(message)}</p>
        <div class="dialog-actions">
          <button type="button" class="btn ghost" value="cancel">Cancel</button>
          <button type="submit" class="btn ${danger ? 'danger' : 'primary'}">${esc(okLabel)}</button>
        </div></form></dialog>`);
    document.body.append(d);
    const done = (v) => { d.close(); d.remove(); resolve(v); };
    d.querySelector('[value=cancel]').addEventListener('click', () => done(false));
    d.addEventListener('cancel', (e) => { e.preventDefault(); done(false); });
    d.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); done(true); });
    d.showModal();
  });
}
