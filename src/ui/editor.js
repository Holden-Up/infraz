// Lightweight code editor: textarea over a syntax-highlighted <pre>.
import { iconSvg } from './icons.js';
import { dirOf } from '../hcl/model.js';

const LH = 20; // line height px (keep in sync with CSS --code-lh)
const PAD = 12;

const escHtml = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

const TOKEN_RE = new RegExp([
  /(?<comment>#[^\n]*|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))/.source,
  /(?<heredoc><<-?(?<hd>[A-Za-z_]\w*)[^\n]*\n[\s\S]*?^[ \t]*\k<hd>[ \t]*$)/.source,
  /(?<string>"(?:[^"\\\n]|\\.|\$\{[^}\n]*\})*"?)/.source,
  /(?<block>^[ \t]*(?:resource|data|module|variable|output|locals|provider|terraform|moved|import|check|removed)\b)/.source,
  /(?<nested>^[ \t]*[A-Za-z_][\w-]*(?=[ \t]*\{))/.source,
  /(?<key>\b[A-Za-z_][\w-]*(?=[ \t]*=(?!=)))/.source,
  /(?<ref>\b(?:var|local|module|data|each|count|path|self)\.[\w.-]+|\b[a-z][a-z0-9]*_[a-z0-9_]+\.[A-Za-z_][\w-]*(?:\.[\w-]+)*)/.source,
  /(?<lit>\b(?:true|false|null)\b)/.source,
  /(?<num>\b\d+(?:\.\d+)?\b)/.source,
  /(?<fn>\b[a-z][\w]*(?=\())/.source,
  /(?<kw>\b(?:for|in|if|endfor|endif)\b)/.source,
].join('|'), 'gm');

export function highlight(text) {
  let out = '', last = 0;
  for (const m of text.matchAll(TOKEN_RE)) {
    if (!m[0]) continue;
    out += escHtml(text.slice(last, m.index));
    const g = m.groups;
    const kind = g.comment ? 'cm' : g.heredoc ? 'hd' : g.string ? 'st' : g.block ? 'bk' : g.nested ? 'nb' : g.key ? 'ky' : g.ref ? 'rf' : g.lit ? 'lt' : g.num ? 'nm' : g.fn ? 'fn' : 'kw';
    let html = escHtml(m[0]);
    if (kind === 'st' || kind === 'hd') html = html.replace(/\$\{[^}]*\}/g, (x) => `<span class="ip">${x}</span>`);
    out += `<span class="t-${kind}">${html}</span>`;
    last = m.index + m[0].length;
  }
  return out + escHtml(text.slice(last)) + '\n';
}

export class Editor {
  constructor(host, store, hooks) {
    this.host = host;
    this.store = store;
    this.hooks = hooks;
    this.open = [];
    this.active = null;
    this.band = null; // {path, line, endLine}
    this.host.innerHTML = `
      <div class="pane-head code-head">
        <div class="tabs" role="tablist"></div>
        <div class="pane-actions"></div>
      </div>
      <div class="code-scroll">
        <div class="code-inner">
          <div class="gutter"></div>
          <div class="code-area">
            <div class="band" hidden></div>
            <pre class="hl" aria-hidden="true"></pre>
            <textarea spellcheck="false" autocapitalize="off" autocomplete="off" wrap="off" aria-label="Terraform code"></textarea>
          </div>
        </div>
        <div class="code-empty">${iconSvg('code', 28)}<p>Open a file from the explorer, or select a resource in the diagram.</p></div>
      </div>`;
    this.tabsEl = host.querySelector('.tabs');
    this.actions = host.querySelector('.pane-actions');
    this.scroll = host.querySelector('.code-scroll');
    this.gutter = host.querySelector('.gutter');
    this.pre = host.querySelector('.hl');
    this.ta = host.querySelector('textarea');
    this.bandEl = host.querySelector('.band');
    this.empty = host.querySelector('.code-empty');
    this.bind();
    this.renderTabs();
    this.show();
  }

  bind() {
    let raf = 0;
    this.ta.addEventListener('input', () => {
      if (!this.active) return;
      this.store.setCode(this.active, this.ta.value);
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => this.paint());
    });
    this.ta.addEventListener('keydown', (e) => this.onKey(e));
    const caret = () => this.caretMoved();
    this.ta.addEventListener('click', caret);
    this.ta.addEventListener('keyup', (e) => { if (e.key.startsWith('Arrow') || e.key === 'PageUp' || e.key === 'PageDown') caret(); });
  }

  onKey(e) {
    const ta = this.ta;
    if (e.key === 'Tab') {
      e.preventDefault();
      if (e.shiftKey) return this.outdent();
      insertText(ta, '  ');
    } else if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      const pos = ta.selectionStart;
      const ls = ta.value.lastIndexOf('\n', pos - 1) + 1;
      const indent = /^[ \t]*/.exec(ta.value.slice(ls))[0];
      const prev = ta.value.slice(ls, pos).trimEnd().slice(-1);
      const next = ta.value[ta.selectionEnd];
      const extra = '{[('.includes(prev) && prev ? '  ' : '';
      if (extra && '}])'.includes(next) && next) {
        insertText(ta, `\n${indent}${extra}\n${indent}`);
        ta.selectionStart = ta.selectionEnd = pos + 1 + indent.length + extra.length;
      } else insertText(ta, `\n${indent}${extra}`);
    }
  }

  outdent() {
    const ta = this.ta;
    const ls = ta.value.lastIndexOf('\n', ta.selectionStart - 1) + 1;
    const n = /^ {1,2}/.exec(ta.value.slice(ls))?.[0].length || 0;
    if (!n) return;
    const s = ta.selectionStart;
    ta.setSelectionRange(ls, ls + n);
    insertText(ta, '');
    ta.setSelectionRange(Math.max(ls, s - n), Math.max(ls, s - n));
  }

  caretMoved() {
    if (!this.active) return;
    const line = this.ta.value.slice(0, this.ta.selectionStart).split('\n').length;
    const node = [...this.store.model.nodes.values()].find((n) => n.file === this.active && n.line <= line && n.endLine >= line);
    if (node && !(this.store.selection.size === 1 && this.store.selection.has(node.id))) {
      this.store.select(node.id, { source: 'editor' });
    }
  }

  // ---------------------------------------------------------------- files & tabs
  files() { return this.store.code; }

  openFile(path, { focus = false } = {}) {
    if (!(path in this.files())) return;
    if (!this.open.includes(path)) this.open.push(path);
    if (this.active !== path) { this.active = path; this.show(); }
    this.renderTabs();
    if (focus) this.ta.focus();
  }

  closeFile(path) {
    const i = this.open.indexOf(path);
    if (i < 0) return;
    this.open.splice(i, 1);
    if (this.active === path) { this.active = this.open[i] || this.open[i - 1] || null; this.show(); }
    this.renderTabs();
  }

  reset() {
    this.open = [];
    this.active = null;
    this.band = null;
    const paths = Object.keys(this.files()).filter((p) => p.endsWith('.tf'));
    const first = paths.find((p) => p === 'main.tf') || paths.sort((a, b) => dirOf(a).length - dirOf(b).length || a.localeCompare(b))[0];
    if (first) this.openFile(first); else { this.show(); this.renderTabs(); }
  }

  renderTabs() {
    const dirty = new Set(this.store.dirtyFiles);
    this.tabsEl.innerHTML = this.open.map((p) => {
      const name = p.split('/').pop();
      const dir = dirOf(p);
      return `<div class="tab${p === this.active ? ' active' : ''}" data-path="${escAttr(p)}" title="${escAttr(p)}" role="tab">
        ${iconSvg('file', 13)}<span>${escHtml(name)}</span>${dir ? `<em>${escHtml(dir)}</em>` : ''}
        ${dirty.has(p) ? '<i class="dirty"></i>' : ''}
        <button class="tab-x" data-close="${escAttr(p)}" aria-label="Close">${iconSvg('x', 12)}</button></div>`;
    }).join('');
    this.tabsEl.querySelectorAll('.tab').forEach((t) => t.addEventListener('mousedown', (e) => {
      if (e.target.closest('.tab-x')) return;
      if (e.button === 1) { e.preventDefault(); this.closeFile(t.dataset.path); return; }
      this.openFile(t.dataset.path);
    }));
    this.tabsEl.querySelectorAll('.tab-x').forEach((b) => b.addEventListener('click', () => this.closeFile(b.dataset.close)));
  }

  show() {
    const has = !!this.active && this.active in this.files();
    this.empty.hidden = has;
    this.host.querySelector('.code-inner').hidden = !has;
    if (!has) return;
    this.ta.value = this.files()[this.active];
    this.paint();
    this.scroll.scrollTop = 0;
  }

  /** External change to code (diagram edit, undo, load). */
  refresh() {
    for (const p of [...this.open]) if (!(p in this.files())) this.closeFile(p);
    if (!this.active) { this.renderTabs(); return; }
    const text = this.files()[this.active];
    if (this.ta.value !== text) {
      const { selectionStart: s, selectionEnd: e } = this.ta;
      const top = this.scroll.scrollTop;
      this.ta.value = text;
      this.ta.setSelectionRange(Math.min(s, text.length), Math.min(e, text.length));
      this.paint();
      this.scroll.scrollTop = top;
    }
    this.renderTabs();
    this.paintBand();
  }

  paint() {
    const text = this.ta.value;
    const lines = text.split('\n');
    this.pre.innerHTML = highlight(text);
    const errs = new Set(this.store.model.errors.filter((e) => e.file === this.active).map((e) => e.line));
    let g = '';
    for (let i = 1; i <= lines.length; i++) g += `<div${errs.has(i) ? ' class="err" title="Parse error"' : ''}>${i}</div>`;
    this.gutter.innerHTML = g;
    const maxLen = lines.reduce((m, l) => Math.max(m, l.length), 0);
    const h = lines.length * LH + PAD * 2;
    this.ta.style.height = this.pre.style.height = `${h}px`;
    this.ta.style.width = this.pre.style.width = `calc(${maxLen + 4}ch + ${PAD * 2}px)`;
    this.paintBand();
  }

  // ---------------------------------------------------------------- reveal
  reveal(node, { scroll = true, open = true } = {}) {
    if (!node) { this.band = null; this.paintBand(); return; }
    if (!open && node.file !== this.active) { this.band = null; this.paintBand(); return; }
    this.openFile(node.file);
    this.band = { path: node.file, line: node.line, endLine: node.endLine };
    this.paintBand();
    if (scroll) {
      const top = (node.line - 1) * LH;
      const bottom = node.endLine * LH + PAD * 2;
      const st = this.scroll.scrollTop, vh = this.scroll.clientHeight;
      if (top < st || bottom > st + vh) this.scroll.scrollTo({ top: Math.max(0, top - 2 * LH), behavior: 'smooth' });
    }
  }

  revealLine(path, line) {
    this.openFile(path);
    this.scroll.scrollTo({ top: Math.max(0, (line - 4) * LH) });
    const lines = this.ta.value.split('\n');
    const pos = lines.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
    this.ta.focus({ preventScroll: true });
    this.ta.setSelectionRange(pos, pos);
  }

  paintBand() {
    const b = this.band;
    if (!b || b.path !== this.active) { this.bandEl.hidden = true; return; }
    // Line numbers may have shifted: re-resolve from the model by selection.
    this.bandEl.hidden = false;
    this.bandEl.style.top = `${(b.line - 1) * LH + PAD}px`;
    this.bandEl.style.height = `${(b.endLine - b.line + 1) * LH}px`;
  }
}

function insertText(ta, text) {
  ta.focus();
  // execCommand keeps the browser's native undo stack intact.
  if (!document.execCommand?.('insertText', false, text)) {
    ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end');
    ta.dispatchEvent(new Event('input'));
  }
}

const escAttr = (s) => s.replace(/[&"<]/g, (c) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;' }[c]));
