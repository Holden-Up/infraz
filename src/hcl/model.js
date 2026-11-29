// Turns a set of Terraform files into a graph: nodes (resources, data
// sources, modules), edges (references) and container nesting.
import { parseHCL, unquote } from './parser.js';
import { providerOf, categoryOf, CONTAINERS, isContainerType } from '../catalog.js';

export const dirOf = (path) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
export const baseName = (path) => path.slice(path.lastIndexOf('/') + 1);
export const nodeId = (dir, address) => `${dir}|${address}`;
export const splitId = (id) => {
  const i = id.indexOf('|');
  return { dir: id.slice(0, i), address: id.slice(i + 1) };
};

export function isTerraformFile(path) {
  return /\.(tf|tfvars)$/.test(path);
}

export function addressOf(block) {
  if (block.type === 'resource' && block.labels.length >= 2) return `${block.labels[0]}.${block.labels[1]}`;
  if (block.type === 'data' && block.labels.length >= 2) return `data.${block.labels[0]}.${block.labels[1]}`;
  if (block.type === 'module' && block.labels.length >= 1) return `module.${block.labels[0]}`;
  return null;
}

const REF_RE = /(?<![\w.\-])(data\.[A-Za-z0-9_]+\.[A-Za-z_][A-Za-z0-9_\-]*|module\.[A-Za-z_][A-Za-z0-9_\-]*|[a-z][a-z0-9]*_[a-z0-9_]+\.[A-Za-z_][A-Za-z0-9_\-]*)/g;

export function findRefs(text) {
  const out = new Set();
  for (const m of text.matchAll(REF_RE)) out.add(m[1]);
  return [...out];
}

/** Flatten attributes, including nested blocks, into [{path, attr, block}] */
export function flattenAttrs(block, prefix = '') {
  const out = [];
  for (const a of block.attrs) out.push({ path: prefix + a.key, attr: a, value: a.value });
  for (const b of block.blocks) out.push(...flattenAttrs(b, `${prefix}${b.type}.`));
  return out;
}

export function buildModel(files) {
  const nodes = new Map();
  const edges = [];
  const dirs = new Map();
  const errors = [];
  const parsed = new Map();

  const ensureDir = (d) => {
    if (!dirs.has(d)) dirs.set(d, { dir: d, files: [], nodes: [], variables: [], outputs: [], providers: [], locals: 0 });
    return dirs.get(d);
  };

  for (const [path, text] of Object.entries(files)) {
    if (!path.endsWith('.tf')) { ensureDir(dirOf(path)).files.push(path); continue; }
    const res = parseHCL(text);
    parsed.set(path, res);
    const d = ensureDir(dirOf(path));
    d.files.push(path);
    for (const e of res.errors) errors.push({ file: path, ...e });
    for (const b of res.blocks) {
      if (b.type === 'variable') d.variables.push({ name: b.labels[0], file: path, line: b.line });
      else if (b.type === 'output') d.outputs.push({ name: b.labels[0], file: path, line: b.line });
      else if (b.type === 'provider') d.providers.push({ name: b.labels[0], file: path, line: b.line });
      else if (b.type === 'locals') d.locals += b.attrs.length;
      const address = addressOf(b);
      if (!address) continue;
      const kind = b.type;
      const type = kind === 'module' ? 'module' : b.labels[0];
      const name = kind === 'module' ? b.labels[0] : b.labels[1];
      const id = nodeId(d.dir, address);
      if (nodes.has(id)) {
        errors.push({ file: path, line: b.line, message: `Duplicate ${address}` });
        continue;
      }
      const attrs = flattenAttrs(b);
      const node = {
        id, dir: d.dir, address, kind, type, name, file: path,
        line: b.line, endLine: b.endLine, block: b,
        provider: providerOf(type, kind), category: categoryOf(type, kind),
        container: kind === 'resource' && isContainerType(type),
        attrs, count: attrs.find((a) => a.path === 'count' || a.path === 'for_each')?.path ?? null,
      };
      if (kind === 'module') {
        const src = b.attrs.find((a) => a.key === 'source');
        node.source = src ? unquote(src.value) : '';
        if (node.source.startsWith('./') || node.source.startsWith('../')) {
          node.moduleDir = normalizePath(d.dir ? `${d.dir}/${node.source}` : node.source);
        }
      }
      nodes.set(id, node);
      d.nodes.push(id);
    }
  }

  // Edges from references
  const seen = new Set();
  for (const n of nodes.values()) {
    for (const a of n.attrs) {
      const refs = a.path === 'depends_on' || a.path.endsWith('.depends_on')
        ? findRefs(a.value) : findRefs(a.value);
      for (const r of refs) {
        const target = resolveRef(nodes, n.dir, r);
        if (!target || target === n.id) continue;
        const key = `${n.id}>${target}>${a.path}`;
        if (seen.has(key)) continue;
        seen.add(key);
        edges.push({ id: key, from: n.id, to: target, attr: a.path });
      }
    }
  }

  const parent = computeContainment(nodes, edges);
  for (const [child, p] of parent) nodes.get(child).parent = p;

  return { nodes, edges, dirs, errors, parsed };
}

function resolveRef(nodes, dir, ref) {
  // ref may be longer than the address (aws_vpc.main.id is matched as aws_vpc.main)
  const parts = ref.split('.');
  const candidates = parts[0] === 'data' ? [parts.slice(0, 3).join('.')]
    : parts[0] === 'module' ? [parts.slice(0, 2).join('.')]
      : [parts.slice(0, 2).join('.')];
  for (const c of candidates) {
    const id = nodeId(dir, c);
    if (nodes.has(id)) return id;
  }
  return null;
}

function computeContainment(nodes, edges) {
  const candidates = new Map();
  for (const e of edges) {
    const target = nodes.get(e.to);
    if (!target?.container) continue;
    if (!CONTAINERS[target.type].includes(e.attr)) continue;
    if (!candidates.has(e.from)) candidates.set(e.from, []);
    const list = candidates.get(e.from);
    if (!list.includes(e.to)) list.push(e.to);
  }
  const parent = new Map();
  const visiting = new Set();
  const resolve = (id) => {
    if (parent.has(id)) return parent.get(id);
    if (visiting.has(id)) return null;
    visiting.add(id);
    let list = candidates.get(id) || [];
    list.forEach(resolve);
    const chain = (c) => { const out = []; let x = c; let guard = 0; while (x && guard++ < 50) { out.push(x); x = parent.get(x) ?? null; } return out; };
    // Drop candidates that are ancestors of other candidates (keep the deepest).
    list = list.filter((c) => !list.some((o) => o !== c && chain(o).slice(1).includes(c)));
    let result = null;
    if (list.length === 1) result = list[0];
    else if (list.length > 1) {
      // Several siblings (e.g. an ALB in two subnets): use their common ancestor.
      const chains = list.map((c) => chain(c).slice(1));
      result = chains[0].find((a) => chains.every((ch) => ch.includes(a))) ?? list[0];
    }
    // A container never sits inside itself or its own descendant.
    if (result && chain(result).includes(id)) result = null;
    visiting.delete(id);
    parent.set(id, result);
    return result;
  };
  for (const id of nodes.keys()) resolve(id);
  for (const [k, v] of [...parent]) if (!v) parent.delete(k);
  return parent;
}

export function normalizePath(p) {
  const out = [];
  for (const seg of p.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop(); else out.push(seg);
  }
  return out.join('/');
}

/** All descendants of a container, given model nodes with .parent. */
export function descendants(model, id) {
  const out = [];
  const kids = new Map();
  for (const n of model.nodes.values()) {
    if (!n.parent) continue;
    if (!kids.has(n.parent)) kids.set(n.parent, []);
    kids.get(n.parent).push(n.id);
  }
  const walk = (x) => { for (const k of kids.get(x) || []) { out.push(k); walk(k); } };
  walk(id);
  return out;
}
