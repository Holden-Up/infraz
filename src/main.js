import { Store } from './state.js';
import { Canvas } from './diagram/canvas.js';
import { NODE_W, NODE_H } from './diagram/layout.js';
import { Editor } from './ui/editor.js';
import { Sidebar } from './ui/sidebar.js';
import { Inspector } from './ui/inspector.js';
import { Explorer } from './ui/explorer.js';
import { quickOpen } from './ui/quickopen.js';
import { TEMPLATES } from './templates.js';
import { iconSvg } from './ui/icons.js';
import { toast, showMenu, menuFromButton, prompt, confirmDialog, esc, h } from './ui/widgets.js';
import { PALETTE, PROVIDERS, CONTAINERS, findRule, categoryOf, paletteEntry, typeLabel } from './catalog.js';
import { uniqueName, defaultName } from './hcl/writer.js';
import { dirOf } from './hcl/model.js';
import { SAMPLES } from './samples.js';
import {
  fromFileList, fromDataTransfer, fromDirectoryPicker, canPickDirectory,
  saveToDirectory, removeFromDirectory, downloadZip, download, META_FILE,
} from './io/importers.js';
import { fromGitHub } from './io/github.js';
import { openDocs } from './ui/docs.js';

const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
};
const isTyping = (e) => e.target.closest?.('input, textarea, select, [contenteditable]');

class App {
  constructor() {
    this.store = new Store();
    this.$ = (s) => document.querySelector(s);
    this.view = LS.get('infraz:view', 'split');
    this.orient = LS.get('infraz:orient', 'h');
    this.ratio = LS.get('infraz:ratio', 0.58);
    this.inspectorOpen = LS.get('infraz:inspector', innerWidth > 1180);
    this.buildChrome();

    this.canvas = new Canvas(this.$('.diagram-host'), this.store, {
      onContextMenu: (ev, nodeId, edgeId, world) => this.contextMenu(ev, nodeId, edgeId, world),
      onRename: (id) => this.rename(id),
      onDropType: (type, pos, frame) => this.addResource(type, pos, frame),
      onView: (v) => { this.$('#zoom-pct').textContent = `${Math.round(v.k * 100)}%`; },
    });
    this.editor = new Editor(this.$('.code-host'), this.store, this);
    this.explorer = new Explorer(this.editor.explorerHost, this.store, this);
    this.sidebar = new Sidebar(this.$('.sidebar'), this.store, this);
    this.inspector = new Inspector(this.$('.inspector'), this.store, this);
    this.addPaneButtons();
    this.wireStore();
    this.wireKeys();
    this.wireDrop();
    this.wirePaste();
    this.applyLayout();
    this.renderAll();
    this.restoreTheme();
    const params = new URLSearchParams(location.search);
    if (['diagram', 'split', 'code'].includes(params.get('view'))) this.setView(params.get('view'));
    if (['light', 'dark'].includes(params.get('theme'))) { document.documentElement.dataset.theme = params.get('theme'); this.paintThemeButton(); }
    const sample = params.get('sample');
    if (sample && SAMPLES[sample]) this.store.load({ ...SAMPLES[sample].files }, SAMPLES[sample].name);
    const repo = params.get('repo');
    if (repo) {
      this.$('.gh-form input').value = repo;
      this.openGitHub(repo);
    }
  }

  // ---------------------------------------------------------------- chrome
  buildChrome() {
    const I = iconSvg;
    document.querySelector('#app').innerHTML = `
      <header class="topbar">
        <div class="brand">${I('logo', 22)}<span class="brand-name">Infraz</span><span class="proj" title="Project"></span></div>
        <div class="tb-group">
          <button class="btn" id="btn-open">${I('folderOpen', 16)}<span>Open</span>${I('chevronDown', 13)}</button>
          <button class="btn primary" id="btn-save">${I('save', 15)}<span>Save</span>${I('chevronDown', 13)}</button>
        </div>
        <div class="tb-group sync-group">
          <div class="seg" id="sync-mode" role="radiogroup" aria-label="Sync mode">
            <button data-mode="live" title="Every diagram edit is written to code immediately, and code edits redraw the diagram as you type">${I('sync', 14)}<span>Live</span></button>
            <button data-mode="manual" title="Edit freely on either side, then push changes with the buttons">${I('edit', 14)}<span>Manual</span></button>
          </div>
          <button class="btn" id="btn-apply" title="Write pending diagram edits into the code (Ctrl+Enter)">${I('toCode', 15)}<span>Apply to code</span><b class="count"></b></button>
          <button class="btn" id="btn-refresh" title="Rebuild the diagram from the current code (Ctrl+Shift+Enter)">${I('toDiagram', 15)}<span>Refresh diagram</span><b class="count dot"></b></button>
        </div>
        <div class="spacer"></div>
        <div class="tb-group">
          <button class="icon-btn" id="btn-undo" title="Undo (Ctrl+Z)">${I('undo', 17)}</button>
          <button class="icon-btn" id="btn-redo" title="Redo (Ctrl+Shift+Z)">${I('redo', 17)}</button>
        </div>
        <div class="seg view-seg" id="view-mode" role="radiogroup" aria-label="View">
          <button data-view="diagram" title="Diagram only (1)">${I('diagram', 15)}</button>
          <button data-view="split" title="Split view (2)">${I('split', 15)}</button>
          <button data-view="code" title="Code only (3)">${I('code', 15)}</button>
        </div>
        <button class="icon-btn" id="btn-orient" title="Side by side / stacked">${I('splitV', 17)}</button>
        <button class="icon-btn" id="btn-theme" title="Toggle theme">${I('moon', 17)}</button>
        <button class="icon-btn" id="btn-inspector" title="Toggle properties panel">${I('info', 17)}</button>
        <button class="icon-btn" id="btn-docs" title="Documentation: samples and connections" aria-label="Documentation">${I('book', 18)}</button>
      </header>
      <main class="main">
        <aside class="sidebar"></aside>
        <section class="workspace">
          <div class="pane diagram-pane">
            <div class="pane-head diagram-head">
              <div class="pane-title">${I('diagram', 15)}<span>Diagram</span></div>
              <select id="scope" title="Folder (module) to show"></select>
              <label class="search compact">${I('search', 14)}<input id="diagram-search" type="search" placeholder="Find resource…  /"></label>
              <div class="pane-tools">
                <button class="icon-btn sm" id="btn-containment" title="Show containment links (e.g. vpc_id) inside frames">${I('group', 15)}</button>
                <button class="icon-btn sm" id="btn-layout" title="Auto-layout (L)">${I('wand', 15)}</button>
              </div>
              <div class="pane-actions"></div>
            </div>
            <div class="diagram-host"></div>
            <div class="zoom-ctl">
              <button class="icon-btn sm" data-zoom="out" title="Zoom out">${I('minus', 15)}</button>
              <button class="zoom-pct" id="zoom-pct" title="Reset zoom">100%</button>
              <button class="icon-btn sm" data-zoom="in" title="Zoom in">${I('plus', 15)}</button>
              <span class="sep"></span>
              <button class="icon-btn sm" data-zoom="fit" title="Fit to screen (F)">${I('fit', 15)}</button>
            </div>
            <div class="welcome"></div>
            <div class="diagram-empty" hidden>${I('diagram', 28)}<p><b>Nothing to draw yet</b>Type a resource in the code (try <code>aws_vpc</code> and press Enter), or drag one from <i>Resources</i>.</p></div>
            <button class="collapsed-label" data-restore="diagram">${I('diagram', 15)}<span>Diagram</span></button>
          </div>
          <div class="divider" role="separator" aria-orientation="vertical" tabindex="0" title="Drag to resize, double-click to reset"></div>
          <div class="pane code-pane">
            <div class="code-host"></div>
            <button class="collapsed-label" data-restore="code">${I('code', 15)}<span>Code</span></button>
          </div>
        </section>
        <aside class="inspector"></aside>
      </main>
      <footer class="statusbar">
        <div class="sb-left"></div>
        <div class="sb-mid"></div>
        <div class="sb-right"></div>
      </footer>
      <div class="drop-overlay"><div>${I('upload', 40)}<p>Drop a Terraform folder, .zip or .tf files</p></div></div>
      <input type="file" id="file-input" multiple accept=".tf,.tfvars,.zip" hidden>
      <input type="file" id="dir-input" webkitdirectory multiple hidden>`;

    this.renderWelcome();
    this.$('#btn-open').addEventListener('click', (e) => this.openMenu(e.currentTarget));
    this.$('#btn-save').addEventListener('click', (e) => this.saveMenu(e.currentTarget));
    this.$('#file-input').addEventListener('change', (e) => this.loadFromInput(e.target));
    this.$('#dir-input').addEventListener('change', (e) => this.loadFromInput(e.target));
    this.$('#sync-mode').addEventListener('click', (e) => {
      const b = e.target.closest('[data-mode]');
      if (b) this.store.setSyncMode(b.dataset.mode);
    });
    this.$('#btn-apply').addEventListener('click', () => this.store.applyToCode());
    this.$('#btn-refresh').addEventListener('click', () => this.store.refreshDiagram());
    this.$('#btn-undo').addEventListener('click', () => this.store.undo());
    this.$('#btn-redo').addEventListener('click', () => this.store.redo());
    this.$('#view-mode').addEventListener('click', (e) => { const b = e.target.closest('[data-view]'); if (b) this.setView(b.dataset.view); });
    this.$('#btn-orient').addEventListener('click', () => { this.orient = this.orient === 'h' ? 'v' : 'h'; LS.set('infraz:orient', this.orient); this.applyLayout(); });
    this.$('#btn-theme').addEventListener('click', () => this.toggleTheme());
    this.$('#btn-docs').addEventListener('click', () => openDocs());
    this.$('#btn-inspector').addEventListener('click', () => this.toggleInspector());
    this.$('#btn-containment').addEventListener('click', (e) => {
      this.canvas.opts.containment = !this.canvas.opts.containment;
      e.currentTarget.classList.toggle('on', this.canvas.opts.containment);
      this.canvas.render();
    });
    this.$('#btn-layout').addEventListener('click', () => this.store.autoLayout());
    this.$('.zoom-ctl').addEventListener('click', (e) => {
      const z = e.target.closest('[data-zoom]')?.dataset.zoom;
      if (z === 'in') this.canvas.zoomAt(1.2);
      if (z === 'out') this.canvas.zoomAt(1 / 1.2);
      if (z === 'fit') this.canvas.fit();
    });
    this.$('#zoom-pct').addEventListener('click', () => this.canvas.zoomAt(1 / this.canvas.view.k));
    this.$('#scope').addEventListener('change', (e) => this.setScope(e.target.value));
    const search = this.$('#diagram-search');
    search.addEventListener('input', () => this.search(search.value));
    search.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const ids = this.search(search.value);
        if (ids.length) { this.store.select(ids); this.canvas.fit(ids); }
      }
      if (e.key === 'Escape') { search.value = ''; this.search(''); search.blur(); }
    });
    document.querySelectorAll('[data-restore]').forEach((b) => b.addEventListener('click', () => this.setView('split')));
    this.wireDivider();
    window.addEventListener('beforeunload', (e) => {
      if (this.store.dirtyFiles.length || this.store.pendingOps.length) { e.preventDefault(); e.returnValue = ''; }
    });
  }

  addPaneButtons() {
    const mk = (pane) => `
      <button class="icon-btn sm" data-pane-min="${pane}" title="Minimize">${iconSvg('minus', 15)}</button>
      <button class="icon-btn sm" data-pane-max="${pane}" title="Maximize">${iconSvg('maximize', 15)}</button>`;
    this.$('.diagram-head .pane-actions').innerHTML = mk('diagram');
    this.editor.actions.innerHTML = mk('code');
    document.querySelectorAll('[data-pane-min]').forEach((b) => b.addEventListener('click', () => {
      this.setView(b.dataset.paneMin === 'diagram' ? 'code' : 'diagram');
    }));
    document.querySelectorAll('[data-pane-max]').forEach((b) => b.addEventListener('click', () => {
      const p = b.dataset.paneMax;
      this.setView(this.view === p ? 'split' : p);
    }));
  }

  renderWelcome() {
    const w = this.$('.welcome');
    const card = (k) => {
      const s = SAMPLES[k];
      return `<button class="sample" data-sample="${k}" style="--prov:${PROVIDERS[k].color}">
        <i></i><b>${esc(s.label)}</b><small>${Object.keys(s.files).length} files · ${PROVIDERS[k].label}</small></button>`;
    };
    w.innerHTML = `
      <div class="welcome-card">
        <div class="welcome-logo">${iconSvg('logo', 40)}</div>
        <h1>Infraz</h1>
        <h2>Terraform, drawn.</h2>
        <p>Open a Terraform project and edit it as a diagram. Changes flow both ways between the diagram and the code.</p>
        <div class="dropzone" tabindex="0">
          ${iconSvg('upload', 26)}
          <p><b>Drop a folder, .zip or .tf files here</b></p>
          <div class="welcome-actions">
            <button class="btn primary" data-act="folder">${iconSvg('folderOpen', 16)} Open folder</button>
            <button class="btn" data-act="files">${iconSvg('zip', 16)} Open .zip or files</button>
            <button class="btn ghost" data-act="blank">${iconSvg('code', 16)} Write code</button>
          </div>
        </div>
        <form class="gh-form">
          <input name="github-repo" aria-label="GitHub repository" placeholder="owner/repo or GitHub URL" spellcheck="false" autocomplete="off" required>
          <button class="btn" type="submit">${iconSvg('download', 16)} Open from GitHub</button>
        </form>
        <p class="paste-hint">or paste Terraform anywhere with <kbd>Ctrl</kbd> <kbd>V</kbd></p>
        <p class="or">or try a sample</p>
        <div class="samples">${['aws', 'google', 'azurerm'].map(card).join('')}</div>
      </div>`;
    w.querySelector('[data-act=folder]').addEventListener('click', () => this.openFolder());
    w.querySelector('[data-act=files]').addEventListener('click', () => this.$('#file-input').click());
    w.querySelector('[data-act=blank]').addEventListener('click', () => this.newProject());
    w.querySelector('.gh-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const button = e.target.querySelector('button');
      button.disabled = true;
      await this.openGitHub(e.target.querySelector('input').value);
      button.disabled = false;
    });
    w.querySelectorAll('[data-sample]').forEach((b) => b.addEventListener('click', () => this.loadSample(b.dataset.sample)));
  }

  // ---------------------------------------------------------------- layout
  setView(v) {
    const wasHidden = this.view === 'code';
    this.view = v;
    LS.set('infraz:view', v);
    this.applyLayout();
    if (wasHidden && v !== 'code') requestAnimationFrame(() => this.canvas.fit());
  }

  showCode() { if (this.view === 'diagram') this.setView('split'); }

  applyLayout() {
    const ws = this.$('.workspace');
    ws.dataset.view = this.view;
    ws.dataset.orient = this.orient;
    const r = Math.min(0.85, Math.max(0.15, this.ratio));
    const tpl = this.view === 'split' ? `${r}fr 6px ${1 - r}fr` : this.view === 'diagram' ? '1fr 0px 36px' : '36px 0px 1fr';
    ws.style.gridTemplateColumns = this.orient === 'h' ? tpl : '1fr';
    ws.style.gridTemplateRows = this.orient === 'v' ? tpl : '1fr';
    document.querySelectorAll('#view-mode [data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === this.view));
    document.querySelectorAll('[data-pane-max]').forEach((b) => {
      const max = this.view === b.dataset.paneMax;
      b.innerHTML = iconSvg(max ? 'restore' : 'maximize', 15);
      b.title = max ? 'Restore split view' : 'Maximize';
    });
    this.$('#btn-orient').innerHTML = iconSvg(this.orient === 'h' ? 'splitV' : 'split', 17);
    this.$('#btn-orient').title = this.orient === 'h' ? 'Stack diagram above code' : 'Place diagram beside code';
    document.querySelector('.main').classList.toggle('no-inspector', !this.inspectorOpen);
    this.$('#btn-inspector').classList.toggle('on', this.inspectorOpen);
  }

  wireDivider() {
    const d = this.$('.divider');
    d.addEventListener('pointerdown', (e) => {
      if (this.view !== 'split') return;
      d.setPointerCapture(e.pointerId);
      const ws = this.$('.workspace').getBoundingClientRect();
      document.body.classList.add('resizing');
      const move = (ev) => {
        this.ratio = this.orient === 'h' ? (ev.clientX - ws.left) / ws.width : (ev.clientY - ws.top) / ws.height;
        this.applyLayout();
      };
      const up = () => {
        d.removeEventListener('pointermove', move);
        d.removeEventListener('pointerup', up);
        document.body.classList.remove('resizing');
        LS.set('infraz:ratio', this.ratio);
      };
      d.addEventListener('pointermove', move);
      d.addEventListener('pointerup', up);
    });
    d.addEventListener('dblclick', () => { this.ratio = 0.58; LS.set('infraz:ratio', this.ratio); this.applyLayout(); });
    d.addEventListener('keydown', (e) => {
      const step = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -0.03 : e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 0.03 : 0;
      if (step) { this.ratio += step; this.applyLayout(); LS.set('infraz:ratio', this.ratio); }
    });
  }

  toggleInspector(force) {
    this.inspectorOpen = force ?? !this.inspectorOpen;
    LS.set('infraz:inspector', this.inspectorOpen);
    this.applyLayout();
  }

  restoreTheme() {
    const t = LS.get('infraz:theme', null);
    if (t) document.documentElement.dataset.theme = t;
    this.paintThemeButton();
  }

  toggleTheme() {
    const cur = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    LS.set('infraz:theme', next);
    this.paintThemeButton();
  }

  paintThemeButton() {
    const cur = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
    this.$('#btn-theme').innerHTML = iconSvg(cur === 'dark' ? 'sun' : 'moon', 17);
  }

  // ---------------------------------------------------------------- store wiring
  wireStore() {
    const s = this.store;
    s.addEventListener('toast', (e) => toast(e.detail.message, e.detail.kind));
    s.addEventListener('project', () => {
      this.editor.reset();
      this.explorer.extraDirs.clear();
      this.explorer.render();
      this.$('.diagram-pane').classList.add('has-project');
      this.$('.proj').textContent = s.project.name;
      // Point the resource palette at the project's main cloud.
      const counts = {};
      for (const n of s.model.nodes.values()) if (['aws', 'google', 'azurerm'].includes(n.provider)) counts[n.provider] = (counts[n.provider] || 0) + 1;
      const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
      if (top) { this.sidebar.provider = top[0]; this.sidebar.render(); }
      this.renderScope();
      requestAnimationFrame(() => this.canvas.fit());
    });
    s.addEventListener('model', () => {
      this.canvas.render();
      this.renderScope();
      this.inspector.render();
      if (this.sidebar.tab !== 'palette') this.sidebar.render();
      this.scheduleExplorer();
      this.editor.onModel();
      this.$('.diagram-empty').hidden = !s.project || s.model.nodes.size > 0;
      this.revealSelection(false);
      this.renderStatus();
    });
    s.addEventListener('meta', () => this.sidebar.render());
    s.addEventListener('selection', (e) => {
      this.canvas.updateSelection();
      this.inspector.render();
      if (this.sidebar.tab === 'layers') this.sidebar.render();
      this.explorer.renderOutline();
      if (e.detail?.source === 'editor') {
        this.revealSelection(false);
        const id = [...s.selection][0];
        if (id && this.view !== 'code') this.canvas.ensureVisible(id);
      } else this.revealSelection(true);
    });
    s.addEventListener('code', () => {
      this.editor.refresh();
      this.scheduleExplorer();
      this.renderStatus();
    });
    s.addEventListener('sync', () => this.renderSync());
    s.addEventListener('fit', () => requestAnimationFrame(() => this.canvas.fit()));
  }

  /**
   * Mirror the diagram selection in the editor. navigate=true (a click in the
   * diagram) opens the file and scrolls; otherwise only the highlight band moves.
   */
  revealSelection(navigate) {
    const { selection, model } = this.store;
    if (selection.size !== 1) { this.editor.reveal(null); return; }
    const n = model.nodes.get([...selection][0]);
    // In manual mode the diagram may be ahead of the code: only reveal what exists in the code.
    if (!n || this.store.code[n.file] === undefined) { this.editor.reveal(null); return; }
    this.editor.reveal(n, { scroll: navigate && this.view !== 'diagram', open: navigate });
  }

  renderAll() {
    this.canvas.render();
    this.inspector.render();
    this.sidebar.render();
    this.renderSync();
    this.renderStatus();
  }

  renderScope() {
    const sel = this.$('#scope');
    const dirs = [...this.store.model.dirs.keys()].sort();
    sel.hidden = dirs.length < 2;
    sel.innerHTML = `<option value="*">All folders</option>${dirs.map((d) => `<option value="${esc(d)}">${esc(d || '/ (root)')}</option>`).join('')}`;
    sel.value = this.store.scope;
  }

  setScope(d) {
    this.store.setScope(d);
    this.$('#scope').value = d;
  }

  renderSync() {
    const s = this.store;
    document.querySelectorAll('#sync-mode [data-mode]').forEach((b) => b.classList.toggle('active', b.dataset.mode === s.syncMode));
    const manual = s.syncMode === 'manual';
    const apply = this.$('#btn-apply'), refresh = this.$('#btn-refresh');
    apply.hidden = refresh.hidden = !manual;
    apply.disabled = !s.pendingOps.length;
    apply.classList.toggle('attention', s.pendingOps.length > 0);
    apply.querySelector('.count').textContent = s.pendingOps.length || '';
    refresh.disabled = !s.codeAhead;
    refresh.classList.toggle('attention', s.codeAhead);
    refresh.querySelector('.count').textContent = s.codeAhead ? '•' : '';
    this.$('.diagram-pane').classList.toggle('preview', manual && s.pendingOps.length > 0);
    this.renderStatus();
  }

  renderStatus() {
    const s = this.store;
    const nodes = [...s.model.nodes.values()];
    const provs = {};
    for (const n of nodes) provs[n.provider] = (provs[n.provider] || 0) + 1;
    this.$('.sb-left').innerHTML = `
      ${Object.entries(provs).map(([p, c]) => `<span class="prov-pill" style="--prov:${PROVIDERS[p].color}"><i></i>${PROVIDERS[p].label} ${c}</span>`).join('')}
      <span>${nodes.length} resources · ${s.model.edges.length} connections · ${Object.keys(s.code).length} files</span>
      ${s.model.errors.length ? `<button class="sb-problems" title="Show first problem">${iconSvg('warn', 13)} ${s.model.errors.length} problem${s.model.errors.length > 1 ? 's' : ''}</button>` : ''}`;
    this.$('.sb-left .sb-problems')?.addEventListener('click', () => {
      const e = s.model.errors[0];
      this.showCode();
      this.editor.revealLine(e.file, e.line);
      toast(`${e.file}:${e.line} ${e.message}`, 'error');
    });
    let sync;
    if (!s.project) sync = '';
    else if (s.syncMode === 'live') sync = `<span class="sync ok">${iconSvg('sync', 13)} Live sync</span>`;
    else if (s.pendingOps.length && s.codeAhead) sync = `<span class="sync warn">${iconSvg('warn', 13)} Both sides changed: apply ${s.pendingOps.length} diagram edit(s), then refresh</span>`;
    else if (s.pendingOps.length) sync = `<span class="sync warn">${iconSvg('toCode', 13)} ${s.pendingOps.length} diagram edit(s) not in code yet</span>`;
    else if (s.codeAhead) sync = `<span class="sync warn">${iconSvg('toDiagram', 13)} Code changed: refresh the diagram</span>`;
    else sync = `<span class="sync ok">${iconSvg('check', 13)} In sync</span>`;
    this.$('.sb-mid').innerHTML = sync;
    const dirty = s.dirtyFiles.length;
    this.$('.sb-right').innerHTML = s.project ? `<span class="${dirty ? 'unsaved' : ''}">${dirty ? `${dirty} unsaved file${dirty > 1 ? 's' : ''}` : 'All saved'}</span>
      <span class="muted">${s.project.handle ? 'folder' : 'in memory'}</span>` : '';
  }

  // ---------------------------------------------------------------- open / save
  openMenu(btn) {
    menuFromButton(btn, [
      { label: 'Open folder…', icon: 'folderOpen', kbd: 'Ctrl O', action: () => this.openFolder() },
      { label: 'Open .zip or .tf files…', icon: 'zip', action: () => this.$('#file-input').click() },
      { label: 'Open from GitHub…', icon: 'download', action: () => this.askGitHub() },
      '-',
      { header: 'Samples' },
      ...Object.entries(SAMPLES).map(([k, s]) => ({ label: s.label, swatch: PROVIDERS[k].color, action: () => this.loadSample(k) })),
      '-',
      { label: 'New project…', icon: 'plus', action: () => this.newProject() },
      { label: 'New file…', icon: 'filePlus', kbd: 'Ctrl Alt N', action: () => this.newFile() },
      { label: 'Go to file…', icon: 'search', kbd: 'Ctrl P', disabled: !this.store.project, action: () => this.quickOpen() },
    ]);
  }

  async confirmDiscard() {
    if (!this.store.dirtyFiles.length && !this.store.pendingOps.length) return true;
    return confirmDialog({ title: 'Discard unsaved changes?', message: 'The current project has changes that are not saved.', okLabel: 'Discard', danger: true });
  }

  async openFolder() {
    if (!(await this.confirmDiscard())) return;
    if (canPickDirectory()) {
      try {
        const r = await fromDirectoryPicker();
        if (!Object.keys(r.files).length) return toast('No .tf files found in that folder', 'error');
        this.store.load(r.files, r.name, r.handle);
      } catch (e) {
        if (e.name !== 'AbortError') toast(e.message, 'error');
      }
    } else {
      this.$('#dir-input').click();
    }
  }

  async loadFromInput(input) {
    if (!input.files.length) return;
    if (!(await this.confirmDiscard())) { input.value = ''; return; }
    try {
      const r = await fromFileList(input.files);
      if (!Object.keys(r.files).length) toast('No .tf files found', 'error');
      else this.store.load(r.files, r.name);
    } catch (e) {
      toast(e.message, 'error');
    }
    input.value = '';
  }

  async askGitHub() {
    const repo = await prompt({ title: 'Open from GitHub', label: 'Public repository (owner/repo or URL)', placeholder: 'owner/repo', okLabel: 'Open' });
    if (repo) await this.openGitHub(repo);
  }

  async openGitHub(input) {
    toast('Looking for Terraform files on GitHub…');
    try {
      const r = await fromGitHub(input);
      // Asked after the download, so edits made while it ran are protected too.
      if (!(await this.confirmDiscard())) return;
      this.store.load(r.files, r.name);
      if (r.truncated) toast('This repository is very large: some files may be missing. Paste the URL of one folder instead.', 'error');
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  async loadSample(k) {
    if (!(await this.confirmDiscard())) return;
    const s = SAMPLES[k];
    this.store.load({ ...s.files }, s.name);
  }

  // ---------------------------------------------------------------- write code
  scheduleExplorer() {
    if (this._exRaf) return;
    this._exRaf = requestAnimationFrame(() => { this._exRaf = 0; this.explorer.render(); });
  }

  newFile() {
    this.showCode();
    this.explorer.startNew('new-file', this.store.project ? this.explorer.targetDir() : '');
  }

  /** Start a project from a template or pasted code, and put the caret in the editor. */
  async newProject() {
    const pick = await new Promise((resolve) => {
      const d = h(`<dialog class="dialog np">
        <form method="dialog">
          <h3>New project</h3>
          <p class="dialog-sub">Start typing Terraform. The diagram draws itself as you write.</p>
          <div class="np-grid">${Object.entries(TEMPLATES).map(([k, t]) => `
            <button type="button" class="np-card" data-tpl="${k}" style="--prov:${PROVIDERS[k]?.color || 'var(--accent)'}">
              <i></i><b>${esc(t.label)}</b><small>${esc(t.detail)}</small></button>`).join('')}</div>
          <details class="np-paste"><summary>${iconSvg('code', 14)} Or paste existing Terraform</summary>
            <textarea name="pasted-terraform" spellcheck="false" autocomplete="off" placeholder='resource "aws_s3_bucket" "logs" {&#10;  bucket = "my-logs"&#10;}'></textarea>
            <button type="button" class="btn primary" data-act="paste">Create from pasted code</button>
          </details>
          <div class="dialog-actions"><button type="button" class="btn ghost" value="cancel">Cancel</button></div>
        </form></dialog>`);
      document.body.append(d);
      const done = (v) => { d.close(); d.remove(); resolve(v); };
      d.querySelector('[value=cancel]').addEventListener('click', () => done(null));
      d.addEventListener('cancel', (e) => { e.preventDefault(); done(null); });
      d.querySelectorAll('[data-tpl]').forEach((b) => b.addEventListener('click', () => done({ files: { ...TEMPLATES[b.dataset.tpl].files } })));
      d.querySelector('[data-act=paste]').addEventListener('click', () => {
        const t = d.querySelector('textarea').value;
        if (t.trim()) done({ files: { 'main.tf': t.endsWith('\n') ? t : `${t}\n` } });
      });
      d.showModal();
      d.querySelector('[data-tpl=blank]').focus();
    });
    if (!pick || !(await this.confirmDiscard())) return;
    this.startProject(pick.files, 'untitled');
  }

  startProject(files, name) {
    this.store.load(files, name);
    if (this.view === 'diagram') this.setView('split');
    this.editor.setExplorer(true);
    this.editor.openFile('main.tf', { focus: true });
    this.editor.focusEnd();
  }

  quickOpen() {
    const s = this.store;
    if (!s.project) return;
    const files = Object.keys(s.code).sort().map((p) => ({
      label: p.split('/').pop(), detail: dirOf(p) || 'project root', icon: 'file', group: 'Files',
      run: () => { this.showCode(); this.editor.openFile(p, { focus: true }); },
    }));
    const res = [...s.model.nodes.values()].map((n) => ({
      label: n.address, detail: `${typeLabel(n.type)} · ${n.file}`, icon: 'cube', group: 'Resources',
      run: () => { s.select(n.id); if (this.view !== 'code') this.canvas.ensureVisible(n.id); },
    }));
    quickOpen({ items: [...files, ...res] });
  }

  wirePaste() {
    window.addEventListener('paste', (e) => {
      if (this.store.project || isTyping(e) || document.querySelector('dialog[open]')) return;
      const t = e.clipboardData?.getData('text/plain');
      if (!t?.trim()) return;
      e.preventDefault();
      this.startProject({ 'main.tf': t.endsWith('\n') ? t : `${t}\n` }, 'pasted');
    });
  }

  wireDrop() {
    let depth = 0;
    const overlay = this.$('.drop-overlay');
    const isFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
    window.addEventListener('dragenter', (e) => { if (isFiles(e)) { depth++; overlay.classList.add('show'); } });
    window.addEventListener('dragleave', (e) => { if (isFiles(e) && --depth <= 0) { depth = 0; overlay.classList.remove('show'); } });
    window.addEventListener('dragover', (e) => { if (isFiles(e)) e.preventDefault(); });
    window.addEventListener('drop', async (e) => {
      if (!isFiles(e)) return;
      e.preventDefault();
      depth = 0;
      overlay.classList.remove('show');
      if (!(await this.confirmDiscard())) return;
      try {
        const r = await fromDataTransfer(e.dataTransfer);
        if (!Object.keys(r.files).length) return toast('No .tf files found in what you dropped', 'error');
        this.store.load(r.files, r.name);
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }

  saveMenu(btn) {
    const s = this.store;
    menuFromButton(btn, [
      s.project?.handle
        ? { label: `Save to “${s.project.handle.name}”`, icon: 'save', kbd: 'Ctrl S', action: () => this.save() }
        : { label: 'Save to a folder…', icon: 'save', kbd: 'Ctrl S', disabled: !canPickDirectory() || !s.project, action: () => this.saveAs() },
      { label: 'Download as .zip', icon: 'zip', disabled: !s.project, action: () => this.exportZip() },
      { label: 'Download current file', icon: 'file', disabled: !this.editor.active, action: () => download(this.editor.active.split('/').pop(), s.code[this.editor.active], 'text/plain') },
      '-',
      { label: 'Export diagram as SVG', icon: 'image', disabled: !s.model.nodes.size, action: () => this.exportSVG() },
      { label: 'Export diagram as PNG', icon: 'image', disabled: !s.model.nodes.size, action: () => this.exportPNG() },
    ]);
  }

  async beforeSave() {
    if (!this.store.pendingOps.length) return;
    const ok = await confirmDialog({ title: 'Apply diagram edits first?', message: `${this.store.pendingOps.length} diagram edit(s) are not in the code yet. Apply them before saving?`, okLabel: 'Apply and save' });
    if (ok) this.store.applyToCode();
  }

  async save() {
    const s = this.store;
    if (!s.project) return;
    if (!s.project.handle) return canPickDirectory() ? this.saveAs() : this.exportZip();
    await this.beforeSave();
    try {
      const changed = s.dirtyFiles.filter((p) => p in s.code);
      const removed = s.dirtyFiles.filter((p) => !(p in s.code));
      const files = { ...s.code, [META_FILE]: s.metaFile() };
      const n = await saveToDirectory(s.project.handle, files, [...changed, META_FILE]);
      const gone = removed.length ? await removeFromDirectory(s.project.handle, removed) : 0;
      s.markSaved();
      this.renderStatus();
      toast(`Saved ${n - 1} file${n - 1 === 1 ? '' : 's'}${gone ? `, deleted ${gone}` : ''}`, 'success');
    } catch (e) {
      toast(`Save failed: ${e.message}`, 'error');
    }
  }

  async saveAs() {
    try {
      const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
      this.store.project.handle = handle;
      this.store.saved = {};
      await this.save();
    } catch (e) {
      if (e.name !== 'AbortError') toast(e.message, 'error');
    }
  }

  async exportZip() {
    await this.beforeSave();
    const s = this.store;
    downloadZip(s.project.name, { ...s.code, [META_FILE]: s.metaFile() });
    if (!s.project.handle) s.markSaved();
    this.renderStatus();
  }

  exportSVG() {
    const svg = this.canvas.toSVG();
    if (svg) download(`${this.store.project?.name || 'diagram'}.svg`, svg, 'image/svg+xml');
  }

  async exportPNG() {
    const svg = this.canvas.toSVG();
    if (!svg) return;
    const img = new Image();
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    img.onload = () => {
      const scale = 2;
      const c = document.createElement('canvas');
      c.width = img.width * scale;
      c.height = img.height * scale;
      const ctx = c.getContext('2d');
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      c.toBlob((b) => download(`${this.store.project?.name || 'diagram'}.png`, b, 'image/png'));
    };
    img.onerror = () => toast('PNG export failed; try SVG', 'error');
    img.src = url;
  }

  // ---------------------------------------------------------------- editing actions
  addResource(type, pos, frameId) {
    const s = this.store;
    if (!s.project) s.load({ 'main.tf': '' }, 'untitled');
    const frame = frameId ? s.model.nodes.get(frameId) : null;
    const dir = frame ? frame.dir : s.scope !== '*' ? s.scope : s.rootDir();
    const name = uniqueName(s.draft, dir, type, defaultName(type));
    const path = s.targetFile(categoryOf(type, 'resource'), dir);
    if (!pos) {
      const r = this.canvas.svg.getBoundingClientRect();
      const c = this.canvas.toWorld(r.left + r.width / 2, r.top + r.height / 2);
      pos = { x: Math.round((c.x - NODE_W / 2) / 8) * 8, y: Math.round((c.y - NODE_H / 2) / 8) * 8 };
    }
    const r = s.dispatch({ t: 'add', path, type, name, body: paletteEntry(type)?.body }, { position: pos });
    if (!r?.id) return;
    if (frame) {
      const rule = findRule(type, frame.type);
      if (rule && CONTAINERS[frame.type].includes(rule.attr)) s.dispatch({ t: 'connect', from: r.id, to: frame.id });
    }
    s.select(r.id);
  }

  async rename(id) {
    const n = this.store.model.nodes.get(id);
    if (!n) return;
    const name = await prompt({
      title: `Rename ${n.kind === 'module' ? 'module' : typeLabel(n.type)}`, label: 'Name (references are updated too)', value: n.name, okLabel: 'Rename',
      validate: (v) => (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(v) ? 'Use letters, digits, _ or -, starting with a letter' : null),
    });
    if (name && name !== n.name) this.store.dispatch({ t: 'rename', id, name });
  }

  duplicate(id) {
    const s = this.store;
    const n = s.model.nodes.get(id);
    if (!n || n.kind === 'module') return;
    const name = uniqueName(s.draft, n.dir, n.kind === 'data' ? `data.${n.type}` : n.type, `${n.name}_copy`);
    const p = s.meta.positions[id];
    const r = s.dispatch({ t: 'duplicate', id, name }, { position: { x: p.x + 32, y: p.y + 32 } });
    if (r?.id) s.select(r.id);
  }

  async deleteSelection() {
    const s = this.store;
    if (s.selectedEdge) {
      const e = s.model.edges.find((x) => x.id === s.selectedEdge);
      if (e) s.dispatch({ t: 'disconnect', from: e.from, to: e.to, attr: e.attr });
      return;
    }
    const ids = [...s.selection];
    if (!ids.length) return;
    if (ids.length > 1) {
      const ok = await confirmDialog({ title: `Delete ${ids.length} resources?`, message: 'Their blocks are removed from the code.', okLabel: 'Delete', danger: true });
      if (!ok) return;
    }
    for (const id of ids) s.dispatch({ t: 'delete', id });
  }

  search(q) {
    q = q.trim().toLowerCase();
    if (!q) { this.canvas.highlight([]); return []; }
    const ids = this.store.visibleIds().filter((id) => {
      const n = this.store.model.nodes.get(id);
      return n.address.toLowerCase().includes(q) || typeLabel(n.type).toLowerCase().includes(q);
    });
    this.canvas.highlight(ids);
    return ids;
  }

  contextMenu(ev, nodeId, edgeId, world) {
    const s = this.store;
    if (edgeId) {
      const e = s.model.edges.find((x) => x.id === edgeId);
      return showMenu(ev.clientX, ev.clientY, [
        { header: `${e.attr}` },
        { label: 'Show code', icon: 'code', action: () => { this.showCode(); this.editor.reveal(s.model.nodes.get(e.from)); } },
        { label: 'Remove connection', icon: 'unlink', danger: true, action: () => s.dispatch({ t: 'disconnect', from: e.from, to: e.to, attr: e.attr }) },
      ]);
    }
    if (nodeId) {
      const n = s.model.nodes.get(nodeId);
      const ids = [...s.selection];
      const files = Object.keys(s.draft).filter((p) => p.endsWith('.tf') && dirOf(p) === n.dir);
      return showMenu(ev.clientX, ev.clientY, [
        { header: ids.length > 1 ? `${ids.length} resources` : n.address },
        { label: 'Rename…', icon: 'edit', kbd: 'F2', disabled: ids.length > 1, action: () => this.rename(nodeId) },
        { label: 'Show code', icon: 'code', disabled: ids.length > 1, action: () => { this.showCode(); this.editor.reveal(n); } },
        { label: 'Duplicate', icon: 'copy', kbd: 'Ctrl D', disabled: ids.length > 1 || n.kind === 'module', action: () => this.duplicate(nodeId) },
        { label: 'Select connected', icon: 'link', action: () => {
          const set = new Set(ids);
          for (const e of s.model.edges) { if (set.has(e.from)) set.add(e.to); if (set.has(e.to)) set.add(e.from); }
          s.select([...set]);
        } },
        '-',
        { label: 'Move to layer', icon: 'layers', submenu: [
          ...s.meta.layers.map((l) => ({ label: l.name, swatch: l.color, checked: ids.every((id) => s.layerOf(s.model.nodes.get(id)).id === l.id), action: () => s.assignLayer(ids, l.id) })),
          '-',
          { label: 'New layer…', icon: 'plus', action: async () => {
            const name = await prompt({ title: 'New layer', label: 'Name', validate: (v) => (!v ? 'Name required' : null) });
            if (name) s.assignLayer(ids, s.addLayer(name));
          } },
        ] },
        { label: 'Move to file', icon: 'file', disabled: ids.length > 1 || files.length < 2, submenu: files.map((p) => ({ label: p.split('/').pop(), checked: p === n.file, action: () => s.dispatch({ t: 'move', id: nodeId, toPath: p }) })) },
        '-',
        { label: ids.length > 1 ? `Delete ${ids.length} resources` : 'Delete', icon: 'trash', kbd: 'Del', danger: true, action: () => this.deleteSelection() },
      ]);
    }
    const prov = this.sidebar.provider;
    return showMenu(ev.clientX, ev.clientY, [
      { label: 'Add resource here', icon: 'plus', submenu: PALETTE[prov].map(([type, label]) => ({
        label, action: () => this.addResource(type, { x: Math.round(world.x / 8) * 8, y: Math.round(world.y / 8) * 8 }, this.canvas.frameAt(world.x, world.y)),
      })) },
      '-',
      { label: 'Auto-layout', icon: 'wand', kbd: 'L', action: () => s.autoLayout() },
      { label: 'Fit to screen', icon: 'fit', kbd: 'F', action: () => this.canvas.fit() },
      { label: 'Select all', icon: 'grid', kbd: 'Ctrl A', action: () => s.select(s.visibleIds()) },
    ]);
  }

  wireKeys() {
    window.addEventListener('keydown', (e) => {
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === 's') { e.preventDefault(); this.save(); return; }
      if (mod && k === 'o') { e.preventDefault(); this.openFolder(); return; }
      if (mod && k === 'p' && !e.shiftKey) { e.preventDefault(); this.quickOpen(); return; }
      if (mod && k === 'b') { e.preventDefault(); this.showCode(); this.editor.setExplorer(!this.editor.explorerOpen); return; }
      if (mod && e.altKey && e.code === 'KeyN') { e.preventDefault(); this.newFile(); return; }
      if (mod && e.key === 'Enter') {
        e.preventDefault();
        if (e.shiftKey) this.store.refreshDiagram(); else this.store.applyToCode();
        return;
      }
      if (isTyping(e) || document.querySelector('dialog[open]')) return;
      if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) this.store.redo(); else this.store.undo(); return; }
      if (mod && k === 'y') { e.preventDefault(); this.store.redo(); return; }
      if (mod && k === 'a') { e.preventDefault(); this.store.select(this.store.visibleIds()); return; }
      if (mod && k === 'd') { e.preventDefault(); if (this.store.selection.size === 1) this.duplicate([...this.store.selection][0]); return; }
      if (mod) return;
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); this.deleteSelection(); }
      else if (e.key === 'F2' && this.store.selection.size === 1) { e.preventDefault(); this.rename([...this.store.selection][0]); }
      else if (e.key === 'Escape') this.store.clearSelection();
      else if (k === 'f') this.canvas.fit(this.store.selection.size ? [...this.store.selection] : undefined);
      else if (k === 'l') this.store.autoLayout();
      else if (k === '1') this.setView('diagram');
      else if (k === '2') this.setView('split');
      else if (k === '3') this.setView('code');
      else if (k === '/') { e.preventDefault(); this.$('#diagram-search').focus(); }
      else if (e.key.startsWith('Arrow') && this.store.selection.size) {
        e.preventDefault();
        const d = e.shiftKey ? 32 : 8;
        const dx = e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0;
        const dy = e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0;
        const upd = {};
        for (const id of this.store.selection) {
          const p = this.store.meta.positions[id];
          if (p) upd[id] = { x: p.x + dx, y: p.y + dy };
        }
        this.store.setPositions(upd);
        this.canvas.updatePositions(Object.keys(upd));
      }
    });
  }
}

window.infraz = new App();
