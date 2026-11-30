// Getting Terraform code in (folders, zips, files, drag-and-drop) and out
// (save to disk via the File System Access API, zip download).
import { readZip, writeZip } from './zip.js';

export const META_FILE = '.infraz.json';
const SKIP_DIRS = /(^|\/)(\.terraform|\.git|node_modules)(\/|$)/;
export const wanted = (path) => !SKIP_DIRS.test(path) && (/\.(tf|tfvars)$/.test(path) || path.endsWith(META_FILE));

/** Strip a single shared top-level folder so paths are project-relative. */
export function normalizeRoot(files) {
  const paths = Object.keys(files);
  if (!paths.length) return { files, root: '' };
  const first = paths[0].split('/')[0];
  const shared = paths.every((p) => p.includes('/') && p.split('/')[0] === first);
  if (!shared) return { files, root: '' };
  const out = {};
  for (const [p, t] of Object.entries(files)) out[p.slice(first.length + 1)] = t;
  return { files: out, root: first };
}

export async function fromFileList(fileList) {
  const files = {};
  let name = '';
  for (const f of fileList) {
    const path = f.webkitRelativePath || f.name;
    if (f.name.toLowerCase().endsWith('.zip')) {
      Object.assign(files, prefix(await readZip(await f.arrayBuffer(), wanted), ''));
      name ||= f.name.replace(/\.zip$/i, '');
    } else if (wanted(path)) {
      files[path] = await f.text();
    }
  }
  const n = normalizeRoot(files);
  return { files: n.files, name: n.root || name || 'project' };
}

function prefix(obj, p) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) out[p + k] = v;
  return out;
}

/** Drag-and-drop: supports dropped folders (webkitGetAsEntry), zips and files. */
export async function fromDataTransfer(dt) {
  const entries = [...dt.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length) return fromFileList(dt.files);
  const files = {};
  let name = '';
  const readFile = (entry) => new Promise((res, rej) => entry.file(res, rej));
  const readDir = (dir) => new Promise((res, rej) => {
    const reader = dir.createReader();
    const all = [];
    const next = () => reader.readEntries((batch) => {
      if (!batch.length) res(all); else { all.push(...batch); next(); }
    }, rej);
    next();
  });
  const walk = async (entry, path) => {
    if (entry.isDirectory) {
      if (SKIP_DIRS.test(path + entry.name)) return;
      for (const child of await readDir(entry)) await walk(child, `${path}${entry.name}/`);
    } else {
      const full = path + entry.name;
      if (entry.name.toLowerCase().endsWith('.zip')) {
        const f = await readFile(entry);
        Object.assign(files, await readZip(await f.arrayBuffer(), wanted));
        name ||= entry.name.replace(/\.zip$/i, '');
      } else if (wanted(full)) {
        files[full] = await (await readFile(entry)).text();
      }
    }
  };
  for (const e of entries) { name ||= e.isDirectory ? e.name : ''; await walk(e, ''); }
  const n = normalizeRoot(files);
  return { files: n.files, name: n.root || name || 'project' };
}

export const canPickDirectory = () => typeof window !== 'undefined' && 'showDirectoryPicker' in window;

/** Open a folder with write access. Returns {files, name, handle}. */
export async function fromDirectoryPicker() {
  const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
  const files = {};
  const walk = async (dir, path) => {
    for await (const [name, h] of dir.entries()) {
      const full = path + name;
      if (h.kind === 'directory') {
        if (!SKIP_DIRS.test(full + '/')) await walk(h, full + '/');
      } else if (wanted(full)) {
        files[full] = await (await h.getFile()).text();
      }
    }
  };
  await walk(handle, '');
  return { files, name: handle.name, handle };
}

/** Write changed files back to an opened directory. */
export async function saveToDirectory(handle, files, changed) {
  if ((await handle.queryPermission({ mode: 'readwrite' })) !== 'granted') {
    if ((await handle.requestPermission({ mode: 'readwrite' })) !== 'granted') throw new Error('Write permission denied');
  }
  let n = 0;
  for (const path of changed) {
    const segs = path.split('/');
    let dir = handle;
    for (const s of segs.slice(0, -1)) dir = await dir.getDirectoryHandle(s, { create: true });
    const fh = await dir.getFileHandle(segs[segs.length - 1], { create: true });
    const w = await fh.createWritable();
    await w.write(files[path] ?? '');
    await w.close();
    n++;
  }
  return n;
}

/** Delete files that were removed or renamed in the app. Missing files are ignored. */
export async function removeFromDirectory(handle, paths) {
  let n = 0;
  for (const path of paths) {
    const segs = path.split('/');
    try {
      let dir = handle;
      for (const s of segs.slice(0, -1)) dir = await dir.getDirectoryHandle(s);
      await dir.removeEntry(segs[segs.length - 1]);
      n++;
    } catch (e) {
      if (e.name !== 'NotFoundError') throw e;
    }
  }
  return n;
}

export function download(name, data, type = 'application/octet-stream') {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function downloadZip(name, files) {
  download(`${name}.zip`, writeZip(files), 'application/zip');
}
