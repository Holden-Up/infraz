// Left sidebar: Files explorer, resource Palette and Layers.
import { iconSvg, resourceIconName, RESOURCE_ICONS } from './icons.js';
import { PALETTE, PROVIDERS, CATEGORIES, categoryOf } from '../catalog.js';
import { dirOf } from '../hcl/model.js';
import { esc, prompt, showMenu, confirmDialog } from './widgets.js';

export class Sidebar {
  constructor(host, store, app) {
    this.host = host;
    this.store = store;
    this.app = app;
    this.tab = 'palette';
    this.provider = 'aws';
    this.query = '';
    this.collapsedDirs = new Set();
    host.innerHTML = `
      <nav class="side-tabs" role="tablist">
        <button data-tab="files" role="tab">${iconSvg('folder', 15)}<span>Files</span></button>
        <button data-tab="palette" role="tab">${iconSvg('palette', 15)}<span>Resources</span></button>
        <button data-tab="layers" role="tab">${iconSvg('layers', 15)}<span>Layers</span></button>
      </nav>
      <div class="side-body"></div>`;
    this.body = host.querySelector('.side-body');
    host.querySelectorAll('.side-tabs button').forEach((b) => b.addEventListener('click', () => { this.tab = b.dataset.tab; this.render(); }));
    this.render();
  }

  render() {
    this.host.querySelectorAll('.side-tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === this.tab));
    if (this.tab === 'files') this.renderFiles();
    else if (this.tab === 'palette') this.renderPalette();
    else this.renderLayers();
  }

  // ---------------------------------------------------------------- files
  renderFiles() {
    const { store } = this;
    const paths = Object.keys(store.code).sort((a, b) => dirOf(a).localeCompare(dirOf(b)) || a.localeCompare(b));
    const dirty = new Set(store.dirtyFiles);
    const byDir = new Map();
    for (const p of paths) {
      const d = dirOf(p);
      if (!byDir.has(d)) byDir.set(d, []);
      byDir.get(d).push(p);
    }
    const counts = {};
    for (const n of store.model.nodes.values()) counts[n.file] = (counts[n.file] || 0) + 1;
    const active = this.app.editor.active;
    let html = `<div class="side-section-head"><span>${esc(store.project?.name || 'No project')}</span>
      <button class="icon-btn" data-act="new-file" title="New file">${iconSvg('plus', 15)}</button></div>`;
    if (!paths.length) html += '<p class="side-empty">Open a folder, zip or sample to begin.</p>';
    for (const [d, list] of byDir) {
      const collapsed = this.collapsedDirs.has(d);
      html += `<div class="tree-dir${collapsed ? ' collapsed' : ''}">
        <button class="tree-dir-head" data-dir="${esc(d)}">${iconSvg('chevronDown', 13)}${iconSvg(collapsed ? 'folder' : 'folderOpen', 15)}<span>${esc(d || '/')}</span></button>
        <div class="tree-files">${list.map((p) => `
          <button class="tree-file${p === active ? ' active' : ''}" data-path="${esc(p)}">
            ${iconSvg('file', 14)}<span>${esc(p.split('/').pop())}</span>
            ${dirty.has(p) ? '<i class="dirty" title="Unsaved changes"></i>' : ''}
            ${counts[p] ? `<em>${counts[p]}</em>` : ''}
          </button>`).join('')}</div></div>`;
    }
    this.body.innerHTML = html;
    this.body.querySelector('[data-act=new-file]').addEventListener('click', () => this.newFile());
    this.body.querySelectorAll('.tree-dir-head').forEach((b) => b.addEventListener('click', () => {
      const d = b.dataset.dir;
      if (this.collapsedDirs.has(d)) this.collapsedDirs.delete(d); else this.collapsedDirs.add(d);
      this.renderFiles();
    }));
    this.body.querySelectorAll('.tree-file').forEach((b) => {
      b.addEventListener('click', () => { this.app.showCode(); this.app.editor.openFile(b.dataset.path, { focus: true }); this.renderFiles(); });
      b.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const p = b.dataset.path;
        showMenu(e.clientX, e.clientY, [
          { label: 'Open', icon: 'file', action: () => this.app.editor.openFile(p) },
          { label: 'Show only this folder', icon: 'target', action: () => this.app.setScope(dirOf(p)) },
          '-',
          { label: 'Delete file', icon: 'trash', danger: true, action: () => this.deleteFile(p) },
        ]);
      });
    });
  }

  async newFile() {
    const dirs = [...new Set(Object.keys(this.store.code).map(dirOf))];
    const base = this.store.scope !== '*' ? this.store.scope : dirs[0] || '';
    const name = await prompt({
      title: 'New Terraform file', label: 'Path (relative to the project)', value: base ? `${base}/new.tf` : 'new.tf',
      validate: (v) => (!/\.tf$/.test(v) ? 'File name must end in .tf' : v in this.store.code ? 'File already exists' : null),
    });
    if (!name) return;
    this.store.snapshot();
    this.store.code = { ...this.store.code, [name]: '' };
    this.store.refreshDiagram({ quiet: true });
    this.store.emit('code', { all: true });
    this.app.editor.openFile(name, { focus: true });
  }

  async deleteFile(p) {
    const n = [...this.store.model.nodes.values()].filter((x) => x.file === p).length;
    const ok = await confirmDialog({ title: `Delete ${p}?`, message: n ? `It defines ${n} resource(s). They will disappear from the diagram.` : 'The file is empty of resources.', okLabel: 'Delete', danger: true });
    if (!ok) return;
    this.store.snapshot();
    const next = { ...this.store.code };
    delete next[p];
    this.store.code = next;
    this.store.refreshDiagram({ quiet: true });
    this.store.emit('code', { all: true });
  }

  // ---------------------------------------------------------------- palette
  renderPalette() {
    const q = this.query.toLowerCase();
    const items = PALETTE[this.provider].filter(([type, label]) => !q || type.includes(q) || label.toLowerCase().includes(q));
    const groups = new Map();
    for (const [type, label] of items) {
      const cat = categoryOf(type, 'resource');
      if (!groups.has(cat)) groups.set(cat, []);
      groups.get(cat).push([type, label]);
    }
    const order = Object.keys(CATEGORIES);
    const sorted = [...groups].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
    this.body.innerHTML = `
      <div class="seg prov-seg">${['aws', 'google', 'azurerm'].map((p) => `<button data-prov="${p}" class="${p === this.provider ? 'active' : ''}" style="--prov:${PROVIDERS[p].color}"><i></i>${{ aws: 'AWS', google: 'GCP', azurerm: 'Azure' }[p]}</button>`).join('')}</div>
      <label class="search">${iconSvg('search', 14)}<input type="search" placeholder="Search resources…" value="${esc(this.query)}"></label>
      <p class="hint">Drag onto the diagram, or click to add. Drop into a VPC, subnet or resource group to place it there.</p>
      <div class="palette">${sorted.map(([cat, list]) => `
        <div class="pal-group"><h4 style="--cat:${CATEGORIES[cat].color}">${CATEGORIES[cat].label}</h4>
        ${list.map(([type, label]) => `
          <button class="pal-item" draggable="true" data-type="${type}" title="${type}" style="--cat:${CATEGORIES[cat].color}">
            <span class="pal-ico"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${RESOURCE_ICONS[resourceIconName(type, cat, 'resource')]}</svg></span>
            <span class="pal-text"><b>${esc(label)}</b><small>${type}</small></span>
          </button>`).join('')}</div>`).join('') || '<p class="side-empty">No matches.</p>'}</div>`;
    this.body.querySelectorAll('[data-prov]').forEach((b) => b.addEventListener('click', () => { this.provider = b.dataset.prov; this.renderPalette(); }));
    const input = this.body.querySelector('input');
    input.addEventListener('input', () => {
      this.query = input.value;
      const pos = input.selectionStart;
      this.renderPalette();
      const i2 = this.body.querySelector('input');
      i2.focus();
      i2.setSelectionRange(pos, pos);
    });
    this.body.querySelectorAll('.pal-item').forEach((b) => {
      b.addEventListener('dragstart', (e) => {
        e.dataTransfer.setData('application/x-infraz-type', b.dataset.type);
        e.dataTransfer.effectAllowed = 'copy';
      });
      b.addEventListener('click', () => this.app.addResource(b.dataset.type));
    });
  }

  // ---------------------------------------------------------------- layers
  renderLayers() {
    const { store } = this;
    const counts = {};
    for (const n of store.model.nodes.values()) {
      if (store.scope !== '*' && n.dir !== store.scope) continue;
      const l = store.layerOf(n).id;
      counts[l] = (counts[l] || 0) + 1;
    }
    const layers = store.meta.layers;
    this.body.innerHTML = `
      <div class="side-section-head"><span>Layers</span>
        <button class="icon-btn" data-act="add" title="Add layer">${iconSvg('plus', 15)}</button></div>
      <p class="hint">Each resource sits on a layer, by category unless you move it. Hide or lock layers to focus. Right-click a resource to move it to another layer.</p>
      <div class="layers">${layers.map((l) => `
        <div class="layer${l.visible === false ? ' hidden-layer' : ''}" data-id="${esc(l.id)}">
          <label class="swatch-pick" title="Color"><i style="background:${esc(l.color)}"></i><input type="color" value="${esc(l.color)}"></label>
          <button class="layer-name" title="Click to select its resources, double-click to rename">${esc(l.name)}</button>
          <em>${counts[l.id] || 0}</em>
          <button class="icon-btn sm" data-act="vis" title="${l.visible === false ? 'Show' : 'Hide'}">${iconSvg(l.visible === false ? 'eyeOff' : 'eye', 15)}</button>
          <button class="icon-btn sm${l.locked ? ' on' : ''}" data-act="lock" title="${l.locked ? 'Unlock' : 'Lock'}">${iconSvg(l.locked ? 'lock' : 'unlock', 15)}</button>
          ${l.custom ? `<button class="icon-btn sm" data-act="del" title="Delete layer">${iconSvg('trash', 14)}</button>` : '<span class="sm-spacer"></span>'}
        </div>`).join('') || '<p class="side-empty">Layers appear when resources are loaded.</p>'}</div>
      <div class="layer-actions">
        <button class="btn ghost sm" data-act="show-all">${iconSvg('eye', 14)} Show all</button>
        <button class="btn ghost sm" data-act="relayout">${iconSvg('wand', 14)} Arrange by layer</button>
      </div>`;
    this.body.querySelector('[data-act=add]').addEventListener('click', () => this.addLayer());
    this.body.querySelector('[data-act=show-all]').addEventListener('click', () => store.updateLayers((m) => m.layers.forEach((l) => { l.visible = true; })));
    this.body.querySelector('[data-act=relayout]').addEventListener('click', () => store.autoLayout());
    this.body.querySelectorAll('.layer').forEach((row) => {
      const id = row.dataset.id;
      const layer = () => store.meta.layers.find((l) => l.id === id);
      row.querySelector('[data-act=vis]').addEventListener('click', () => store.updateLayers(() => { layer().visible = layer().visible === false; }));
      row.querySelector('[data-act=lock]').addEventListener('click', () => store.updateLayers(() => { layer().locked = !layer().locked; }));
      row.querySelector('[data-act=del]')?.addEventListener('click', () => store.updateLayers((m) => {
        m.layers = m.layers.filter((l) => l.id !== id);
        for (const [k, v] of Object.entries(m.nodeLayer)) if (v === id) delete m.nodeLayer[k];
      }));
      row.querySelector('input[type=color]').addEventListener('change', (e) => store.updateLayers(() => { layer().color = e.target.value; }));
      const name = row.querySelector('.layer-name');
      name.addEventListener('click', () => {
        const ids = [...store.model.nodes.values()].filter((n) => store.layerOf(n).id === id && store.isVisible(n)).map((n) => n.id);
        store.select(ids);
      });
      name.addEventListener('dblclick', async () => {
        const v = await prompt({ title: 'Rename layer', value: layer().name, validate: (x) => (!x ? 'Name required' : null) });
        if (v) store.updateLayers(() => { layer().name = v; });
      });
    });
  }

  async addLayer() {
    const name = await prompt({ title: 'New layer', label: 'Name', placeholder: 'e.g. Public tier', validate: (v) => (!v ? 'Name required' : null) });
    if (!name) return;
    const id = this.store.addLayer(name);
    if (this.store.selection.size) this.store.assignLayer([...this.store.selection], id);
  }
}
