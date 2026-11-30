// Context-aware Terraform completion. Pure functions; the editor draws the popup.
//
// Insert texts may contain one placeholder: {|text|} is selected after insert,
// {|} marks where the caret goes. Multi-line inserts are re-indented by the editor.
import { PALETTE, paletteEntry } from '../catalog.js';
import { dirOf } from '../hcl/model.js';
import { defaultName } from '../hcl/writer.js';

const ALL_TYPES = Object.values(PALETTE).flat().map(([type, label]) => ({ type, label }));

const BLOCKS = [
  ['resource', 'resource "{|}" "" {\n}', 'Managed resource'],
  ['data', 'data "{|}" "" {\n}', 'Data source'],
  ['variable', 'variable "{|name|}" {\n  type    = string\n  default = ""\n}', 'Input variable'],
  ['output', 'output "{|name|}" {\n  value = \n}', 'Output value'],
  ['module', 'module "{|name|}" {\n  source = "./modules/name"\n}', 'Module call'],
  ['locals', 'locals {\n  {|}\n}', 'Local values'],
  ['provider', 'provider "{|aws|}" {\n}', 'Provider configuration'],
  ['terraform', 'terraform {\n  required_version = ">= 1.5"\n\n  required_providers {\n    {|}\n  }\n}', 'Settings block'],
];

const META_ARGS = [
  ['count', 'count = {|1|}'], ['for_each', 'for_each = {|}'], ['depends_on', 'depends_on = [{|}]'],
  ['provider', 'provider = {|}'], ['tags', 'tags = {\n  Name = "{|}"\n}'],
  ['lifecycle', 'lifecycle {\n  {|create_before_destroy = true|}\n}'],
];

const FUNCS = ['cidrsubnet', 'concat', 'element', 'file', 'format', 'jsonencode', 'length', 'lookup', 'merge', 'templatefile', 'tolist', 'tomap', 'toset', 'try', 'coalesce', 'join', 'split', 'replace', 'lower', 'upper'];
const COMMON_ATTRS = ['id', 'arn', 'name'];

/** Brace depth at pos, ignoring strings and comments (good enough for HCL). */
export function depthAt(text, pos) {
  let depth = 0;
  for (let i = 0; i < pos; i++) {
    const c = text[i];
    if (c === '#' || (c === '/' && text[i + 1] === '/')) { const e = text.indexOf('\n', i); if (e < 0 || e >= pos) break; i = e; }
    else if (c === '/' && text[i + 1] === '*') { const e = text.indexOf('*/', i + 2); if (e < 0 || e >= pos) break; i = e + 1; }
    else if (c === '"') { i++; while (i < pos && text[i] !== '"' && text[i] !== '\n') { if (text[i] === '\\') i++; i++; } }
    else if (c === '{') depth++;
    else if (c === '}') depth = Math.max(0, depth - 1);
  }
  return depth;
}

/** Odd number of unescaped quotes before the caret on this line. */
function inString(lineBefore) {
  let n = 0;
  for (let i = 0; i < lineBefore.length; i++) { if (lineBefore[i] === '\\') i++; else if (lineBefore[i] === '"') n++; }
  return n % 2 === 1;
}

function inComment(lineBefore) {
  let q = false;
  for (let i = 0; i < lineBefore.length; i++) {
    const c = lineBefore[i];
    if (c === '\\') { i++; continue; }
    if (c === '"') q = !q;
    else if (!q && (c === '#' || (c === '/' && lineBefore[i + 1] === '/'))) return true;
  }
  return false;
}

const rank = (label, q) => {
  if (!q) return 1;
  const l = label.toLowerCase(), s = q.toLowerCase();
  if (l.startsWith(s)) return 3;
  if (l.includes(s)) return 2;
  // subsequence
  let j = 0;
  for (const c of l) if (c === s[j]) j++;
  return j === s.length ? 1 : 0;
};

function filter(items, q, limit = 60) {
  return items
    .map((it) => ({ it, r: Math.max(rank(it.label, q), it.alias ? rank(it.alias, q) : 0) }))
    .filter((x) => x.r > 0)
    .sort((a, b) => b.r - a.r || (a.it.order ?? 5) - (b.it.order ?? 5) || a.it.label.localeCompare(b.it.label))
    .slice(0, limit)
    .map((x) => x.it);
}

/** Names declared in a folder, from the model and the live code. */
function symbols(ctx) {
  const { model, code, path } = ctx;
  const dir = dirOf(path);
  const sym = { resources: [], data: [], modules: [], variables: [], locals: [], outputs: new Map() };
  for (const n of model.nodes.values()) {
    if (n.dir !== dir) continue;
    if (n.kind === 'resource') sym.resources.push(n);
    else if (n.kind === 'data') sym.data.push(n);
    else if (n.kind === 'module') sym.modules.push(n);
  }
  const d = model.dirs.get(dir);
  if (d) sym.variables = d.variables.map((v) => v.name);
  for (const [p, res] of model.parsed) {
    if (dirOf(p) === dir) for (const b of res.blocks) if (b.type === 'locals') sym.locals.push(...b.attrs.map((a) => a.key));
  }
  // module outputs, for module.x.<output>
  for (const m of sym.modules) if (m.moduleDir !== undefined) sym.outputs.set(m.name, (model.dirs.get(m.moduleDir)?.outputs || []).map((o) => o.name));
  // Fall back to a text scan for variables typed but not yet parsed into the model.
  for (const [p, t] of Object.entries(code || {})) {
    if (dirOf(p) !== dir) continue;
    for (const m of t.matchAll(/^\s*variable\s+"([\w-]+)"/gm)) if (!sym.variables.includes(m[1])) sym.variables.push(m[1]);
  }
  return sym;
}

/** Full resource block for a type, with a free name and the palette's body. */
export function resourceSnippet(type, ctx, kind = 'resource') {
  const dir = dirOf(ctx.path);
  const taken = new Set([...ctx.model.nodes.values()].filter((n) => n.dir === dir && n.type === type).map((n) => n.name));
  const base = defaultName(type);
  let name = base, i = 2;
  while (taken.has(name)) name = `${base}_${i++}`;
  const body = kind === 'resource' ? (paletteEntry(type)?.body || '') : '';
  const inner = body ? body.replaceAll('NAME', name.replace(/_/g, '-')).split('\n').map((l) => (l ? `  ${l}` : l)).join('\n') : '';
  return `${kind} "${type}" "{|${name}|}" {\n${inner}\n}`;
}

/**
 * Completions at pos in text.
 * ctx: {model, code, path}
 * Returns {from, to, items:[{label, detail, kind, insert}]} or null.
 */
export function complete(text, pos, ctx, { force = false } = {}) {
  const ls = text.lastIndexOf('\n', pos - 1) + 1;
  const lineBefore = text.slice(ls, pos);
  if (inComment(lineBefore)) return null;
  // identifier (with dots) right before the caret, and its extent after the caret
  const wm = /[A-Za-z_][\w-]*(?:\.[\w-]*)*$|\.$/.exec(lineBefore);
  let word = wm ? wm[0] : '';
  let to = pos;
  while (/[\w-]/.test(text[to] || '')) to++;

  // resource "aws_|" / data "aws_|"
  const typeCtx = /^\s*(resource|data)\s+"([\w-]*)$/.exec(lineBefore);
  if (typeCtx) {
    const q = typeCtx[2];
    const seen = new Set(ALL_TYPES.map((t) => t.type));
    const extra = [...ctx.model.nodes.values()].filter((n) => n.kind === typeCtx[1] && !seen.has(n.type)).map((n) => ({ type: n.type, label: n.type }));
    const items = filter([...ALL_TYPES, ...extra].map(({ type, label }) => ({ label: type, alias: label, detail: label === type ? '' : label, kind: 'type', insert: type })), q);
    return items.length ? { from: pos - q.length, to: to + (text[to] === '"' ? 0 : 0), items } : null;
  }
  if (inString(lineBefore) && !/\$\{[^}]*$/.test(lineBefore)) return null;

  const depth = depthAt(text, ls);
  const lineStart = /^\s*[A-Za-z_][\w-]*$/.test(lineBefore) || (force && /^\s*$/.test(lineBefore));

  // Top-level: block keywords and whole resources by type name.
  if (depth === 0 && lineStart) {
    const q = word;
    const blocks = BLOCKS.map(([k, ins, d]) => ({ label: k, detail: d, kind: 'keyword', insert: ins, order: 0 }));
    const types = q.length >= 2 ? ALL_TYPES.map(({ type, label }) => ({ label: type, alias: label, detail: `${label} · new resource`, kind: 'snippet', type, order: 1 })) : [];
    const items = filter([...blocks, ...types], q).map((it) => (it.type ? { ...it, insert: resourceSnippet(it.type, ctx) } : it));
    return items.length && (q || force) ? { from: pos - q.length, to, items } : null;
  }

  const sym = symbols(ctx);
  const dot = word.lastIndexOf('.');
  const head = dot >= 0 ? word.slice(0, dot) : '';
  const q = dot >= 0 ? word.slice(dot + 1) : word;
  const from = pos - q.length;
  let items = [];

  if (head) {
    const parts = head.split('.');
    if (head === 'var') items = sym.variables.map((v) => ({ label: v, kind: 'var', detail: 'variable', insert: v }));
    else if (head === 'local') items = [...new Set(sym.locals)].map((v) => ({ label: v, kind: 'var', detail: 'local', insert: v }));
    else if (head === 'module') items = sym.modules.map((m) => ({ label: m.name, kind: 'ref', detail: m.source || 'module', insert: m.name }));
    else if (parts[0] === 'module' && parts.length === 2) items = (sym.outputs.get(parts[1]) || []).map((o) => ({ label: o, kind: 'attr', detail: 'output', insert: o }));
    else if (head === 'data') items = [...new Set(sym.data.map((n) => n.type))].map((t) => ({ label: t, kind: 'type', detail: 'data source', insert: t }));
    else if (parts[0] === 'data' && parts.length === 2) items = sym.data.filter((n) => n.type === parts[1]).map((n) => ({ label: n.name, kind: 'ref', detail: n.file, insert: n.name }));
    else if (parts.length === 1) items = sym.resources.filter((n) => n.type === head).map((n) => ({ label: n.name, kind: 'ref', detail: n.file, insert: n.name }));
    else if (parts.length === 2 || (parts[0] === 'data' && parts.length === 3)) items = COMMON_ATTRS.map((a) => ({ label: a, kind: 'attr', detail: 'attribute', insert: a }));
  } else {
    if (lineStart) items.push(...META_ARGS.map(([k, ins]) => ({ label: k, kind: 'keyword', detail: 'meta-argument', insert: ins, order: 0 })));
    if (!lineStart || depth > 0) {
      const seen = new Set();
      for (const n of sym.resources) {
        const addr = `${n.type}.${n.name}`;
        items.push({ label: `${addr}.id`, kind: 'ref', detail: n.file, insert: `${addr}.id`, order: 1 });
        if (!seen.has(n.type)) { seen.add(n.type); items.push({ label: n.type, kind: 'type', detail: 'resource type', insert: `${n.type}.`, order: 3 }); }
      }
      items.push(...['var', 'local', 'module', 'data'].map((k) => ({ label: k, kind: 'keyword', detail: 'namespace', insert: `${k}.`, order: 2 })));
      items.push(...FUNCS.map((f) => ({ label: f, kind: 'fn', detail: 'function', insert: `${f}({|})`, order: 4 })));
      items.push(...['true', 'false', 'null'].map((v) => ({ label: v, kind: 'keyword', detail: 'literal', insert: v, order: 4 })));
    }
  }
  if (!force && !head && q.length < 1) return null;
  items = filter(items, q);
  // Don't offer exactly what is already typed.
  if (items.length === 1 && items[0].insert === q) return null;
  return items.length ? { from, to, items } : null;
}

/**
 * Turn an insert template into {text, selStart, selEnd} relative to the insert
 * start, indenting continuation lines by `indent`.
 */
export function expand(insert, indent = '') {
  let text = insert.replace(/\n/g, `\n${indent}`);
  let s = -1, e = -1;
  const m = /\{\|(.*?)\|?\}/.exec(text);
  if (m) {
    const inner = m[0] === '{|}' ? '' : m[1].replace(/\|$/, '');
    text = text.slice(0, m.index) + inner + text.slice(m.index + m[0].length);
    s = m.index;
    e = m.index + inner.length;
  } else {
    s = e = text.length;
  }
  return { text, selStart: s, selEnd: e };
}
