// Lightweight VS Code-style editor: explorer column, tabs, breadcrumbs,
// a textarea over a syntax-highlighted <pre>, completion and line commands.
import { iconSvg } from './icons.js';
import { dirOf } from '../hcl/model.js';
import { parseHCL } from '../hcl/parser.js';
import { complete, expand, resourceSnippet } from './completion.js';
import { showMenu } from './widgets.js';

const LH = 20; // line height px (keep in sync with CSS --code-lh)
const PAD = 12;
const PAIRS = { '{': '}', '[': ']', '(': ')', '"': '"' };
const CLOSERS = new Set(['}', ']', ')', '"']);
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
};

const escHtml = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const escAttr = (s) => s.replace(/[&"<]/g, (c) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;' }[c]));
const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);
const MOD = isMac ? '⌘' : 'Ctrl';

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

const KIND_ICON = { keyword: 'code', snippet: 'cube', type: 'box', ref: 'link', var: 'var', attr: 'data', fn: 'bolt' };

export class Editor {
  constructor(host, store, app) {
    this.host = host;
    this.store = store;
    this.app = app;
    this.open = [];
    this.active = null;
    this.band = null; // {path, line, endLine}
    this.viewState = new Map(); // path -> {top, s, e}
    this.explorerOpen = LS.get('infraz:explorer', true);
    this.cmp = null; // {from, to, items, idx}
    this.host.innerHTML = `
      <div class="pane-head code-head">
        <button class="icon-btn sm ex-toggle" title="Toggle explorer (${MOD}+B)" aria-label="Toggle explorer">${iconSvg('sidebar', 16)}</button>
        <div class="tabs" role="tablist"></div>
        <div class="pane-actions"></div>
      </div>
      <div class="code-body">
        <aside class="explorer"></aside>
        <div class="editor-col">
          <nav class="crumbs" aria-label="Breadcrumbs"></nav>
          <div class="code-scroll">
            <div class="code-inner">
              <div class="gutter"></div>
              <div class="code-area">
                <div class="band" hidden></div>
                <div class="caret-line" hidden></div>
                <pre class="hl" aria-hidden="true"></pre>
                <textarea name="terraform-code" spellcheck="false" autocapitalize="off" autocomplete="off" wrap="off" aria-label="Terraform code" aria-autocomplete="list"></textarea>
                <span class="measure" aria-hidden="true">0000000000</span>
                <div class="cmp" role="listbox" hidden></div>
              </div>
            </div>
            <div class="code-empty"></div>
          </div>
          <footer class="ed-status"></footer>
        </div>
      </div>`;
    const $ = (s) => host.querySelector(s);
    this.tabsEl = $('.tabs');
    this.actions = $('.pane-actions');
    this.body = $('.code-body');
    this.explorerHost = $('.explorer');
    this.crumbs = $('.crumbs');
    this.scroll = $('.code-scroll');
    this.gutter = $('.gutter');
    this.pre = $('.hl');
    this.ta = $('textarea');
    this.bandEl = $('.band');
    this.caretEl = $('.caret-line');
    this.cmpEl = $('.cmp');
    this.measureEl = $('.measure');
    this.empty = $('.code-empty');
    this.status = $('.ed-status');
    $('.ex-toggle').addEventListener('click', () => this.setExplorer(!this.explorerOpen));
    this.bind();
    new ResizeObserver(() => {
      const w = this.body.clientWidth;
      const narrow = w > 0 && w < 520;
      this.body.style.setProperty('--ex-w', w < 820 ? '196px' : '232px');
      if (narrow !== this.body.classList.contains('narrow')) {
        this.body.classList.toggle('narrow', narrow);
        if (narrow) this.setExplorer(false, { persist: false });
      }
    }).observe(this.body);
    this.setExplorer(this.explorerOpen, { persist: false });
    this.renderTabs();
    this.show();
  }

  setExplorer(open, { persist = true } = {}) {
    this.explorerOpen = open;
    this.body.classList.toggle('explorer-open', open);
    this.host.querySelector('.ex-toggle').classList.toggle('on', open);
    if (persist && !this.body.classList.contains('narrow')) LS.set('infraz:explorer', open);
  }

  bind() {
    let raf = 0;
    this.ta.addEventListener('input', (e) => {
      if (!this.active) return;
      this.store.setCode(this.active, this.ta.value);
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => { this.paint(); this.renderStatus(); });
      if (this.suppressCmp) return;
      const typed = e.inputType === 'insertText' && /^[\w."-]$/.test(e.data || '');
      if (typed || (this.cmp && e.inputType?.startsWith('delete'))) this.updateCompletion(false);
      else this.closeCompletion();
    });
    this.ta.addEventListener('keydown', (e) => this.onKey(e));
    const caret = () => { this.caretMoved(); this.renderStatus(); };
    this.ta.addEventListener('click', () => { this.closeCompletion(); caret(); });
    this.ta.addEventListener('keyup', (e) => { if (/^(Arrow|Page|Home|End)/.test(e.key) && !this.cmp) caret(); });
    this.ta.addEventListener('select', () => this.renderStatus());
    this.ta.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== this.ta) this.closeCompletion(); }, 150));
    this.cmpEl.addEventListener('mousedown', (e) => {
      const b = e.target.closest('.cmp-item');
      if (!b) return;
      e.preventDefault();
      this.acceptCompletion(+b.dataset.i);
    });
  }

  // ---------------------------------------------------------------- keys
  onKey(e) {
    const ta = this.ta;
    const mod = e.ctrlKey || e.metaKey;
    // Completion popup navigation first.
    if (this.cmp) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const n = this.cmp.items.length;
        this.cmp.idx = (this.cmp.idx + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
        return this.paintCompletion();
      }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); return this.acceptCompletion(this.cmp.idx); }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return this.closeCompletion(); }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') this.closeCompletion();
    }
    if (mod && e.code === 'Space') { e.preventDefault(); return this.updateCompletion(true); }
    if (mod && (e.key === '/' || e.code === 'Slash')) { e.preventDefault(); return this.toggleComment(); }
    if (mod && e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); return this.deleteLines(); }
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      return e.shiftKey ? this.copyLines(e.key === 'ArrowDown') : this.moveLines(e.key === 'ArrowDown');
    }
    if (mod && (e.key === ']' || e.key === '[')) { e.preventDefault(); return e.key === ']' ? this.indentLines() : this.outdent(); }
    if (mod || e.altKey) return;

    const s = ta.selectionStart, en = ta.selectionEnd, v = ta.value;
    if (e.key === 'Tab') {
      e.preventDefault();
      if (e.shiftKey) return this.outdent();
      if (v.slice(s, en).includes('\n')) return this.indentLines();
      return insertText(ta, '  ');
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const ls = v.lastIndexOf('\n', s - 1) + 1;
      const indent = /^[ \t]*/.exec(v.slice(ls))[0];
      const prev = v.slice(ls, s).trimEnd().slice(-1);
      const next = v[en];
      const extra = prev && '{[('.includes(prev) ? '  ' : '';
      if (extra && next && '}])'.includes(next)) {
        insertText(ta, `\n${indent}${extra}\n${indent}`);
        ta.selectionStart = ta.selectionEnd = s + 1 + indent.length + extra.length;
      } else insertText(ta, `\n${indent}${extra}`);
      return;
    }
    // Typing a closer that is already there just steps over it.
    if (CLOSERS.has(e.key) && s === en && v[s] === e.key && (e.key !== '"' || v[s - 1] !== '\\')) {
      e.preventDefault();
      ta.setSelectionRange(s + 1, s + 1);
      if (e.key === '"' && this.cmp) this.closeCompletion();
      return;
    }
    // Auto-close pairs (and wrap a selection).
    if (PAIRS[e.key]) {
      const close = PAIRS[e.key];
      if (s !== en && !v.slice(s, en).includes('\n')) {
        e.preventDefault();
        const inner = v.slice(s, en);
        insertText(ta, e.key + inner + close);
        ta.setSelectionRange(s + 1, s + 1 + inner.length);
        return;
      }
      const after = v[s] ?? '\n';
      const before = v[s - 1] ?? ' ';
      const okAfter = /[\s,)\]}]/.test(after);
      const okQuote = e.key !== '"' || (!/[\w"]/.test(before) && quotesBalanced(v, s));
      if (okAfter && okQuote) {
        e.preventDefault();
        insertText(ta, e.key + close);
        ta.setSelectionRange(s + 1, s + 1);
        if (e.key === '"') this.updateCompletion(false);
        return;
      }
    }
    // Backspace inside an empty pair removes both halves.
    if (e.key === 'Backspace' && s === en && s > 0 && PAIRS[v[s - 1]] === v[s]) {
      e.preventDefault();
      ta.setSelectionRange(s - 1, s + 1);
      insertText(ta, '');
    }
  }

  // ---------------------------------------------------------------- line commands
  lineRange() {
    const v = this.ta.value, s = this.ta.selectionStart, e = this.ta.selectionEnd;
    const ls = v.lastIndexOf('\n', s - 1) + 1;
    let le = v.indexOf('\n', e > s && v[e - 1] === '\n' ? e - 1 : e);
    if (le < 0) le = v.length;
    return { ls, le, s, e, v };
  }

  replace(a, b, text, selA, selB = selA) {
    this.suppressCmp = true;
    this.ta.setSelectionRange(a, b);
    insertText(this.ta, text);
    this.ta.setSelectionRange(selA, selB);
    this.suppressCmp = false;
  }

  toggleComment() {
    const { ls, le, s, e, v } = this.lineRange();
    const lines = v.slice(ls, le).split('\n');
    const live = lines.filter((l) => l.trim());
    if (!live.length) return;
    const all = live.every((l) => /^\s*(#|\/\/)/.test(l));
    const ind = Math.min(...live.map((l) => /^\s*/.exec(l)[0].length));
    const out = lines.map((l) => {
      if (!l.trim()) return l;
      return all ? l.replace(/^(\s*)(#|\/\/) ?/, '$1') : `${l.slice(0, ind)}# ${l.slice(ind)}`;
    }).join('\n');
    const d0 = out.split('\n')[0].length - lines[0].length;
    const delta = out.length - (le - ls);
    this.replace(ls, le, out, Math.max(ls, s + d0), Math.max(ls, e + delta));
  }

  moveLines(down) {
    const { ls, le, s, e, v } = this.lineRange();
    const block = v.slice(ls, le);
    if (down) {
      if (le >= v.length) return;
      let ne = v.indexOf('\n', le + 1);
      if (ne < 0) ne = v.length;
      const next = v.slice(le + 1, ne);
      const sh = next.length + 1;
      this.replace(ls, ne, `${next}\n${block}`, s + sh, e + sh);
    } else {
      if (ls === 0) return;
      const ps = v.lastIndexOf('\n', ls - 2) + 1;
      const prev = v.slice(ps, ls - 1);
      const sh = prev.length + 1;
      this.replace(ps, le, `${block}\n${prev}`, s - sh, e - sh);
    }
  }

  copyLines(down) {
    const { ls, le, s, e, v } = this.lineRange();
    const block = v.slice(ls, le);
    const sh = down ? block.length + 1 : 0;
    this.replace(le, le, `\n${block}`, s + sh, e + sh);
  }

  deleteLines() {
    const { ls, le, v } = this.lineRange();
    if (le < v.length) this.replace(ls, le + 1, '', ls);
    else this.replace(Math.max(0, ls - 1), le, '', Math.max(0, ls - 1));
  }

  indentLines() {
    const { ls, le, s, e, v } = this.lineRange();
    const lines = v.slice(ls, le).split('\n');
    const out = lines.map((l) => (l ? `  ${l}` : l)).join('\n');
    this.replace(ls, le, out, s + (lines[0] ? 2 : 0), e + (out.length - (le - ls)));
  }

  outdent() {
    const { ls, le, s, e, v } = this.lineRange();
    const lines = v.slice(ls, le).split('\n');
    const first = /^ {0,2}/.exec(lines[0])[0].length;
    const out = lines.map((l) => l.replace(/^ {1,2}/, '')).join('\n');
    if (out.length === le - ls) return;
    this.replace(ls, le, out, Math.max(ls, s - first), Math.max(ls, e - ((le - ls) - out.length)));
  }

  // ---------------------------------------------------------------- completion
  updateCompletion(force) {
    if (!this.active || !this.active.endsWith('.tf')) return this.closeCompletion();
    const r = complete(this.ta.value, this.ta.selectionStart, { model: this.store.model, code: this.store.code, path: this.active }, { force });
    if (!r) return this.closeCompletion();
    const keep = this.cmp && this.cmp.from === r.from ? this.cmp.items[this.cmp.idx]?.label : null;
    const idx = keep ? Math.max(0, r.items.findIndex((i) => i.label === keep)) : 0;
    this.cmp = { ...r, idx };
    this.paintCompletion();
  }

  paintCompletion() {
    const c = this.cmp;
    if (!c) return;
    const v = this.ta.value;
    const line = v.slice(0, c.from).split('\n').length;
    const col = c.from - (v.lastIndexOf('\n', c.from - 1) + 1);
    const cw = this.charWidth();
    const top = line * LH + PAD + 2;
    this.cmpEl.hidden = false;
    this.cmpEl.style.left = `${PAD + col * cw - 26}px`;
    this.cmpEl.style.top = `${top}px`;
    this.cmpEl.innerHTML = c.items.map((it, i) => `
      <div class="cmp-item${i === c.idx ? ' active' : ''}" data-i="${i}" role="option" aria-selected="${i === c.idx}">
        <span class="cmp-ico k-${it.kind}">${iconSvg(KIND_ICON[it.kind] || 'code', 13)}</span>
        <b>${escHtml(it.label)}</b><small>${escHtml(it.detail || '')}</small>
      </div>`).join('');
    scrollWithin(this.cmpEl, this.cmpEl.querySelector('.active'));
    // Keep the popup inside the visible editor width.
    const sc = this.scroll, gw = this.gutter.offsetWidth;
    const maxLeft = sc.scrollLeft + sc.clientWidth - gw - this.cmpEl.offsetWidth - 6;
    this.cmpEl.style.left = `${Math.max(sc.scrollLeft + 2, Math.min(PAD + col * cw - 26, maxLeft))}px`;
    // Flip above the line when the popup would leave the visible area.
    const vis = this.scroll.scrollTop + this.scroll.clientHeight;
    if (top + this.cmpEl.offsetHeight > vis && top - LH - this.cmpEl.offsetHeight - 4 > this.scroll.scrollTop) {
      this.cmpEl.style.top = `${top - LH - this.cmpEl.offsetHeight - 4}px`;
    }
  }

  closeCompletion() {
    if (!this.cmp) return;
    this.cmp = null;
    this.cmpEl.hidden = true;
    this.cmpEl.innerHTML = '';
  }

  acceptCompletion(i) {
    const c = this.cmp;
    const it = c?.items[i];
    this.closeCompletion();
    if (!it) return;
    const v = this.ta.value;
    const ls = v.lastIndexOf('\n', c.from - 1) + 1;
    const indent = /^[ \t]*/.exec(v.slice(ls))[0];
    const x = expand(it.insert, indent);
    this.replace(c.from, c.to, x.text, c.from + x.selStart, c.from + x.selEnd);
    // resource "type" -> fill in a free name and the usual arguments, name selected.
    if (it.kind === 'type') {
      const p = this.ta.selectionStart;
      const v2 = this.ta.value;
      const head = /^\s*(resource|data)\s+"([\w-]+)$/.exec(v2.slice(ls, p));
      const m = head && (/^"\s*""\s*\{\s*\}/.exec(v2.slice(p)) || /^"[ \t]*(?=\n|$)/.exec(v2.slice(p)));
      if (m) {
        const snip = resourceSnippet(head[2], { model: this.store.model, path: this.active }, head[1]);
        const tail = expand(`"${snip.slice(snip.indexOf(`"${head[2]}"`) + head[2].length + 2)}`, indent);
        this.replace(p, p + m[0].length, tail.text, p + tail.selStart, p + tail.selEnd);
        return;
      }
    }
    if (it.insert.endsWith('.')) this.updateCompletion(true);
    this.keepCaretVisible();
    this.renderStatus();
  }

  charWidth() {
    if (!this._cw) this._cw = this.measureEl.getBoundingClientRect().width / 10 || 7.8;
    return this._cw;
  }

  // ---------------------------------------------------------------- caret
  caretInfo() {
    const v = this.ta.value, p = this.ta.selectionStart;
    const ls = v.lastIndexOf('\n', p - 1) + 1;
    return { line: v.slice(0, p).split('\n').length, col: p - ls + 1, sel: Math.abs(this.ta.selectionEnd - p) };
  }

  /** The user moved the caret: update chrome and select the resource under it. */
  caretMoved({ select = true } = {}) {
    if (!this.active) return;
    const { line } = this.caretInfo();
    this.caretEl.hidden = this.ta.selectionStart !== this.ta.selectionEnd;
    this.caretEl.style.top = `${(line - 1) * LH + PAD}px`;
    this.renderCrumbs(line);
    if (!select) return;
    const node = [...this.store.model.nodes.values()].find((n) => n.file === this.active && n.line <= line && n.endLine >= line);
    if (node && !(this.store.selection.size === 1 && this.store.selection.has(node.id))) {
      this.store.select(node.id, { source: 'editor' });
    }
  }

  blockAt(line) {
    const text = this.ta.value;
    if (this._parsed?.text !== text) this._parsed = { text, blocks: this.active?.endsWith('.tf') ? parseHCL(text).blocks : [] };
    return this._parsed.blocks.find((b) => b.line <= line && b.endLine >= line);
  }

  renderCrumbs(line = this.active ? this.caretInfo().line : 0) {
    if (!this.active) { this.crumbs.innerHTML = ''; return; }
    const segs = this.active.split('/');
    const file = segs.pop();
    const b = this.blockAt(line);
    const sep = `<i>${iconSvg('chevron', 11)}</i>`;
    let html = `<span class="cr-root">${iconSvg('folder', 13)}${escHtml(this.store.project?.name || 'project')}</span>`;
    for (const s of segs) html += `${sep}<span>${escHtml(s)}</span>`;
    html += `${sep}<span class="cr-file">${iconSvg('file', 13)}${escHtml(file)}</span>`;
    if (b) {
      const label = b.type === 'resource' || b.type === 'data' ? `${b.type === 'data' ? 'data.' : ''}${b.labels[0] || ''}.${b.labels[1] || ''}` : `${b.type}${b.labels[0] ? ` ${b.labels[0]}` : ''}`;
      html += `${sep}<button class="cr-block" data-line="${b.line}">${iconSvg('cube', 13)}${escHtml(label)}</button>`;
    }
    this.crumbs.innerHTML = html;
    this.crumbs.querySelector('.cr-block')?.addEventListener('click', (e) => this.revealLine(this.active, +e.currentTarget.dataset.line));
  }

  renderStatus() {
    if (!this.active) { this.status.innerHTML = ''; return; }
    const { line, col, sel } = this.caretInfo();
    const errs = this.store.model.errors.filter((e) => e.file === this.active);
    const n = [...this.store.model.nodes.values()].filter((x) => x.file === this.active).length;
    this.status.innerHTML = `
      ${errs.length ? `<button class="st-err" data-line="${errs[0].line}" title="${escAttr(errs[0].message || 'Parse error')}">${iconSvg('warn', 13)}${errs.length} problem${errs.length > 1 ? 's' : ''}</button>` : `<span class="st-ok">${iconSvg('check', 13)}No problems</span>`}
      <span>${n} resource${n === 1 ? '' : 's'}</span>
      <span class="grow"></span>
      <span>Ln ${line}, Col ${col}${sel ? ` (${sel} selected)` : ''}</span>
      <span>Spaces: 2</span>
      <span>${this.active.endsWith('.tfvars') ? 'Terraform vars' : 'Terraform'}</span>`;
    this.status.querySelector('.st-err')?.addEventListener('click', (e) => this.revealLine(this.active, +e.currentTarget.dataset.line));
  }

  // ---------------------------------------------------------------- files & tabs
  files() { return this.store.code; }

  saveView() {
    if (this.active) this.viewState.set(this.active, { top: this.scroll.scrollTop, s: this.ta.selectionStart, e: this.ta.selectionEnd });
  }

  openFile(path, { focus = false } = {}) {
    if (!(path in this.files())) return;
    if (!this.open.includes(path)) this.open.push(path);
    if (this.active !== path) {
      this.saveView();
      this.active = path;
      this.closeCompletion();
      this.show();
    }
    this.renderTabs();
    this.app.explorer?.render();
    if (this.body.classList.contains('narrow') && this.explorerOpen && focus) this.setExplorer(false, { persist: false });
    if (focus) this.ta.focus({ preventScroll: true });
  }

  closeFile(path) {
    const i = this.open.indexOf(path);
    if (i < 0) return;
    this.open.splice(i, 1);
    this.viewState.delete(path);
    if (this.active === path) { this.active = this.open[i] || this.open[i - 1] || null; this.show(); }
    this.renderTabs();
    this.app.explorer?.render();
  }

  closeOthers(path) { for (const p of [...this.open]) if (p !== path) this.closeFile(p); }

  /** Files were renamed or moved: keep their tabs. pairs: [[from, to]] */
  retarget(pairs) {
    const map = new Map(pairs);
    this.open = this.open.map((p) => map.get(p) || p);
    for (const [a, b] of pairs) if (this.viewState.has(a)) { this.viewState.set(b, this.viewState.get(a)); this.viewState.delete(a); }
    if (map.has(this.active)) this.active = map.get(this.active);
    if (this.band && map.has(this.band.path)) this.band.path = map.get(this.band.path);
  }

  reset() {
    this.open = [];
    this.active = null;
    this.band = null;
    this.viewState.clear();
    const paths = Object.keys(this.files()).filter((p) => p.endsWith('.tf'));
    const first = paths.find((p) => p === 'main.tf') || paths.sort((a, b) => dirOf(a).length - dirOf(b).length || a.localeCompare(b))[0];
    if (first) this.openFile(first); else { this.show(); this.renderTabs(); }
  }

  renderTabs() {
    const dirty = new Set(this.store.dirtyFiles);
    const names = this.open.map((p) => p.split('/').pop());
    this.tabsEl.innerHTML = this.open.map((p, i) => {
      const name = names[i];
      const dir = dirOf(p);
      const dup = names.filter((n) => n === name).length > 1;
      return `<div class="tab${p === this.active ? ' active' : ''}${dirty.has(p) ? ' is-dirty' : ''}" data-path="${escAttr(p)}" title="${escAttr(p)}" role="tab" aria-selected="${p === this.active}">
        ${iconSvg('file', 13)}<span>${escHtml(name)}</span>${dir && dup ? `<em>${escHtml(dir)}</em>` : ''}
        <i class="dirty"></i>
        <button class="tab-x" data-close="${escAttr(p)}" aria-label="Close ${escAttr(name)}">${iconSvg('x', 12)}</button></div>`;
    }).join('');
    this.tabsEl.querySelectorAll('.tab').forEach((t) => {
      t.addEventListener('mousedown', (e) => {
        if (e.target.closest('.tab-x')) return;
        if (e.button === 1) { e.preventDefault(); this.closeFile(t.dataset.path); return; }
        if (e.button === 0) this.openFile(t.dataset.path);
      });
      t.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const p = t.dataset.path;
        showMenu(e.clientX, e.clientY, [
          { label: 'Close', icon: 'x', action: () => this.closeFile(p) },
          { label: 'Close others', disabled: this.open.length < 2, action: () => this.closeOthers(p) },
          { label: 'Close all', action: () => { for (const x of [...this.open]) this.closeFile(x); } },
          '-',
          { label: 'Reveal in explorer', icon: 'folderOpen', action: () => { this.setExplorer(true); this.app.explorer?.reveal(p); } },
          { label: 'Copy path', icon: 'link', action: () => navigator.clipboard?.writeText(p) },
        ]);
      });
    });
    this.tabsEl.querySelectorAll('.tab-x').forEach((b) => b.addEventListener('click', () => this.closeFile(b.dataset.close)));
    const at = this.tabsEl.querySelector('.tab.active');
    if (at) {
      const l = at.offsetLeft, r = l + at.offsetWidth, tl = this.tabsEl;
      if (l < tl.scrollLeft) tl.scrollLeft = l;
      else if (r > tl.scrollLeft + tl.clientWidth) tl.scrollLeft = r - tl.clientWidth;
    }
  }

  show() {
    const has = !!this.active && this.active in this.files();
    this.empty.hidden = has;
    this.host.querySelector('.code-inner').hidden = !has;
    this.crumbs.hidden = !has;
    this.status.hidden = !has;
    if (!has) { this.renderEmpty(); return; }
    this.ta.value = this.files()[this.active];
    this.paint();
    const vs = this.viewState.get(this.active);
    this.ta.setSelectionRange(vs?.s ?? 0, vs?.e ?? 0);
    this.scroll.scrollTop = vs?.top ?? 0;
    this.caretMoved({ select: false });
    this.renderStatus();
  }

  renderEmpty() {
    const k = (s) => s.split('+').map((x) => `<kbd>${x === 'Mod' ? MOD : x}</kbd>`).join('');
    const has = !!this.store.project;
    this.empty.innerHTML = `
      <div class="ce-card">
        ${iconSvg('code', 30)}
        <h3>${has ? 'No file open' : 'Write Terraform from scratch'}</h3>
        <p>${has ? 'Pick a file in the explorer, or create a new one.' : 'Create a file and start typing. The diagram draws itself as you go.'}</p>
        <div class="ce-actions">
          <button class="btn primary" data-act="new-file">${iconSvg('filePlus', 15)} New file</button>
          ${has ? `<button class="btn" data-act="quick">${iconSvg('search', 15)} Go to file…</button>` : `<button class="btn" data-act="template">${iconSvg('wand', 15)} Start from a template</button>`}
        </div>
        <dl class="ce-keys">
          <dt>${k('Mod+P')}</dt><dd>Go to file or resource</dd>
          <dt>${k('Mod+Alt+N')}</dt><dd>New file</dd>
          <dt>${k('Mod+B')}</dt><dd>Toggle explorer</dd>
          <dt>${k('Mod+Space')}</dt><dd>Suggestions</dd>
          <dt>${k('Mod+/')}</dt><dd>Toggle comment</dd>
        </dl>
      </div>`;
    this.empty.querySelector('[data-act=new-file]').addEventListener('click', () => this.app.newFile());
    this.empty.querySelector('[data-act=quick]')?.addEventListener('click', () => this.app.quickOpen());
    this.empty.querySelector('[data-act=template]')?.addEventListener('click', () => this.app.newProject());
  }

  /** External change to code (diagram edit, undo, load, file ops). */
  refresh() {
    for (const p of [...this.open]) if (!(p in this.files())) this.closeFile(p);
    if (this.active && !(this.active in this.files())) this.active = null;
    if (!this.active) { this.show(); this.renderTabs(); return; }
    const text = this.files()[this.active];
    if (this.ta.value !== text) {
      const { selectionStart: s, selectionEnd: e } = this.ta;
      const top = this.scroll.scrollTop;
      this.ta.value = text;
      this.ta.setSelectionRange(Math.min(s, text.length), Math.min(e, text.length));
      this.paint();
      this.scroll.scrollTop = top;
    } else if (this.host.querySelector('.code-inner').hidden) this.show();
    this.renderTabs();
    this.paintBand();
    this.renderCrumbs();
    this.renderStatus();
  }

  paint() {
    const text = this.ta.value;
    const lines = text.split('\n');
    this.pre.innerHTML = highlight(text);
    const errs = new Map(this.store.model.errors.filter((e) => e.file === this.active).map((e) => [e.line, e.message]));
    let g = '';
    for (let i = 1; i <= lines.length; i++) g += errs.has(i) ? `<div class="err" title="${escAttr(errs.get(i) || 'Parse error')}">${i}</div>` : `<div>${i}</div>`;
    this.gutter.innerHTML = g;
    const maxLen = lines.reduce((m, l) => Math.max(m, l.length), 0);
    const h = lines.length * LH + PAD * 2;
    this.ta.style.height = this.pre.style.height = `${h}px`;
    this.ta.style.width = this.pre.style.width = `calc(${maxLen + 4}ch + ${PAD * 2}px)`;
    this.paintBand();
    if (document.activeElement === this.ta) {
      const { line } = this.caretInfo();
      this.caretEl.style.top = `${(line - 1) * LH + PAD}px`;
      this.renderCrumbs(line);
    }
  }

  // ---------------------------------------------------------------- reveal
  reveal(node, { scroll = true, open = true } = {}) {
    if (!node) { this.band = null; this.paintBand(); return; }
    if (!open && node.file !== this.active) { this.band = null; this.paintBand(); return; }
    this.openFile(node.file);
    this.band = { path: node.file, line: node.line, endLine: node.endLine };
    this.paintBand();
    this.renderCrumbs(node.line);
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
    this.scroll.scrollLeft = 0;
    this.caretMoved();
    this.renderStatus();
  }

  /** Put the caret at the end of the file and focus. */
  focusEnd() {
    if (!this.active) return;
    const n = this.ta.value.length;
    this.ta.focus({ preventScroll: true });
    this.ta.setSelectionRange(n, n);
    this.caretMoved({ select: false });
    this.keepCaretVisible();
  }

  /** Scroll the editor so the caret is on screen (vertical and horizontal). */
  keepCaretVisible() {
    const { line, col } = this.caretInfo();
    const sc = this.scroll;
    const y = (line - 1) * LH + PAD;
    if (y < sc.scrollTop) sc.scrollTop = Math.max(0, y - LH);
    else if (y + LH * 2 > sc.scrollTop + sc.clientHeight) sc.scrollTop = y + LH * 3 - sc.clientHeight;
    const gw = this.gutter.offsetWidth;
    const x = gw + PAD + (col - 1) * this.charWidth();
    if (x < sc.scrollLeft + gw + PAD) sc.scrollLeft = Math.max(0, x - gw - PAD * 2);
    else if (x + 24 > sc.scrollLeft + sc.clientWidth) sc.scrollLeft = x + 48 - sc.clientWidth;
  }

  /** The model was rebuilt (e.g. live refresh): refresh problem markers. */
  onModel() {
    if (!this.active) return;
    this.paint();
    this.renderStatus();
  }

  paintBand() {
    const b = this.band;
    if (!b || b.path !== this.active) { this.bandEl.hidden = true; return; }
    this.bandEl.hidden = false;
    this.bandEl.style.top = `${(b.line - 1) * LH + PAD}px`;
    this.bandEl.style.height = `${(b.endLine - b.line + 1) * LH}px`;
  }
}

/** Scroll a list so that an item is visible, without touching outer scrollers. */
function scrollWithin(list, item) {
  if (!item) return;
  const t = item.offsetTop, b = t + item.offsetHeight;
  if (t < list.scrollTop) list.scrollTop = t - 4;
  else if (b > list.scrollTop + list.clientHeight) list.scrollTop = b - list.clientHeight + 4;
}

/** True when the caret is not inside a string on its line. */
function quotesBalanced(v, s) {
  const ls = v.lastIndexOf('\n', s - 1) + 1;
  let n = 0;
  for (let i = ls; i < s; i++) { if (v[i] === '\\') i++; else if (v[i] === '"') n++; }
  return n % 2 === 0;
}

function insertText(ta, text) {
  ta.focus();
  // execCommand keeps the browser's native undo stack intact.
  if (!document.execCommand?.('insertText', false, text)) {
    ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end');
    ta.dispatchEvent(new Event('input'));
  }
}
