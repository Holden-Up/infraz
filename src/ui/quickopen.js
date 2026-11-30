// Ctrl+P: jump to a file or a resource. Type '@' to search resources only.
import { iconSvg } from './icons.js';
import { esc } from './widgets.js';

/** Fuzzy score: higher is better, 0 means no match. Exported for tests. */
export function fuzzy(label, q) {
  if (!q) return 1;
  const l = label.toLowerCase(), s = q.toLowerCase();
  const i = l.indexOf(s);
  if (i >= 0) return 1000 - i - (l.length - s.length) * 0.1 + (i === 0 || '/._'.includes(l[i - 1]) ? 200 : 0);
  let j = 0, score = 0, prev = -2;
  for (let k = 0; k < l.length && j < s.length; k++) {
    if (l[k] === s[j]) { score += prev === k - 1 ? 8 : 2; prev = k; j++; }
  }
  return j === s.length ? score : 0;
}

/**
 * items: [{label, detail, icon, group, run}]
 */
export function quickOpen({ items, placeholder = 'Go to file or resource…', initial = '' }) {
  document.querySelector('.qo')?.remove();
  const el = document.createElement('div');
  el.className = 'qo';
  el.innerHTML = `<div class="qo-box" role="dialog" aria-label="Quick open">
    <label class="qo-input">${iconSvg('search', 15)}<input name="quick-open" placeholder="${esc(placeholder)}" spellcheck="false" autocomplete="off" value="${esc(initial)}"></label>
    <div class="qo-list" role="listbox"></div>
    <div class="qo-foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>Enter</kbd> open</span><span><kbd>@</kbd> resources only</span><span><kbd>Esc</kbd> close</span></div>
  </div>`;
  document.body.append(el);
  const input = el.querySelector('input');
  const list = el.querySelector('.qo-list');
  let shown = [], idx = 0;
  const close = () => el.remove();
  const paint = () => {
    let q = input.value.trim();
    let pool = items;
    if (q.startsWith('@')) { q = q.slice(1).trim(); pool = items.filter((i) => i.group === 'Resources'); }
    shown = pool.map((it) => ({ it, s: Math.max(fuzzy(it.label, q), fuzzy(it.detail || '', q) * 0.5) }))
      .filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 80).map((x) => x.it);
    if (!q) shown = pool.slice(0, 80);
    idx = Math.min(idx, Math.max(0, shown.length - 1));
    let group = null;
    list.innerHTML = shown.map((it, i) => {
      const head = it.group !== group ? `<div class="qo-group">${esc((group = it.group))}</div>` : '';
      return `${head}<button class="qo-item${i === idx ? ' active' : ''}" data-i="${i}" role="option">
        ${iconSvg(it.icon || 'file', 15)}<b>${esc(it.label)}</b><small>${esc(it.detail || '')}</small></button>`;
    }).join('') || '<p class="qo-empty">No matches</p>';
    list.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  };
  const pick = (i) => { const it = shown[i]; close(); it?.run(); };
  input.addEventListener('input', () => { idx = 0; paint(); });
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'ArrowDown') { e.preventDefault(); idx = Math.min(shown.length - 1, idx + 1); paint(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); idx = Math.max(0, idx - 1); paint(); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(idx); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
  });
  list.addEventListener('mousedown', (e) => { const b = e.target.closest('.qo-item'); if (b) { e.preventDefault(); pick(+b.dataset.i); } });
  el.addEventListener('mousedown', (e) => { if (e.target === el) close(); });
  input.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== input) close(); }, 120));
  paint();
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
  return { close };
}
