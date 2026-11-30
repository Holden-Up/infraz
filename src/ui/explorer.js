// VS Code-style project explorer that lives beside the code editor:
// nested folder tree, inline create/rename, drag files between folders,
// and an outline of the blocks in the open file.
import { iconSvg } from './icons.js';
import { dirOf } from '../hcl/model.js';
import { parseHCL } from '../hcl/parser.js';
import { esc, showMenu, confirmDialog } from './widgets.js';

const FILE_RE = /\.(tf|tfvars)$/;
const SEG_RE = /^[\w.-]+$/;
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
};

const BLOCK_ICON = { resource: 'cube', data: 'data', module: 'module', variable: 'var', output: 'out', locals: 'var', provider: 'cloud', terraform: 'settings' };

/** Build a nested tree from flat paths plus extra (empty) folders. */
export function buildTree(paths, extraDirs = []) {
  const root = { name: '', path: '', dirs: new Map(), files: [] };
  const dirNode = (d) => {
    let cur = root;
    if (!d) return cur;
    for (const seg of d.split('/')) {
      const p = cur.path ? `${cur.path}/${seg}` : seg;
      if (!cur.dirs.has(seg)) cur.dirs.set(seg, { name: seg, path: p, dirs: new Map(), files: [] });
      cur = cur.dirs.get(seg);
    }
    return cur;
  };
  for (const d of extraDirs) dirNode(d);
  for (const p of paths) dirNode(dirOf(p)).files.push(p);
  return root;
}

export class Explorer {
  constructor(host, store, app) {
    this.host = host;
    this.store = store;
    this.app = app;
    this.collapsed = new Set();
    this.extraDirs = new Set(); // folders created here that have no files yet
    this.editing = null; // {mode:'new-file'|'new-folder'|'rename', dir, path, error}
    this.outlineOpen = LS.get('infraz:outline', true);
    this.focusPath = null;
    host.innerHTML = `
      <div class="ex-head">
        <span class="ex-title">Explorer</span>
        <div class="ex-tools">
          <button class="icon-btn xs" data-act="new-file" title="New file (Ctrl+Alt+N)">${iconSvg('filePlus', 15)}</button>
          <button class="icon-btn xs" data-act="new-folder" title="New folder">${iconSvg('folderPlus', 15)}</button>
          <button class="icon-btn xs" data-act="collapse" title="Collapse folders">${iconSvg('collapseAll', 15)}</button>
        </div>
      </div>
      <div class="ex-project"></div>
      <div class="ex-tree" role="tree" tabindex="0"></div>
      <div class="ex-outline">
        <button class="ex-sec-head" data-act="outline">${iconSvg('chevronDown', 12)}<span>Outline</span></button>
        <div class="ex-outline-list"></div>
      </div>`;
    this.tree = host.querySelector('.ex-tree');
    this.outline = host.querySelector('.ex-outline');
    host.querySelector('[data-act=new-file]').addEventListener('click', () => this.startNew('new-file', this.targetDir()));
    host.querySelector('[data-act=new-folder]').addEventListener('click', () => this.startNew('new-folder', this.targetDir()));
    host.querySelector('[data-act=collapse]').addEventListener('click', () => {
      const all = buildTree(Object.keys(store.code), this.extraDirs);
      const walk = (n) => { for (const d of n.dirs.values()) { this.collapsed.add(d.path); walk(d); } };
      walk(all);
      this.render();
    });
    host.querySelector('[data-act=outline]').addEventListener('click', () => {
      this.outlineOpen = !this.outlineOpen;
      LS.set('infraz:outline', this.outlineOpen);
      this.renderOutline();
    });
    // Drop on empty tree space = move to project root.
    this.tree.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('application/x-infraz-path')) { e.preventDefault(); this.tree.classList.add('drop-root'); } });
    this.tree.addEventListener('dragleave', (e) => { if (e.target === this.tree) this.tree.classList.remove('drop-root'); });
    this.tree.addEventListener('drop', (e) => {
      this.tree.classList.remove('drop-root');
      const p = e.dataTransfer.getData('application/x-infraz-path');
      if (p && !e.defaultPrevented) { e.preventDefault(); this.moveInto(p, ''); }
    });
    this.tree.addEventListener('keydown', (e) => {
      if (e.target !== this.tree) return;
      e.stopPropagation();
      if (this.onKey(e)) e.preventDefault();
    });
    this.tree.addEventListener('contextmenu', (e) => {
      if (e.target.closest('.ex-row')) return;
      e.preventDefault();
      showMenu(e.clientX, e.clientY, [
        { label: 'New file…', icon: 'filePlus', action: () => this.startNew('new-file', '') },
        { label: 'New folder…', icon: 'folderPlus', action: () => this.startNew('new-folder', '') },
      ]);
    });
    this.render();
  }

  /** Folder that "new" actions target: the active file's folder. */
  targetDir() {
    const a = this.app.editor.active;
    if (this.focusPath?.endsWith('/')) return this.focusPath.slice(0, -1);
    return a ? dirOf(a) : '';
  }

  render() {
    const s = this.store;
    this.host.querySelector('.ex-project').innerHTML = s.project
      ? `${iconSvg('folderOpen', 14)}<span>${esc(s.project.name)}</span>${s.project.handle ? '<em>on disk</em>' : '<em>in memory</em>'}`
      : `${iconSvg('folder', 14)}<span>No project</span>`;
    for (const d of [...this.extraDirs]) if (Object.keys(s.code).some((p) => p.startsWith(`${d}/`))) this.extraDirs.delete(d);
    const tree = buildTree(Object.keys(s.code), this.extraDirs);
    const dirty = new Set(s.dirtyFiles);
    const counts = {};
    for (const n of s.model.nodes.values()) counts[n.file] = (counts[n.file] || 0) + 1;
    const errFiles = new Set(s.model.errors.map((e) => e.file));
    const active = this.app.editor.active;
    const ed = this.editing;

    const inputRow = (depth, kind, value) => `
      <div class="ex-row ex-input" style="--d:${depth}">
        <span class="ex-chev"></span>${iconSvg(kind === 'folder' ? 'folder' : 'file', 15)}
        <input name="explorer-name" value="${esc(ed?.value ?? value)}" spellcheck="false" autocomplete="off" aria-label="Name">
        <p class="ex-err" ${ed?.error ? '' : 'hidden'}>${esc(ed?.error || '')}</p>
      </div>`;

    const rows = [];
    const walk = (node, depth) => {
      if (ed && ed.mode !== 'rename' && ed.dir === node.path) {
        rows.push(inputRow(depth, ed.mode === 'new-folder' ? 'folder' : 'file', ed.value ?? ''));
      }
      const dirs = [...node.dirs.values()].sort((a, b) => a.name.localeCompare(b.name));
      for (const d of dirs) {
        const closed = this.collapsed.has(d.path) && !(ed && ed.dir?.startsWith(d.path) && ed.mode !== 'rename');
        if (ed?.mode === 'rename' && ed.path === `${d.path}/`) rows.push(inputRow(depth, 'folder', d.name));
        else {
          const n = countIn(d, counts);
          rows.push(`<div class="ex-row ex-dir${closed ? ' closed' : ''}${this.focusPath === `${d.path}/` ? ' focus' : ''}" draggable="true" data-dir="${esc(d.path)}" style="--d:${depth}" role="treeitem" aria-expanded="${!closed}">
            <span class="ex-chev">${iconSvg('chevronDown', 12)}</span>${iconSvg(closed ? 'folder' : 'folderOpen', 15)}
            <span class="ex-name">${esc(d.name)}</span>${n ? `<em title="${n} resources">${n}</em>` : ''}</div>`);
        }
        if (!closed) walk(d, depth + 1);
      }
      for (const p of node.files.sort((a, b) => a.localeCompare(b))) {
        if (ed?.mode === 'rename' && ed.path === p) { rows.push(inputRow(depth, 'file', p.split('/').pop())); continue; }
        const name = p.split('/').pop();
        const ext = name.endsWith('.tfvars') ? 'tfvars' : 'tf';
        rows.push(`<div class="ex-row ex-file${p === active ? ' active' : ''}${this.focusPath === p ? ' focus' : ''}" draggable="true" data-path="${esc(p)}" style="--d:${depth}" role="treeitem" title="${esc(p)}">
          <span class="ex-chev"></span><span class="ex-ext ${ext}">${ext === 'tf' ? 'TF' : 'TV'}</span>
          <span class="ex-name${errFiles.has(p) ? ' has-err' : ''}">${esc(name)}</span>
          ${dirty.has(p) ? '<i class="dirty" title="Unsaved changes"></i>' : ''}
          ${counts[p] ? `<em title="${counts[p]} resources">${counts[p]}</em>` : ''}</div>`);
      }
    };
    walk(tree, 0);
    if (!s.project && !ed) {
      rows.push(`<div class="ex-empty"><p>No files yet.</p>
        <button class="btn sm primary" data-act="first-file">${iconSvg('filePlus', 14)} New file</button>
        <button class="btn sm" data-act="open">${iconSvg('folderOpen', 14)} Open…</button></div>`);
    }
    this.rendering = true;
    this.tree.innerHTML = rows.join('');
    this.rendering = false;
    this.bindRows();
    this.renderOutline();
  }

  bindRows() {
    const t = this.tree;
    t.querySelector('[data-act=first-file]')?.addEventListener('click', () => this.startNew('new-file', ''));
    t.querySelector('[data-act=open]')?.addEventListener('click', (e) => this.app.openMenu(e.currentTarget));
    t.querySelectorAll('.ex-file').forEach((r) => {
      const p = r.dataset.path;
      r.addEventListener('click', () => { this.focusPath = p; this.app.editor.openFile(p, { focus: false }); this.render(); });
      r.addEventListener('dblclick', () => this.app.editor.openFile(p, { focus: true }));
      r.addEventListener('contextmenu', (e) => { e.preventDefault(); this.focusPath = p; this.fileMenu(e, p); });
      r.addEventListener('dragstart', (e) => { e.dataTransfer.setData('application/x-infraz-path', p); e.dataTransfer.effectAllowed = 'move'; });
    });
    t.querySelectorAll('.ex-dir').forEach((r) => {
      const d = r.dataset.dir;
      r.addEventListener('click', () => {
        this.focusPath = `${d}/`;
        if (this.collapsed.has(d)) this.collapsed.delete(d); else this.collapsed.add(d);
        this.render();
      });
      r.addEventListener('contextmenu', (e) => { e.preventDefault(); this.focusPath = `${d}/`; this.dirMenu(e, d); });
      r.addEventListener('dragstart', (e) => { e.dataTransfer.setData('application/x-infraz-path', `${d}/`); e.dataTransfer.effectAllowed = 'move'; });
      r.addEventListener('dragover', (e) => {
        if (!e.dataTransfer.types.includes('application/x-infraz-path')) return;
        e.preventDefault();
        e.stopPropagation();
        r.classList.add('drop');
      });
      r.addEventListener('dragleave', () => r.classList.remove('drop'));
      r.addEventListener('drop', (e) => {
        r.classList.remove('drop');
        const p = e.dataTransfer.getData('application/x-infraz-path');
        if (!p) return;
        e.preventDefault();
        e.stopPropagation();
        this.moveInto(p, d);
      });
    });
    const input = t.querySelector('.ex-input input');
    if (input) {
      input.focus();
      const v = input.value;
      const dot = this.editing.mode === 'rename' && !this.editing.path.endsWith('/') ? v.lastIndexOf('.') : -1;
      input.setSelectionRange(0, dot > 0 ? dot : v.length);
      let done = false;
      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); done = this.commit(input.value.trim()); }
        else if (e.key === 'Escape') { e.preventDefault(); done = true; this.editing = null; this.render(); }
      });
      input.addEventListener('input', () => {
        if (this.editing) this.editing.value = input.value;
        const err = t.querySelector('.ex-err');
        const msg = this.validate(input.value.trim());
        err.textContent = msg || '';
        err.hidden = !msg;
      });
      input.addEventListener('blur', () => {
        if (done || !this.editing || this.rendering) return;
        // Blur commits valid names and drops the rest, like VS Code.
        const v = input.value.trim();
        if (v && !this.validate(v)) this.commit(v);
        else { this.editing = null; this.render(); }
      });
    }
  }

  fileMenu(e, p) {
    showMenu(e.clientX, e.clientY, [
      { label: 'Open', icon: 'file', action: () => this.app.editor.openFile(p, { focus: true }) },
      { label: 'New file…', icon: 'filePlus', action: () => this.startNew('new-file', dirOf(p)) },
      '-',
      { label: 'Rename…', icon: 'edit', kbd: 'F2', action: () => this.startRename(p) },
      { label: 'Duplicate', icon: 'copy', action: () => this.duplicate(p) },
      { label: 'Copy path', icon: 'link', action: () => navigator.clipboard?.writeText(p) },
      { label: 'Show folder in diagram', icon: 'target', action: () => this.app.setScope(dirOf(p)) },
      '-',
      { label: 'Delete', icon: 'trash', kbd: 'Del', danger: true, action: () => this.remove(p) },
    ]);
  }

  dirMenu(e, d) {
    showMenu(e.clientX, e.clientY, [
      { label: 'New file…', icon: 'filePlus', action: () => this.startNew('new-file', d) },
      { label: 'New folder…', icon: 'folderPlus', action: () => this.startNew('new-folder', d) },
      '-',
      { label: 'Rename…', icon: 'edit', action: () => this.startRename(`${d}/`) },
      { label: 'Show only this folder in diagram', icon: 'target', action: () => this.app.setScope(d) },
      '-',
      { label: 'Delete folder', icon: 'trash', danger: true, action: () => this.remove(`${d}/`) },
    ]);
  }

  // ---------------------------------------------------------------- actions
  startNew(mode, dir) {
    if (this.app.view === 'diagram') this.app.setView('split');
    this.app.editor.setExplorer(true);
    if (dir) {
      let p = '';
      for (const seg of dir.split('/')) { p = p ? `${p}/${seg}` : seg; this.collapsed.delete(p); }
    }
    this.editing = { mode, dir, value: mode === 'new-file' ? (Object.keys(this.store.code).some((p) => dirOf(p) === dir) ? '' : 'main.tf') : '' };
    this.render();
  }

  startRename(path) {
    if (this.app.view === 'diagram') this.app.setView('split');
    this.app.editor.setExplorer(true);
    this.editing = { mode: 'rename', path, dir: dirOf(path.replace(/\/$/, '')) };
    this.render();
  }

  validate(v) {
    const ed = this.editing;
    if (!ed || !v) return null;
    const segs = v.split('/');
    if (segs.some((s) => !SEG_RE.test(s) || s === '.' || s === '..')) return 'Use letters, digits, - _ . and / only';
    const isFolder = ed.mode === 'new-folder' || ed.path?.endsWith('/');
    if (!isFolder && !FILE_RE.test(v)) return 'Terraform files end in .tf or .tfvars';
    const full = joinPath(ed.dir, v);
    if (isFolder) {
      if (ed.mode === 'rename' && `${full}/` === ed.path) return null;
      if (Object.keys(this.store.code).some((p) => p.startsWith(`${full}/`)) || this.extraDirs.has(full)) return 'A folder with that name exists';
    } else if (full !== ed.path && full in this.store.code) return 'A file with that name exists';
    return null;
  }

  commit(v) {
    const ed = this.editing;
    const msg = this.validate(v);
    if (!v || msg) {
      if (msg) { const err = this.tree.querySelector('.ex-err'); err.textContent = msg; err.hidden = false; return false; }
      this.editing = null; this.render(); return true;
    }
    this.editing = null;
    const full = joinPath(ed.dir, v);
    if (ed.mode === 'new-file') {
      this.store.createFile(full, '');
      this.focusPath = full;
      this.app.editor.openFile(full, { focus: true });
    } else if (ed.mode === 'new-folder') {
      this.extraDirs.add(full);
      this.focusPath = `${full}/`;
      // A folder is a module in Terraform: offer the first file right away.
      this.startNew('new-file', full);
      return true;
    } else if (ed.path.endsWith('/')) {
      const from = ed.path.slice(0, -1);
      if (this.extraDirs.delete(from)) this.extraDirs.add(full);
      this.app.editor.retarget(Object.keys(this.store.code).filter((p) => p.startsWith(ed.path)).map((p) => [p, `${full}/${p.slice(ed.path.length)}`]));
      this.store.movePaths([[ed.path, `${full}/`]]);
    } else if (full !== ed.path) {
      this.app.editor.retarget([[ed.path, full]]);
      this.store.movePaths([[ed.path, full]]);
      this.focusPath = full;
    }
    this.render();
    return true;
  }

  moveInto(src, dir) {
    const isDir = src.endsWith('/');
    const name = src.replace(/\/$/, '').split('/').pop();
    const dest = joinPath(dir, name);
    if (isDir && (`${dir}/`.startsWith(src) || dir === src.slice(0, -1))) return;
    if (!isDir && dirOf(src) === dir) return;
    if (isDir) {
      const pairs = Object.keys(this.store.code).filter((p) => p.startsWith(src)).map((p) => [p, `${dest}/${p.slice(src.length)}`]);
      this.app.editor.retarget(pairs);
      if (this.store.movePaths([[src, `${dest}/`]])) this.store.toast(`Moved ${name} to ${dir || 'project root'}`, 'success');
    } else {
      this.app.editor.retarget([[src, dest]]);
      if (this.store.movePaths([[src, dest]])) this.store.toast(`Moved ${name} to ${dir || 'project root'}. Resources now belong to that folder (module).`, 'success');
    }
  }

  duplicate(p) {
    const m = /^(.*?)(\.tfvars|\.tf)$/.exec(p);
    let i = 1, next;
    do next = `${m[1]}_copy${i > 1 ? i : ''}${m[2]}`; while (next in this.store.code && ++i);
    // Copying resources verbatim would duplicate addresses; start the copy commented out.
    const text = this.store.code[p];
    const body = /^\s*(resource|data|module)\s/m.test(text) && p.endsWith('.tf')
      ? `# Copy of ${p}. Rename the blocks below before uncommenting them:\n${text.split('\n').map((l) => (l ? `# ${l}` : l)).join('\n')}`
      : text;
    this.store.createFile(next, body);
    this.app.editor.openFile(next);
  }

  async remove(p) {
    const isDir = p.endsWith('/');
    const files = isDir ? Object.keys(this.store.code).filter((x) => x.startsWith(p)) : [p];
    if (isDir && !files.length) { this.extraDirs.delete(p.slice(0, -1)); this.render(); return; }
    const n = [...this.store.model.nodes.values()].filter((x) => files.includes(x.file)).length;
    const ok = await confirmDialog({
      title: `Delete ${isDir ? `folder ${p.slice(0, -1)}` : p}?`,
      message: `${isDir ? `${files.length} file(s). ` : ''}${n ? `${n} resource(s) will disappear from the diagram.` : 'No resources are defined here.'} You can undo this.`,
      okLabel: 'Delete', danger: true,
    });
    if (!ok) return;
    this.store.deletePaths([p]);
    if (isDir) this.extraDirs.delete(p.slice(0, -1));
  }

  /** Expand the folders above a file and highlight it. */
  reveal(p) {
    let d = '';
    for (const seg of dirOf(p).split('/').filter(Boolean)) { d = d ? `${d}/${seg}` : seg; this.collapsed.delete(d); }
    this.focusPath = p;
    this.render();
    const row = this.tree.querySelector('.ex-row.focus');
    if (row && (row.offsetTop < this.tree.scrollTop || row.offsetTop + row.offsetHeight > this.tree.scrollTop + this.tree.clientHeight)) this.tree.scrollTop = row.offsetTop - this.tree.clientHeight / 2;
  }

  /** Keyboard actions when the tree has focus. */
  onKey(e) {
    const p = this.focusPath;
    if (!p || this.editing) return false;
    if (e.key === 'F2') { this.startRename(p); return true; }
    if (e.key === 'Delete') { this.remove(p); return true; }
    return false;
  }

  // ---------------------------------------------------------------- outline
  renderOutline() {
    const list = this.outline.querySelector('.ex-outline-list');
    this.outline.classList.toggle('closed', !this.outlineOpen);
    const path = this.app.editor?.active;
    if (!this.outlineOpen) { list.innerHTML = ''; return; }
    if (!path || !path.endsWith('.tf')) { list.innerHTML = '<p class="ex-muted">No symbols</p>'; return; }
    const blocks = parseHCL(this.store.code[path] || '').blocks;
    const sel = this.store.selection.size === 1 ? [...this.store.selection][0] : null;
    const dir = dirOf(path);
    list.innerHTML = blocks.length ? blocks.map((b) => {
      const label = b.type === 'resource' || b.type === 'data' ? `${b.labels[0] || '?'}.${b.labels[1] || '?'}` : b.labels[0] || b.type;
      const id = b.type === 'resource' ? `${dir}|${b.labels[0]}.${b.labels[1]}` : b.type === 'data' ? `${dir}|data.${b.labels[0]}.${b.labels[1]}` : b.type === 'module' ? `${dir}|module.${b.labels[0]}` : '';
      return `<button class="ex-sym${id && id === sel ? ' active' : ''}" data-line="${b.line}" data-id="${esc(id)}" title="${esc(label)} · line ${b.line}">
        <span class="ex-kind k-${b.type}">${iconSvg(BLOCK_ICON[b.type] || 'cube', 13)}</span><span>${esc(label)}</span><small>${b.type === 'resource' ? '' : b.type}</small></button>`;
    }).join('') : '<p class="ex-muted">No blocks yet. Start typing <code>resource</code>…</p>';
    list.querySelectorAll('.ex-sym').forEach((b) => b.addEventListener('click', () => {
      this.app.editor.revealLine(path, +b.dataset.line);
      if (b.dataset.id && this.store.model.nodes.has(b.dataset.id)) this.store.select(b.dataset.id, { source: 'editor' });
    }));
  }
}

const joinPath = (dir, name) => (dir ? `${dir}/${name}` : name);

function countIn(node, counts) {
  let n = node.files.reduce((s, p) => s + (counts[p] || 0), 0);
  for (const d of node.dirs.values()) n += countIn(d, counts);
  return n;
}
