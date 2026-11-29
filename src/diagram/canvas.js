// SVG diagram: pan/zoom, nodes, container frames, edges, drag, connect.
import { NODE_W, NODE_H } from './layout.js';
import { PROVIDERS, CATEGORIES, CONTAINERS, findRule, typeLabel } from '../catalog.js';
import { RESOURCE_ICONS, resourceIconName } from '../ui/icons.js';
import { descendants, splitId } from '../hcl/model.js';

const SVGNS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}, parent) => {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) e.setAttribute(k, v);
  if (parent) parent.append(e);
  return e;
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const truncate = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

export class Canvas {
  constructor(host, store, hooks) {
    this.host = host;
    this.store = store;
    this.hooks = hooks; // {onContextMenu, onRename, onDropType}
    this.view = { x: 40, y: 40, k: 1 };
    this.opts = { containment: false, labels: true };
    this.svg = el('svg', { class: 'canvas', tabindex: 0 });
    host.append(this.svg);
    const defs = el('defs', {}, this.svg);
    defs.innerHTML = `
      <pattern id="grid-dots" width="24" height="24" patternUnits="userSpaceOnUse">
        <circle cx="1" cy="1" r="1" class="grid-dot"/>
      </pattern>
      <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
        <path d="M0 0L10 5L0 10z" class="arrow-head"/>
      </marker>
      <marker id="arrow-sel" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
        <path d="M0 0L10 5L0 10z" class="arrow-head sel"/>
      </marker>
      <filter id="shadow" x="-20%" y="-20%" width="140%" height="160%">
        <feDropShadow dx="0" dy="2" stdDeviation="3" flood-opacity="0.18"/>
      </filter>`;
    this.bg = el('rect', { class: 'grid-bg', width: '100%', height: '100%', fill: 'url(#grid-dots)' }, this.svg);
    this.vp = el('g', { class: 'viewport' }, this.svg);
    this.gDirs = el('g', { class: 'dir-frames' }, this.vp);
    this.gFrames = el('g', { class: 'frames' }, this.vp);
    this.gEdges = el('g', { class: 'edges' }, this.vp);
    this.gNodes = el('g', { class: 'nodes' }, this.vp);
    this.gOverlay = el('g', { class: 'overlay' }, this.vp);
    this.nodeEls = new Map();
    this.edgeEls = new Map();
    this.bindEvents();
    this.applyView();
    // Fit once the canvas gets a real size (e.g. after the panel layout settles).
    let lastW = 0;
    new ResizeObserver(([e]) => {
      const w = e.contentRect.width;
      if (!lastW && w && this.store.model.nodes.size) this.fit();
      lastW = w;
    }).observe(host);
  }

  // ---------------------------------------------------------------- geometry
  toWorld(cx, cy) {
    const r = this.svg.getBoundingClientRect();
    return { x: (cx - r.left - this.view.x) / this.view.k, y: (cy - r.top - this.view.y) / this.view.k };
  }

  applyView() {
    const { x, y, k } = this.view;
    this.vp.setAttribute('transform', `translate(${x},${y}) scale(${k})`);
    const g = this.svg.querySelector('#grid-dots');
    g.setAttribute('patternTransform', `translate(${x},${y}) scale(${k})`);
    this.svg.classList.toggle('zoomed-out', k < 0.55);
    this.hooks.onView?.(this.view);
  }

  zoomAt(factor, cx, cy) {
    const r = this.svg.getBoundingClientRect();
    cx ??= r.left + r.width / 2; cy ??= r.top + r.height / 2;
    const k = Math.min(2.5, Math.max(0.12, this.view.k * factor));
    const px = cx - r.left, py = cy - r.top;
    this.view.x = px - ((px - this.view.x) * k) / this.view.k;
    this.view.y = py - ((py - this.view.y) * k) / this.view.k;
    this.view.k = k;
    this.applyView();
  }

  fit(ids) {
    const pos = this.store.meta.positions;
    const list = (ids || this.store.visibleIds()).filter((id) => pos[id]);
    const r = this.svg.getBoundingClientRect();
    if (!list.length || !r.width) return;
    const rects = list.map((id) => rectOf(pos[id]));
    if (!ids) for (const r of this.frameRects?.values() || []) rects.push(r);
    const b = bbox(rects);
    const pad = ids ? 80 : 40;
    const k = Math.min(1.25, Math.max(0.12, Math.min((r.width - pad * 2) / b.w, (r.height - pad * 2) / b.h)));
    this.view = { k, x: (r.width - b.w * k) / 2 - b.x * k, y: (r.height - b.h * k) / 2 - b.y * k };
    this.applyView();
  }

  center(id) {
    const p = this.store.meta.positions[id];
    if (!p) return;
    const r = this.svg.getBoundingClientRect();
    const k = Math.max(this.view.k, 0.8);
    this.view = { k, x: r.width / 2 - (p.x + NODE_W / 2) * k, y: r.height / 2 - (p.y + NODE_H / 2) * k };
    this.applyView();
  }

  /** Pan so the node is on screen, if it is not already. */
  ensureVisible(id) {
    const p = this.store.meta.positions[id];
    if (!p || !this.nodeEls.has(id)) return;
    const r = this.svg.getBoundingClientRect();
    const { x, y, k } = this.view;
    const sx = p.x * k + x, sy = p.y * k + y;
    if (sx < 0 || sy < 0 || sx + NODE_W * k > r.width || sy + NODE_H * k > r.height) this.center(id);
  }

  // ---------------------------------------------------------------- render
  render() {
    const { model, meta } = this.store;
    this.visible = new Set(this.store.visibleIds());
    this.gNodes.replaceChildren();
    this.gEdges.replaceChildren();
    this.nodeEls.clear();
    this.edgeEls.clear();
    for (const id of this.visible) this.renderNode(model.nodes.get(id), meta.positions[id]);
    for (const e of model.edges) {
      if (!this.visible.has(e.from) || !this.visible.has(e.to)) continue;
      if (!this.opts.containment && this.isContainmentEdge(e)) continue;
      this.renderEdge(e);
    }
    this.renderFrames();
    this.updateSelection();
  }

  isContainmentEdge(e) {
    const { nodes } = this.store.model;
    const to = nodes.get(e.to);
    if (!to?.container || !CONTAINERS[to.type].includes(e.attr)) return false;
    let p = nodes.get(e.from)?.parent;
    while (p) { if (p === e.to) return true; p = nodes.get(p)?.parent; }
    return false;
  }

  renderNode(n, p) {
    const layer = this.store.layerOf(n);
    const cat = CATEGORIES[n.category] || CATEGORIES.other;
    const prov = PROVIDERS[n.provider];
    const g = el('g', { class: `node kind-${n.kind}${n.container ? ' container' : ''}${layer.locked ? ' locked' : ''}`, 'data-id': n.id, transform: `translate(${p.x},${p.y})` }, this.gNodes);
    g.style.setProperty('--cat', cat.color);
    g.style.setProperty('--prov', prov.color);
    g.style.setProperty('--layer', layer.color);
    el('rect', { class: 'card', width: NODE_W, height: NODE_H, rx: 12, filter: 'url(#shadow)' }, g);
    el('rect', { class: 'layer-bar', x: 0, y: 12, width: 3.5, height: NODE_H - 24, rx: 1.75 }, g);
    el('rect', { class: 'icon-tile', x: 12, y: 11, width: 36, height: 36, rx: 9 }, g);
    const ic = el('g', { class: 'icon', transform: 'translate(18,17)' }, g);
    ic.innerHTML = `<g transform="scale(1)" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${RESOURCE_ICONS[resourceIconName(n.type, n.category, n.kind)] || RESOURCE_ICONS.cube}</g>`;
    const title = n.kind === 'module' ? n.name : n.name;
    el('text', { class: 'name', x: 58, y: 25 }, g).textContent = truncate(title, 21);
    const sub = n.kind === 'module' ? `module · ${n.source || ''}` : `${n.kind === 'data' ? 'data · ' : ''}${typeLabel(n.type)}`;
    el('text', { class: 'type', x: 58, y: 42 }, g).textContent = truncate(sub, 27);
    el('circle', { class: 'prov-dot', cx: NODE_W - 14, cy: 14, r: 4 }, g);
    if (n.count) {
      const b = el('g', { class: 'badge', transform: `translate(${NODE_W - 40},${NODE_H - 22})` }, g);
      el('rect', { width: 30, height: 15, rx: 7.5 }, b);
      el('text', { x: 15, y: 11 }, b).textContent = n.count === 'count' ? '×n' : '∀';
    }
    el('circle', { class: 'port', cx: NODE_W, cy: NODE_H / 2, r: 6.5 }, g);
    const t = el('title', {}, g);
    t.textContent = `${n.address}\n${n.file}:${n.line}`;
    this.nodeEls.set(n.id, g);
  }

  edgePath(e) {
    const pos = this.store.meta.positions;
    const a = pos[e.from], b = pos[e.to];
    if (!a || !b) return null;
    const ac = { x: a.x + NODE_W / 2, y: a.y + NODE_H / 2 }, bc = { x: b.x + NODE_W / 2, y: b.y + NODE_H / 2 };
    const dx = bc.x - ac.x, dy = bc.y - ac.y;
    let s, t, c1, c2;
    if (Math.abs(dx) > Math.abs(dy) * 1.2 || Math.abs(dx) > NODE_W) {
      const dir = Math.sign(dx) || 1;
      s = { x: ac.x + (dir * NODE_W) / 2, y: ac.y };
      t = { x: bc.x - (dir * NODE_W) / 2, y: bc.y };
      const k = Math.max(40, Math.abs(t.x - s.x) / 2);
      c1 = { x: s.x + dir * k, y: s.y }; c2 = { x: t.x - dir * k, y: t.y };
    } else {
      const dir = Math.sign(dy) || 1;
      s = { x: ac.x, y: ac.y + (dir * NODE_H) / 2 };
      t = { x: bc.x, y: bc.y - (dir * NODE_H) / 2 };
      const k = Math.max(30, Math.abs(t.y - s.y) / 2);
      c1 = { x: s.x, y: s.y + dir * k }; c2 = { x: t.x, y: t.y - dir * k };
    }
    const mid = cubicAt(s, c1, c2, t, 0.5);
    return { d: `M${s.x},${s.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${t.x},${t.y}`, mid };
  }

  renderEdge(e) {
    const p = this.edgePath(e);
    if (!p) return;
    const to = this.store.model.nodes.get(e.to);
    const g = el('g', { class: `edge${e.attr === 'depends_on' ? ' dep' : ''}`, 'data-id': e.id }, this.gEdges);
    g.style.setProperty('--cat', (CATEGORIES[to.category] || CATEGORIES.other).color);
    el('path', { class: 'hit', d: p.d }, g);
    el('path', { class: 'line', d: p.d, 'marker-end': 'url(#arrow)' }, g);
    const lbl = el('g', { class: 'label', transform: `translate(${p.mid.x},${p.mid.y})` }, g);
    const text = e.attr;
    const w = text.length * 6.4 + 14;
    el('rect', { x: -w / 2, y: -9, width: w, height: 18, rx: 9 }, lbl);
    el('text', { y: 4 }, lbl).textContent = text;
    this.edgeEls.set(e.id, g);
  }

  renderFrames() {
    const { model, meta } = this.store;
    this.gFrames.replaceChildren();
    this.gDirs.replaceChildren();
    const pos = meta.positions;
    const kids = new Map();
    for (const id of this.visible) {
      const n = model.nodes.get(id);
      if (n.parent && this.visible.has(n.parent)) {
        if (!kids.has(n.parent)) kids.set(n.parent, []);
        kids.get(n.parent).push(id);
      }
    }
    this.frameRects = new Map();
    const frameOf = (id) => {
      if (this.frameRects.has(id)) return this.frameRects.get(id);
      const parts = [rectOf(pos[id])];
      for (const k of kids.get(id) || []) parts.push(kids.has(k) ? frameOf(k) : rectOf(pos[k]));
      const b = bbox(parts);
      const r = { x: b.x - 20, y: b.y - 18, w: b.w + 40, h: b.h + 38 };
      this.frameRects.set(id, r);
      return r;
    };
    const depth = (id) => { let d = 0, p = model.nodes.get(id).parent; while (p) { d++; p = model.nodes.get(p)?.parent; } return d; };
    const containers = [...kids.keys()].sort((a, b) => depth(a) - depth(b));
    for (const id of containers) {
      const n = model.nodes.get(id);
      const r = frameOf(id);
      const g = el('g', { class: 'frame', 'data-id': id }, this.gFrames);
      g.style.setProperty('--prov', PROVIDERS[n.provider].color);
      g.style.setProperty('--cat', (CATEGORIES[n.category] || CATEGORIES.other).color);
      el('rect', { x: r.x, y: r.y, width: r.w, height: r.h, rx: 16 }, g);
    }
    // Folder (module) regions when several folders are visible.
    const dirs = new Map();
    for (const id of this.visible) {
      const n = model.nodes.get(id);
      if (!dirs.has(n.dir)) dirs.set(n.dir, []);
      dirs.get(n.dir).push(kids.has(id) ? frameOf(id) : rectOf(pos[id]));
    }
    if (dirs.size > 1) {
      for (const [d, rects] of dirs) {
        const b = bbox(rects);
        const g = el('g', { class: 'dir-frame' }, this.gDirs);
        el('rect', { x: b.x - 36, y: b.y - 64, width: b.w + 72, height: b.h + 100, rx: 22 }, g);
        el('text', { x: b.x - 16, y: b.y - 36 }, g).textContent = `📁 ${d || 'root'}`;
      }
    }
  }

  /** Cheap refresh while dragging. */
  updatePositions(ids) {
    const pos = this.store.meta.positions;
    for (const id of ids) {
      const g = this.nodeEls.get(id);
      if (g) g.setAttribute('transform', `translate(${pos[id].x},${pos[id].y})`);
    }
    const moved = new Set(ids);
    for (const e of this.store.model.edges) {
      if (!moved.has(e.from) && !moved.has(e.to)) continue;
      const g = this.edgeEls.get(e.id);
      if (!g) continue;
      const p = this.edgePath(e);
      g.querySelectorAll('path').forEach((x) => x.setAttribute('d', p.d));
      g.querySelector('.label').setAttribute('transform', `translate(${p.mid.x},${p.mid.y})`);
    }
    this.renderFrames();
  }

  updateSelection() {
    const { selection, selectedEdge, model } = this.store;
    const related = new Set();
    for (const e of model.edges) if (selection.has(e.from) || selection.has(e.to)) related.add(e.id);
    for (const [id, g] of this.nodeEls) g.classList.toggle('selected', selection.has(id));
    for (const [id, g] of this.edgeEls) {
      const on = id === selectedEdge || related.has(id);
      g.classList.toggle('selected', on);
      g.querySelector('.line').setAttribute('marker-end', on ? 'url(#arrow-sel)' : 'url(#arrow)');
    }
    this.svg.classList.toggle('has-selection', selection.size > 0 || !!selectedEdge);
  }

  highlight(ids) {
    const set = new Set(ids);
    for (const [id, g] of this.nodeEls) g.classList.toggle('match', set.has(id));
    this.svg.classList.toggle('searching', set.size > 0);
  }

  // ---------------------------------------------------------------- interaction
  bindEvents() {
    const svg = this.svg;
    svg.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      const wheel = ev.deltaMode === 1 || (ev.deltaMode === 0 && !ev.deltaX && Number.isInteger(ev.deltaY) && Math.abs(ev.deltaY) >= 40);
      if (ev.ctrlKey || ev.metaKey || wheel) {
        const dy = ev.deltaMode === 1 ? ev.deltaY * 33 : ev.deltaY;
        this.zoomAt(Math.exp(-dy * (ev.ctrlKey && !wheel ? 0.01 : 0.0015)), ev.clientX, ev.clientY);
      } else {
        this.view.x -= ev.deltaX;
        this.view.y -= ev.deltaY;
        this.applyView();
      }
    }, { passive: false });

    svg.addEventListener('pointerdown', (ev) => this.onPointerDown(ev));
    svg.addEventListener('dblclick', (ev) => {
      const node = ev.target.closest('.node');
      if (node) this.hooks.onRename?.(node.dataset.id);
      else if (ev.target === this.bg || ev.target === svg) this.fit();
    });
    svg.addEventListener('contextmenu', (ev) => {
      const node = ev.target.closest('.node');
      const edge = ev.target.closest('.edge');
      ev.preventDefault();
      if (node && !this.store.selection.has(node.dataset.id)) this.store.select(node.dataset.id);
      if (edge) this.store.selectEdge(edge.dataset.id);
      this.hooks.onContextMenu?.(ev, node?.dataset.id, edge?.dataset.id, this.toWorld(ev.clientX, ev.clientY));
    });
    svg.addEventListener('dragover', (ev) => {
      if ([...ev.dataTransfer.types].includes('application/x-infraz-type')) { ev.preventDefault(); ev.dataTransfer.dropEffect = 'copy'; }
    });
    svg.addEventListener('drop', (ev) => {
      const type = ev.dataTransfer.getData('application/x-infraz-type');
      if (!type) return;
      ev.preventDefault();
      ev.stopPropagation();
      const w = this.toWorld(ev.clientX, ev.clientY);
      const pos = { x: Math.round((w.x - NODE_W / 2) / 8) * 8, y: Math.round((w.y - NODE_H / 2) / 8) * 8 };
      this.hooks.onDropType?.(type, pos, this.frameAt(w.x, w.y));
    });
  }

  /** Deepest visible container frame at a world point. */
  frameAt(x, y, exclude = new Set()) {
    let best = null, bestArea = Infinity;
    for (const [id, r] of this.frameRects || []) {
      if (exclude.has(id)) continue;
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h && r.w * r.h < bestArea) { best = id; bestArea = r.w * r.h; }
    }
    return best;
  }

  onPointerDown(ev) {
    if (ev.button !== 0 && ev.button !== 1) return;
    this.svg.focus({ preventScroll: true });
    const port = ev.target.closest('.port');
    const nodeEl = ev.target.closest('.node');
    const edgeEl = ev.target.closest('.edge');
    if (ev.button === 1 || (!nodeEl && !edgeEl && !ev.shiftKey)) return this.startPan(ev);
    if (port && nodeEl) return this.startConnect(ev, nodeEl.dataset.id);
    if (nodeEl) return this.startDrag(ev, nodeEl.dataset.id);
    if (edgeEl) { this.store.selectEdge(edgeEl.dataset.id); return; }
    if (ev.shiftKey) return this.startMarquee(ev);
  }

  track(ev, move, up) {
    const target = this.svg;
    target.setPointerCapture(ev.pointerId);
    const onMove = (e) => move(e);
    const onUp = (e) => {
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onUp);
      target.removeEventListener('pointercancel', onUp);
      try { target.releasePointerCapture(ev.pointerId); } catch { /* already released */ }
      up(e);
    };
    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onUp);
  }

  startPan(ev) {
    const sx = ev.clientX, sy = ev.clientY, vx = this.view.x, vy = this.view.y;
    let moved = false;
    this.svg.classList.add('panning');
    this.track(ev, (e) => {
      if (Math.abs(e.clientX - sx) + Math.abs(e.clientY - sy) > 3) moved = true;
      this.view.x = vx + e.clientX - sx;
      this.view.y = vy + e.clientY - sy;
      this.applyView();
    }, () => {
      this.svg.classList.remove('panning');
      if (!moved) this.store.clearSelection();
    });
  }

  startDrag(ev, id) {
    const { store } = this;
    const additive = ev.shiftKey || ev.metaKey || ev.ctrlKey;
    if (additive) { store.select(id, { additive: true }); return; }
    if (!store.selection.has(id)) store.select(id);
    // Move selection plus everything inside selected containers.
    const moving = new Set();
    for (const s of store.selection) {
      const n = store.model.nodes.get(s);
      if (!n || store.layerOf(n).locked) continue;
      moving.add(s);
      if (n.container) for (const d of descendants(store.model, s)) if (this.visible.has(d) && !store.layerOf(store.model.nodes.get(d)).locked) moving.add(d);
    }
    if (!moving.size) { store.toast('That layer is locked'); return; }
    const start = this.toWorld(ev.clientX, ev.clientY);
    const orig = {};
    for (const m of moving) orig[m] = { ...store.meta.positions[m] };
    let moved = false;
    this.track(ev, (e) => {
      const w = this.toWorld(e.clientX, e.clientY);
      let dx = w.x - start.x, dy = w.y - start.y;
      if (!moved && Math.abs(dx) + Math.abs(dy) < 3 / this.view.k) return;
      if (!moved) { moved = true; store.snapshot(); this.svg.classList.add('dragging'); }
      if (!e.altKey) { dx = Math.round(dx / 8) * 8; dy = Math.round(dy / 8) * 8; }
      for (const m of moving) store.meta.positions[m] = { x: orig[m].x + dx, y: orig[m].y + dy };
      this.updatePositions([...moving]);
    }, () => {
      this.svg.classList.remove('dragging');
      if (!moved) return;
      store.setPositions({}, { record: false });
      if (store.selection.size === 1) this.maybeReparent(id);
    });
  }

  /** Dropping a node inside a container frame connects it (e.g. instance -> subnet_id). */
  maybeReparent(id) {
    const { store } = this;
    const n = store.model.nodes.get(id);
    const p = store.meta.positions[id];
    const exclude = new Set([id, ...descendants(store.model, id)]);
    const target = this.frameAt(p.x + NODE_W / 2, p.y + NODE_H / 2, exclude);
    if (!target || target === n.parent) return;
    const c = store.model.nodes.get(target);
    if (c.dir !== n.dir) return;
    // Already inside a descendant of the target? nothing to do.
    let q = n.parent;
    while (q) { if (q === target) return; q = store.model.nodes.get(q)?.parent; }
    const rule = findRule(n.type, c.type);
    if (!rule || !CONTAINERS[c.type].includes(rule.attr)) return;
    store.dispatch({ t: 'connect', from: id, to: target });
  }

  startConnect(ev, from) {
    const a = this.store.meta.positions[from];
    const s = { x: a.x + NODE_W, y: a.y + NODE_H / 2 };
    const line = el('path', { class: 'connect-line' }, this.gOverlay);
    this.svg.classList.add('connecting');
    let over = null;
    this.track(ev, (e) => {
      const w = this.toWorld(e.clientX, e.clientY);
      const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.node');
      if (over && over !== hit) over.classList.remove('drop-target');
      over = hit && hit.dataset.id !== from ? hit : null;
      over?.classList.add('drop-target');
      const k = Math.max(40, Math.abs(w.x - s.x) / 2);
      line.setAttribute('d', `M${s.x},${s.y} C${s.x + k},${s.y} ${w.x - k},${w.y} ${w.x},${w.y}`);
    }, () => {
      line.remove();
      this.svg.classList.remove('connecting');
      over?.classList.remove('drop-target');
      if (over) this.store.dispatch({ t: 'connect', from, to: over.dataset.id });
    });
  }

  startMarquee(ev) {
    const s = this.toWorld(ev.clientX, ev.clientY);
    const r = el('rect', { class: 'marquee' }, this.gOverlay);
    let box = null;
    this.track(ev, (e) => {
      const w = this.toWorld(e.clientX, e.clientY);
      box = { x: Math.min(s.x, w.x), y: Math.min(s.y, w.y), w: Math.abs(w.x - s.x), h: Math.abs(w.y - s.y) };
      r.setAttribute('x', box.x); r.setAttribute('y', box.y); r.setAttribute('width', box.w); r.setAttribute('height', box.h);
    }, () => {
      r.remove();
      if (!box) return;
      const pos = this.store.meta.positions;
      const ids = [...this.visible].filter((id) => {
        const p = pos[id];
        return p.x >= box.x && p.y >= box.y && p.x + NODE_W <= box.x + box.w && p.y + NODE_H <= box.y + box.h;
      });
      this.store.select(ids, { additive: true });
    });
  }

  // ---------------------------------------------------------------- export
  toSVG() {
    const ids = [...this.visible];
    if (!ids.length) return null;
    const rects = ids.map((id) => rectOf(this.store.meta.positions[id]));
    for (const r of this.frameRects?.values() || []) rects.push(r);
    const b = bbox(rects);
    const pad = 80;
    const clone = this.svg.cloneNode(true);
    clone.querySelector('.viewport').setAttribute('transform', `translate(${-b.x + pad},${-b.y + pad})`);
    clone.querySelector('.grid-bg')?.remove();
    clone.querySelector('.overlay')?.remove();
    clone.setAttribute('xmlns', SVGNS);
    clone.setAttribute('width', b.w + pad * 2);
    clone.setAttribute('height', b.h + pad * 2);
    clone.setAttribute('viewBox', `0 0 ${b.w + pad * 2} ${b.h + pad * 2}`);
    const css = getComputedStyle(document.documentElement);
    const v = (n) => css.getPropertyValue(n).trim();
    const style = document.createElementNS(SVGNS, 'style');
    style.textContent = `
      svg{background:${v('--canvas')};font-family:${v('--font-ui')}}
      .card{fill:${v('--node-bg')};stroke:${v('--node-border')};stroke-width:1}
      .icon-tile{fill:color-mix(in srgb,var(--cat) 16%,transparent)} .icon{stroke:var(--cat)}
      .layer-bar{fill:var(--layer)} .prov-dot{fill:var(--prov)} .port,.hit{display:none}
      .name{fill:${v('--text')};font-size:13px;font-weight:600} .type{fill:${v('--text-muted')};font-size:11px}
      .edge .line{fill:none;stroke:${v('--edge')};stroke-width:1.6} .edge.dep .line{stroke-dasharray:5 4}
      .edge .label rect{fill:${v('--node-bg')};stroke:${v('--node-border')}} .edge .label text{fill:${v('--text-muted')};font-size:10.5px;text-anchor:middle;font-family:${v('--font-mono')}}
      .arrow-head{fill:${v('--edge')}} .frame rect{fill:color-mix(in srgb,var(--prov) 5%,transparent);stroke:color-mix(in srgb,var(--prov) 45%,transparent);stroke-dasharray:6 5}
      .dir-frame rect{fill:none;stroke:${v('--border')};stroke-dasharray:2 6} .dir-frame text{fill:${v('--text-muted')};font-size:14px;font-weight:600}
      .badge rect{fill:var(--cat)} .badge text{fill:#111;font-size:10px;text-anchor:middle;font-weight:700}`;
    clone.prepend(style);
    clone.querySelectorAll('.selected,.match').forEach((x) => x.classList.remove('selected', 'match'));
    return new XMLSerializer().serializeToString(clone);
  }
}

function rectOf(p) { return { x: p.x, y: p.y, w: NODE_W, h: NODE_H }; }
function bbox(rects) {
  const x = Math.min(...rects.map((r) => r.x)), y = Math.min(...rects.map((r) => r.y));
  const x2 = Math.max(...rects.map((r) => r.x + r.w)), y2 = Math.max(...rects.map((r) => r.y + r.h));
  return { x, y, w: x2 - x, h: y2 - y };
}
function cubicAt(p0, p1, p2, p3, t) {
  const u = 1 - t;
  return {
    x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
    y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
  };
}
export { esc, splitId };
