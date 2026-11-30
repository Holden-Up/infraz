// Right panel: properties of the selected resource / connection, or a
// project overview when nothing is selected.
import { iconSvg, RESOURCE_ICONS, resourceIconName } from './icons.js';
import { PROVIDERS, CATEGORIES, typeLabel } from '../catalog.js';
import { dirOf } from '../hcl/model.js';
import { esc, prompt, confirmDialog } from './widgets.js';

export class Inspector {
  constructor(host, store, app) {
    this.host = host;
    this.store = store;
    this.app = app;
  }

  render() {
    const { store } = this;
    if (store.selectedEdge) return this.renderEdge(store.model.edges.find((e) => e.id === store.selectedEdge));
    if (store.selection.size === 1) return this.renderNode(store.model.nodes.get([...store.selection][0]));
    if (store.selection.size > 1) return this.renderMulti();
    return this.renderOverview();
  }

  head(title, subtitle, iconHtml, color) {
    return `<header class="insp-head" style="--cat:${color}">
      <span class="insp-icon">${iconHtml}</span>
      <div><h2>${esc(title)}</h2><p>${esc(subtitle)}</p></div>
      <button class="icon-btn" data-act="close" title="Close panel">${iconSvg('x', 15)}</button></header>`;
  }

  wireClose() {
    this.host.querySelector('[data-act=close]')?.addEventListener('click', () => this.app.toggleInspector(false));
  }

  // ---------------------------------------------------------------- overview
  renderOverview() {
    const { model, project } = this.store;
    const nodes = [...model.nodes.values()].filter((n) => this.store.scope === '*' || n.dir === this.store.scope);
    const byProv = {}, byCat = {};
    for (const n of nodes) {
      byProv[n.provider] = (byProv[n.provider] || 0) + 1;
      byCat[n.category] = (byCat[n.category] || 0) + 1;
    }
    const total = nodes.length || 1;
    const dirs = [...model.dirs.values()];
    this.host.innerHTML = `
      ${this.head(project?.name || 'Infraz', 'Project overview', iconSvg('logo', 20), '#7c8cff')}
      <div class="insp-body">
        <div class="stats">
          <div><b>${nodes.length}</b><span>resources</span></div>
          <div><b>${model.edges.filter((e) => nodes.some((n) => n.id === e.from)).length}</b><span>connections</span></div>
          <div><b>${Object.keys(this.store.code).length}</b><span>files</span></div>
        </div>
        ${nodes.length ? `<section><h3>Providers</h3>
          <div class="bar">${Object.entries(byProv).map(([p, c]) => `<i style="flex:${c};background:${PROVIDERS[p].color}" title="${PROVIDERS[p].label}: ${c}"></i>`).join('')}</div>
          <ul class="legend">${Object.entries(byProv).map(([p, c]) => `<li><i style="background:${PROVIDERS[p].color}"></i>${PROVIDERS[p].label}<em>${c}</em></li>`).join('')}</ul></section>
        <section><h3>Categories</h3><ul class="cat-list">${Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([c, n]) => `
          <li style="--cat:${CATEGORIES[c].color}"><span>${CATEGORIES[c].label}</span><i style="width:${Math.max(4, (n / total) * 100)}%"></i><em>${n}</em></li>`).join('')}</ul></section>` : ''}
        ${dirs.length > 1 ? `<section><h3>Folders</h3><ul class="dir-list">${dirs.map((d) => `
          <li><button data-scope="${esc(d.dir)}">${iconSvg('folder', 14)}<span>${esc(d.dir || '/ (root)')}</span><em>${d.nodes.length}</em></button></li>`).join('')}</ul></section>` : ''}
        ${model.errors.length ? `<section><h3 class="warn-title">${iconSvg('warn', 14)} Problems</h3><ul class="problems">${model.errors.slice(0, 30).map((e) => `
          <li><button data-file="${esc(e.file)}" data-line="${e.line}"><code>${esc(e.file)}:${e.line}</code><span>${esc(e.message)}</span></button></li>`).join('')}</ul></section>` : ''}
        <section class="tips"><h3>Tips</h3><ul>
          <li>Drag from the <b>●</b> handle on a card onto another card to connect them. Infraz writes the right argument, e.g. <code>subnet_id</code>.</li>
          <li>Drop a resource inside a VPC, subnet or resource group frame to place it there.</li>
          <li><kbd>Del</kbd> delete · <kbd>F2</kbd> rename · <kbd>F</kbd> fit · <kbd>L</kbd> auto-layout · <kbd>Ctrl Z</kbd> undo</li>
        </ul></section>
      </div>`;
    this.wireClose();
    this.host.querySelectorAll('[data-scope]').forEach((b) => b.addEventListener('click', () => this.app.setScope(b.dataset.scope)));
    this.host.querySelectorAll('[data-file]').forEach((b) => b.addEventListener('click', () => { this.app.showCode(); this.app.editor.revealLine(b.dataset.file, +b.dataset.line); }));
  }

  // ---------------------------------------------------------------- node
  renderNode(n) {
    if (!n) return this.renderOverview();
    const { store } = this;
    const cat = CATEGORIES[n.category] || CATEGORIES.other;
    const icon = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${RESOURCE_ICONS[resourceIconName(n.type, n.category, n.kind)]}</svg>`;
    const subtitle = n.kind === 'module' ? `Module · ${n.source}` : `${n.kind === 'data' ? 'Data source · ' : ''}${typeLabel(n.type)} · ${PROVIDERS[n.provider].label}`;
    const out = store.model.edges.filter((e) => e.from === n.id);
    const inc = store.model.edges.filter((e) => e.to === n.id);
    const filesInDir = Object.keys(store.draft).filter((p) => p.endsWith('.tf') && dirOf(p) === n.dir);
    const layer = store.layerOf(n);
    const pathCounts = {};
    for (const a of n.attrs) pathCounts[a.path] = (pathCounts[a.path] || 0) + 1;
    const parent = n.parent ? store.model.nodes.get(n.parent) : null;
    const nodeLabel = (id) => { const x = store.model.nodes.get(id); return x ? x.address : id.split('|')[1]; };

    this.host.innerHTML = `
      ${this.head(n.name, subtitle, icon, cat.color)}
      <div class="insp-body">
        <div class="field"><label for="insp-name">Name</label>
          <div class="inline"><input class="mono" id="insp-name" name="resource-name" autocomplete="off" data-f="name" value="${esc(n.name)}" spellcheck="false"><button class="btn sm" data-act="rename">Rename</button></div></div>
        <div class="field"><span class="label">Address</span><div class="addr"><code>${esc(n.address)}</code>
          <button class="icon-btn sm" data-act="copy" title="Copy address">${iconSvg('copy', 14)}</button></div></div>
        <div class="field two">
          <div><label for="insp-file">File</label><select id="insp-file" name="resource-file" data-f="file">${filesInDir.map((p) => `<option ${p === n.file ? 'selected' : ''} value="${esc(p)}">${esc(p.split('/').pop())}</option>`).join('')}</select></div>
          <div><label for="insp-layer">Layer</label><select id="insp-layer" name="resource-layer" data-f="layer">${store.meta.layers.map((l) => `<option value="${esc(l.id)}" ${l.id === layer.id ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></div>
        </div>
        ${parent ? `<div class="field"><span class="label">Inside</span><button class="chip" data-goto="${esc(parent.id)}">${iconSvg('group', 13)}${esc(parent.address)}</button></div>` : ''}
        <div class="row-actions">
          <button class="btn sm" data-act="reveal">${iconSvg('code', 14)} Show code <span class="muted">${esc(n.file.split('/').pop())}:${n.line}</span></button>
          ${n.moduleDir ? `<button class="btn sm" data-act="module">${iconSvg('folderOpen', 14)} Open module</button>` : ''}
        </div>

        <section><h3>Arguments <span class="muted">${n.attrs.length}</span></h3>
          <div class="attrs">${n.attrs.map((a, i) => {
            const ro = pathCounts[a.path] > 1 || a.value.includes('\n');
            return `<div class="attr${ro ? ' ro' : ''}" data-i="${i}">
              <span class="k" title="${esc(a.path)}">${esc(a.path)}</span>
              ${ro ? `<code class="v" title="Edit multi-line or repeated arguments in the code">${esc(a.value.split('\n')[0])}${a.value.includes('\n') ? ' …' : ''}</code>`
                : `<input class="v mono" name="arg-${esc(a.path)}" autocomplete="off" value="${esc(a.value)}" spellcheck="false">`}
              ${ro ? '' : `<button class="icon-btn sm" data-del="${i}" title="Remove argument">${iconSvg('trash', 13)}</button>`}
            </div>`;
          }).join('')}</div>
          <form class="add-attr"><input name="k" class="mono" placeholder="argument" spellcheck="false"><span>=</span><input name="v" class="mono" placeholder='"value"' spellcheck="false"><button class="icon-btn" title="Add argument">${iconSvg('plus', 15)}</button></form>
        </section>

        <section><h3>Connections</h3>
          ${out.length || inc.length ? '' : '<p class="muted small">None yet. Drag from the ● handle on the card to another resource.</p>'}
          <ul class="conns">
            ${out.map((e) => `<li><span class="dir out">→</span><button class="link" data-goto="${esc(e.to)}">${esc(nodeLabel(e.to))}</button><code>${esc(e.attr)}</code>
              <button class="icon-btn sm" data-unlink="${esc(e.id)}" title="Remove connection">${iconSvg('unlink', 14)}</button></li>`).join('')}
            ${inc.map((e) => `<li><span class="dir in">←</span><button class="link" data-goto="${esc(e.from)}">${esc(nodeLabel(e.from))}</button><code>${esc(e.attr)}</code>
              <button class="icon-btn sm" data-unlink="${esc(e.id)}" title="Remove connection">${iconSvg('unlink', 14)}</button></li>`).join('')}
          </ul>
        </section>

        <div class="danger-zone">
          <button class="btn sm" data-act="dup">${iconSvg('copy', 14)} Duplicate</button>
          <button class="btn sm danger" data-act="delete">${iconSvg('trash', 14)} Delete</button>
        </div>
      </div>`;
    this.wireClose();
    const $ = (s) => this.host.querySelector(s);
    const doRename = () => {
      const v = $('[data-f=name]').value.trim();
      if (v && v !== n.name) store.dispatch({ t: 'rename', id: n.id, name: v });
    };
    $('[data-act=rename]').addEventListener('click', doRename);
    $('[data-f=name]').addEventListener('keydown', (e) => { if (e.key === 'Enter') doRename(); });
    $('[data-act=copy]').addEventListener('click', () => { navigator.clipboard?.writeText(n.address); store.toast('Address copied'); });
    $('[data-f=file]').addEventListener('change', (e) => store.dispatch({ t: 'move', id: n.id, toPath: e.target.value }));
    $('[data-f=layer]').addEventListener('change', (e) => store.assignLayer([n.id], e.target.value));
    $('[data-act=reveal]').addEventListener('click', () => { this.app.showCode(); this.app.editor.reveal(n); });
    $('[data-act=module]')?.addEventListener('click', () => this.app.setScope(n.moduleDir));
    $('[data-act=dup]').addEventListener('click', () => this.app.duplicate(n.id));
    $('[data-act=delete]').addEventListener('click', () => this.app.deleteSelection());
    this.host.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => { store.select(b.dataset.goto); this.app.canvas.center(b.dataset.goto); }));
    this.host.querySelectorAll('[data-unlink]').forEach((b) => b.addEventListener('click', () => {
      const e = store.model.edges.find((x) => x.id === b.dataset.unlink);
      if (e) store.dispatch({ t: 'disconnect', from: e.from, to: e.to, attr: e.attr });
    }));
    this.host.querySelectorAll('.attr input.v').forEach((inp) => {
      const a = n.attrs[+inp.closest('.attr').dataset.i];
      const commit = () => { if (inp.value.trim() && inp.value !== a.value) store.dispatch({ t: 'setAttr', id: n.id, path: a.path, value: inp.value.trim() }); };
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') { inp.value = a.value; inp.blur(); } });
      inp.addEventListener('change', commit);
    });
    this.host.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => store.dispatch({ t: 'removeAttr', id: n.id, path: n.attrs[+b.dataset.del].path })));
    $('.add-attr').addEventListener('submit', (e) => {
      e.preventDefault();
      const k = e.target.k.value.trim(), v = e.target.v.value.trim();
      if (!/^[A-Za-z_][\w.-]*$/.test(k)) return store.toast('Enter an argument name', 'error');
      if (!v) return store.toast('Enter a value (HCL expression, e.g. "text", 3, true, var.x)', 'error');
      store.dispatch({ t: 'setAttr', id: n.id, path: k, value: v });
    });
  }

  // ---------------------------------------------------------------- edge
  renderEdge(e) {
    if (!e) return this.renderOverview();
    const { store } = this;
    const from = store.model.nodes.get(e.from), to = store.model.nodes.get(e.to);
    this.host.innerHTML = `
      ${this.head('Connection', e.attr === 'depends_on' ? 'Explicit dependency' : 'Reference', iconSvg('link', 20), '#7c8cff')}
      <div class="insp-body">
        <div class="conn-card">
          <button class="chip" data-goto="${esc(from.id)}">${esc(from.address)}</button>
          <div class="conn-arrow"><code>${esc(e.attr)}</code>${iconSvg('chevronDown', 16)}</div>
          <button class="chip" data-goto="${esc(to.id)}">${esc(to.address)}</button>
        </div>
        <p class="muted small">${esc(from.address)} references ${esc(to.address)} in <code>${esc(e.attr)}</code>, so Terraform creates ${esc(to.name)} first.</p>
        <div class="row-actions">
          <button class="btn sm" data-act="reveal">${iconSvg('code', 14)} Show code</button>
          <button class="btn sm danger" data-act="remove">${iconSvg('unlink', 14)} Remove connection</button>
        </div>
      </div>`;
    this.wireClose();
    this.host.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => store.select(b.dataset.goto)));
    this.host.querySelector('[data-act=reveal]').addEventListener('click', () => { this.app.showCode(); this.app.editor.reveal(from); });
    this.host.querySelector('[data-act=remove]').addEventListener('click', () => store.dispatch({ t: 'disconnect', from: e.from, to: e.to, attr: e.attr }));
  }

  // ---------------------------------------------------------------- multi
  renderMulti() {
    const { store } = this;
    const ids = [...store.selection];
    this.host.innerHTML = `
      ${this.head(`${ids.length} selected`, 'Multiple resources', iconSvg('grid', 20), '#7c8cff')}
      <div class="insp-body">
        <div class="field"><label for="insp-sel-layer">Move to layer</label>
          <select id="insp-sel-layer" name="selection-layer" data-f="layer"><option value="">Choose a layer…</option>${store.meta.layers.map((l) => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('')}</select></div>
        <button class="btn sm" data-act="new-layer">${iconSvg('layers', 14)} New layer from selection</button>
        <ul class="multi-list">${ids.slice(0, 50).map((id) => `<li><button class="link" data-goto="${esc(id)}">${esc(store.model.nodes.get(id)?.address || id)}</button></li>`).join('')}</ul>
        <div class="danger-zone"><button class="btn sm danger" data-act="delete">${iconSvg('trash', 14)} Delete ${ids.length} resources</button></div>
      </div>`;
    this.wireClose();
    this.host.querySelector('[data-f=layer]').addEventListener('change', (e) => e.target.value && store.assignLayer(ids, e.target.value));
    this.host.querySelector('[data-act=new-layer]').addEventListener('click', async () => {
      const name = await prompt({ title: 'New layer', label: 'Name', validate: (v) => (!v ? 'Name required' : null) });
      if (name) { const id = store.addLayer(name); store.assignLayer(ids, id); }
    });
    this.host.querySelector('[data-act=delete]').addEventListener('click', () => this.app.deleteSelection());
    this.host.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => store.select(b.dataset.goto)));
  }
}

export { confirmDialog };
