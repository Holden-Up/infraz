// Application state and the two-way sync engine.
//
//   code         what the editor shows (source of truth once applied)
//   diagramBase  the code snapshot the diagram was last built from
//   pendingOps   diagram edits not yet written to code (manual mode)
//   draft        diagramBase + pendingOps; the diagram renders this
//
// Live mode keeps all three equal. Manual mode lets each side run ahead
// until the user presses "Apply to code" or "Refresh diagram".
import { buildModel, splitId, nodeId, dirOf } from './hcl/model.js';
import { applyOp, applyOps } from './hcl/writer.js';
import { CATEGORIES } from './catalog.js';
import { autoLayout, placeNew } from './diagram/layout.js';
import { META_FILE } from './io/importers.js';

const CAT_ORDER = Object.keys(CATEGORIES);
const clone = (o) => JSON.parse(JSON.stringify(o));
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
};

export class Store extends EventTarget {
  constructor() {
    super();
    this.project = null; // {name, handle}
    this.code = {};
    this.saved = {};
    this.diagramBase = {};
    this.pendingOps = [];
    this.draft = {};
    this.model = buildModel({});
    this.codeAhead = false;
    this.syncMode = LS.get('infraz:sync', 'live');
    this.meta = emptyMeta();
    this.selection = new Set();
    this.selectedEdge = null;
    this.scope = '*';
    this.undoStack = [];
    this.redoStack = [];
    this.lastTyping = 0;
    this.liveTimer = null;
  }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  toast(message, kind = 'info') { this.emit('toast', { message, kind }); }

  // ---------------------------------------------------------------- project
  load(files, name, handle = null) {
    const meta = files[META_FILE] ? safeJSON(files[META_FILE]) : null;
    const code = { ...files };
    delete code[META_FILE];
    this.project = { name, handle };
    this.code = code;
    this.saved = { ...code };
    this.diagramBase = code;
    this.pendingOps = [];
    this.codeAhead = false;
    this.meta = { ...emptyMeta(), ...(meta || LS.get(`infraz:meta:${name}`, {})) };
    this.meta.layers = cleanLayers(this.meta.layers);
    this.selection.clear();
    this.selectedEdge = null;
    this.undoStack = [];
    this.redoStack = [];
    const dirs = new Set(Object.keys(code).map(dirOf));
    this.scope = '*';
    this.rebuild({ layoutIfEmpty: true });
    this.emit('project');
    this.emit('code', { all: true });
    const n = this.model.nodes.size;
    this.toast(`Loaded ${name}: ${Object.keys(code).length} files, ${n} resources${dirs.size > 1 ? ` in ${dirs.size} folders` : ''}`, 'success');
  }

  get dirtyFiles() {
    const all = new Set([...Object.keys(this.code), ...Object.keys(this.saved)]);
    return [...all].filter((p) => this.code[p] !== this.saved[p]);
  }

  markSaved() { this.saved = { ...this.code }; this.emit('code', { saved: true }); }

  // ---------------------------------------------------------------- files
  /** Create a file (or a project when none is open). */
  createFile(path, text = '') {
    if (!this.project) return this.load({ [path]: text }, 'untitled');
    if (path in this.code) return this.toast(`${path} already exists`, 'error');
    this.snapshot();
    this.code = { ...this.code, [path]: text };
    this.afterFileOp();
  }

  /** Delete files, or whole folders when a path ends with '/'. */
  deletePaths(paths) {
    const gone = Object.keys(this.code).filter((p) => paths.some((x) => (x.endsWith('/') ? p.startsWith(x) : p === x)));
    if (!gone.length) return 0;
    this.snapshot();
    const next = { ...this.code };
    for (const p of gone) delete next[p];
    this.code = next;
    this.afterFileOp();
    return gone.length;
  }

  /**
   * Rename or move files. pairs: [[from, to]]; a pair of folders ('a/', 'b/')
   * moves everything inside. Diagram positions follow the moved resources.
   */
  movePaths(pairs) {
    const moves = [];
    for (const [from, to] of pairs) {
      if (from.endsWith('/')) {
        for (const p of Object.keys(this.code)) if (p.startsWith(from)) moves.push([p, to + p.slice(from.length)]);
      } else if (from in this.code) moves.push([from, to]);
    }
    const real = moves.filter(([a, b]) => a !== b);
    if (!real.length) return 0;
    const clash = real.find(([a, b]) => b in this.code && !real.some(([x]) => x === b));
    if (clash) { this.toast(`${clash[1]} already exists`, 'error'); return 0; }
    this.snapshot();
    const next = { ...this.code };
    for (const [a] of real) delete next[a];
    for (const [a, b] of real) next[b] = this.code[a];
    const map = new Map(real);
    for (const n of [...this.model.nodes.values()]) {
      const to = map.get(n.file);
      if (to && dirOf(to) !== n.dir) this.moveId(n.id, nodeId(dirOf(to), n.address));
    }
    this.code = next;
    this.afterFileOp();
    return real.length;
  }

  afterFileOp() {
    // File structure changes are taken by the diagram right away, in both modes.
    this.refreshDiagram({ quiet: true });
    this.emit('code', { all: true });
  }

  metaFile() { return JSON.stringify({ version: 1, ...this.meta }, null, 2) + '\n'; }

  persistMeta() {
    if (this.project) LS.set(`infraz:meta:${this.project.name}`, this.meta);
  }

  // ---------------------------------------------------------------- model
  rebuild({ layoutIfEmpty = false, opErrors = true } = {}) {
    let draft = this.diagramBase;
    if (this.pendingOps.length) {
      const r = applyOps(this.diagramBase, this.pendingOps);
      const failed = r.results.filter((x) => x.error);
      if (failed.length && opErrors) this.toast(`${failed.length} pending change(s) no longer apply: ${failed[0].error}`, 'error');
      draft = r.files;
    }
    this.draft = draft;
    this.model = buildModel(draft);
    this.syncLayers();
    for (const id of [...this.selection]) if (!this.model.nodes.has(id)) this.selection.delete(id);
    if (this.selectedEdge && !this.model.edges.some((e) => e.id === this.selectedEdge)) this.selectedEdge = null;
    const ids = [...this.model.nodes.keys()];
    const missing = ids.filter((id) => !this.meta.positions[id]);
    if (layoutIfEmpty && missing.length === ids.length && ids.length) {
      this.meta.positions = autoLayout(this.model, ids, (n) => this.layerIndex(n));
    } else {
      for (const id of missing) this.meta.positions[id] = placeNew(this.model, id, this.meta.positions);
    }
    this.emit('model');
    this.emit('sync');
  }

  /** Make sure every category in use has a layer. */
  syncLayers() {
    const have = new Set(this.meta.layers.map((l) => l.id));
    const cats = new Set([...this.model.nodes.values()].map((n) => n.category));
    for (const c of CAT_ORDER) {
      const id = `cat:${c}`;
      if (cats.has(c) && !have.has(id)) {
        this.meta.layers.push({ id, name: CATEGORIES[c].label, color: CATEGORIES[c].color, visible: true, locked: false });
      }
    }
    this.meta.layers.sort((a, b) => layerSort(a) - layerSort(b));
  }

  layerOf(node) {
    const id = this.meta.nodeLayer[node.id];
    if (id && this.meta.layers.some((l) => l.id === id)) return this.meta.layers.find((l) => l.id === id);
    return this.meta.layers.find((l) => l.id === `cat:${node.category}`) || { id: 'none', name: 'Other', color: '#8b93a7', visible: true, locked: false };
  }

  layerIndex(node) {
    const l = this.layerOf(node);
    const i = this.meta.layers.indexOf(l);
    return i < 0 ? 999 : i;
  }

  isVisible(node) {
    if (this.scope !== '*' && node.dir !== this.scope) return false;
    return this.layerOf(node).visible !== false;
  }

  visibleIds() { return [...this.model.nodes.values()].filter((n) => this.isVisible(n)).map((n) => n.id); }

  // ---------------------------------------------------------------- history
  snapshot() {
    this.undoStack.push({
      code: this.code, diagramBase: this.diagramBase, pendingOps: this.pendingOps.slice(),
      meta: clone(this.meta), codeAhead: this.codeAhead,
    });
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
  }

  restore(s) {
    this.code = s.code;
    this.diagramBase = s.diagramBase;
    this.pendingOps = s.pendingOps;
    this.meta = s.meta;
    this.codeAhead = s.codeAhead;
    this.rebuild({ opErrors: false });
    this.persistMeta();
    this.emit('code', { all: true });
    this.emit('meta');
  }

  current() {
    return { code: this.code, diagramBase: this.diagramBase, pendingOps: this.pendingOps.slice(), meta: clone(this.meta), codeAhead: this.codeAhead };
  }

  undo() {
    const s = this.undoStack.pop();
    if (!s) return this.toast('Nothing to undo');
    this.redoStack.push(this.current());
    this.restore(s);
  }

  redo() {
    const s = this.redoStack.pop();
    if (!s) return this.toast('Nothing to redo');
    this.undoStack.push(this.current());
    this.restore(s);
  }

  // ---------------------------------------------------------------- sync
  setSyncMode(mode) {
    this.syncMode = mode;
    LS.set('infraz:sync', mode);
    if (mode === 'live') {
      // Bring both sides together: code wins first, then pending diagram edits apply.
      if (this.pendingOps.length) this.applyToCode();
      else if (this.codeAhead) this.refreshDiagram();
    }
    this.emit('sync');
  }

  /** Called by the editor on every edit. */
  setCode(path, text) {
    if (this.code[path] === text) return;
    const now = Date.now();
    if (now - this.lastTyping > 1200) this.snapshot();
    this.lastTyping = now;
    this.code = { ...this.code, [path]: text };
    this.emit('code', { path, fromEditor: true });
    if (this.syncMode === 'live') {
      clearTimeout(this.liveTimer);
      this.liveTimer = setTimeout(() => this.refreshDiagram({ quiet: true }), 350);
    } else {
      this.codeAhead = true;
      this.emit('sync');
    }
  }

  /** Code -> diagram. Pending diagram edits are re-applied on top. */
  refreshDiagram({ quiet = false } = {}) {
    clearTimeout(this.liveTimer);
    const before = new Map([...this.model.nodes.values()].map((n) => [n.id, n]));
    this.diagramBase = this.code;
    this.codeAhead = false;
    this.rebuild();
    this.carryPositions(before);
    if (!quiet) this.toast('Diagram refreshed from code', 'success');
  }

  /** Diagram -> code: write pending edits into the code. */
  applyToCode() {
    if (!this.pendingOps.length) return;
    this.snapshot();
    const r = applyOps(this.code, this.pendingOps);
    const failed = r.results.filter((x) => x.error);
    this.code = r.files;
    this.diagramBase = this.code;
    const n = this.pendingOps.length;
    this.pendingOps = [];
    this.codeAhead = false;
    this.rebuild();
    this.emit('code', { all: true });
    if (failed.length) this.toast(`${n - failed.length}/${n} changes written. ${failed[0].error}`, 'error');
    else this.toast(`Wrote ${n} change${n > 1 ? 's' : ''} to code`, 'success');
  }

  /** When a resource is renamed in the code editor, keep its position. */
  carryPositions(before) {
    const gone = [...before.keys()].filter((id) => !this.model.nodes.has(id));
    const fresh = [...this.model.nodes.keys()].filter((id) => !before.has(id));
    if (gone.length === 1 && fresh.length === 1) {
      const a = before.get(gone[0]), b = this.model.nodes.get(fresh[0]);
      if (a.type === b.type && a.dir === b.dir) this.moveId(gone[0], fresh[0]);
      this.emit('model');
    }
  }

  moveId(oldId, newId) {
    const m = this.meta;
    if (m.positions[oldId]) { m.positions[newId] = m.positions[oldId]; delete m.positions[oldId]; }
    if (m.nodeLayer[oldId]) { m.nodeLayer[newId] = m.nodeLayer[oldId]; delete m.nodeLayer[oldId]; }
    if (this.selection.delete(oldId)) this.selection.add(newId);
    this.persistMeta();
  }

  /**
   * A diagram edit. In live mode it is written to code immediately; in
   * manual mode it is queued and previewed in the diagram.
   */
  dispatch(op, { position } = {}) {
    const base = this.syncMode === 'live' ? this.code : this.draft;
    const r = applyOp(base, op);
    if (r.error) { this.toast(r.error, 'error'); return null; }
    if (sameFiles(r.files, base)) { if (r.message) this.toast(r.message); return r; }
    this.snapshot();
    const newId = r.id;
    if (op.t === 'rename' && newId) this.moveId(op.id, newId);
    if (position && newId) this.meta.positions[newId] = position;
    if (this.syncMode === 'live') {
      this.code = r.files;
      this.diagramBase = this.code;
      this.rebuild();
      this.emit('code', { all: true, changedBy: 'diagram' });
    } else {
      this.pendingOps.push(op);
      this.rebuild();
    }
    this.persistMeta();
    if (r.message) this.toast(r.message, 'success');
    return r;
  }

  // ---------------------------------------------------------------- selection & meta
  select(ids, { additive = false, source = 'diagram' } = {}) {
    if (!additive) this.selection.clear();
    for (const id of [].concat(ids)) {
      if (additive && this.selection.has(id)) this.selection.delete(id); else this.selection.add(id);
    }
    this.selectedEdge = null;
    this.emit('selection', { source });
  }

  selectEdge(id) {
    this.selection.clear();
    this.selectedEdge = id;
    this.emit('selection', { source: 'diagram' });
  }

  clearSelection() {
    if (!this.selection.size && !this.selectedEdge) return;
    this.selection.clear();
    this.selectedEdge = null;
    this.emit('selection', { source: 'diagram' });
  }

  setPositions(updates, { record = true } = {}) {
    if (record) this.snapshot();
    Object.assign(this.meta.positions, updates);
    this.persistMeta();
  }

  autoLayout() {
    this.snapshot();
    const ids = this.visibleIds();
    Object.assign(this.meta.positions, autoLayout(this.model, ids, (n) => this.layerIndex(n)));
    this.persistMeta();
    this.emit('model');
    this.emit('fit');
  }

  updateLayers(fn) {
    this.snapshot();
    fn(this.meta);
    this.persistMeta();
    this.emit('meta');
    this.emit('model');
  }

  addLayer(name) {
    let id;
    this.updateLayers((m) => {
      id = `L${Date.now().toString(36)}`;
      const palette = ['#60a5fa', '#f472b6', '#34d399', '#fbbf24', '#a78bfa', '#fb7185', '#22d3ee'];
      m.layers.unshift({ id, name, color: palette[m.layers.length % palette.length], visible: true, locked: false, custom: true });
    });
    return id;
  }

  assignLayer(ids, layerId) {
    this.updateLayers((m) => {
      for (const id of ids) {
        const n = this.model.nodes.get(id);
        if (!n || layerId === `cat:${n.category}`) delete m.nodeLayer[id];
        else m.nodeLayer[id] = layerId;
      }
    });
  }

  setScope(scope) {
    this.scope = scope;
    this.emit('model');
    this.emit('fit');
  }

  // ---------------------------------------------------------------- helpers for UI
  /** Choose the file a new resource of `category` should go to. */
  targetFile(category, dir) {
    const d = dir ?? (this.scope !== '*' ? this.scope : this.rootDir());
    const files = Object.keys(this.draft).filter((p) => p.endsWith('.tf') && dirOf(p) === d);
    const hints = { network: /network|vpc|net/, compute: /compute|instance|vm/, database: /data|db|database/, storage: /storage|data|bucket/, security: /security|sg|firewall/, identity: /iam|identity/, container: /cluster|k8s|container/ };
    const re = hints[category];
    const byName = re && files.find((p) => re.test(p.split('/').pop()));
    const main = files.find((p) => p.split('/').pop() === 'main.tf');
    return byName || main || files[0] || (d ? `${d}/main.tf` : 'main.tf');
  }

  rootDir() {
    const dirs = [...new Set(Object.keys(this.draft).map(dirOf))];
    if (!dirs.length) return '';
    return dirs.sort((a, b) => a.split('/').length - b.split('/').length || a.length - b.length)[0];
  }

  idFor(dir, address) { return nodeId(dir, address); }
  addressOf(id) { return splitId(id).address; }
}

function emptyMeta() {
  return { positions: {}, layers: [], nodeLayer: {} };
}

/** Layers come from .infraz.json, which anyone can write. Colors end up in CSS, so only #rrggbb is allowed. */
function cleanLayers(layers) {
  if (!Array.isArray(layers)) return [];
  return layers.filter((l) => l && typeof l.id === 'string').map((l) => {
    if (typeof l.color === 'string' && /^#[0-9a-f]{6}$/i.test(l.color)) return l;
    const cat = l.id.replace('cat:', '');
    return { ...l, color: CATEGORIES[Object.hasOwn(CATEGORIES, cat) ? cat : 'other'].color };
  });
}

function layerSort(l) {
  if (l.custom) return -1;
  const i = CAT_ORDER.indexOf(l.id.replace('cat:', ''));
  return i < 0 ? 900 : i;
}

function sameFiles(a, b) {
  if (a === b) return true;
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
}

function safeJSON(t) { try { return JSON.parse(t); } catch { return null; } }
