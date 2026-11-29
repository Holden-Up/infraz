// Semantic edit operations on Terraform source. Every op takes a files map
// ({path: text}) and returns {files, message?, error?, id?}. Edits are
// surgical: untouched text (formatting, comments) is preserved.
import { parseHCL, splitTopLevel } from './parser.js';
import { addressOf, dirOf, nodeId, splitId, buildModel } from './model.js';
import { findRule, refExpr, paletteEntry } from '../catalog.js';

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;

export function applyOp(files, op) {
  try {
    switch (op.t) {
      case 'add': return addResource(files, op);
      case 'connect': return connect(files, op.from, op.to);
      case 'disconnect': return disconnect(files, op.from, op.to, op.attr);
      case 'delete': return deleteBlock(files, op.id);
      case 'rename': return rename(files, op.id, op.name);
      case 'setAttr': return setAttr(files, op.id, op.path, op.value);
      case 'removeAttr': return removeAttr(files, op.id, op.path);
      case 'move': return moveBlock(files, op.id, op.toPath);
      case 'duplicate': return duplicate(files, op.id, op.name);
      default: return { files, error: `Unknown operation ${op.t}` };
    }
  } catch (e) {
    return { files, error: e.message };
  }
}

export function applyOps(files, ops) {
  let cur = files;
  const results = [];
  for (const op of ops) {
    const r = applyOp(cur, op);
    results.push(r);
    cur = r.files;
  }
  return { files: cur, results };
}

// ------------------------------------------------------------ helpers

export function locate(files, id) {
  const { dir, address } = splitId(id);
  for (const [path, src] of Object.entries(files)) {
    if (!path.endsWith('.tf') || dirOf(path) !== dir) continue;
    if (!src.includes(address.split('.').slice(-1)[0])) continue;
    const { blocks } = parseHCL(src);
    const block = blocks.find((b) => addressOf(b) === address);
    if (block) return { path, src, block };
  }
  throw new Error(`${address} not found in code`);
}

const lineStart = (src, pos) => src.lastIndexOf('\n', pos - 1) + 1;
const lineEndAt = (src, pos) => { const e = src.indexOf('\n', pos); return e < 0 ? src.length : e; };
const indentAt = (src, pos) => /^[ \t]*/.exec(src.slice(lineStart(src, pos)))[0];

function bodyIndent(src, block) {
  const first = block.attrs[0] || block.blocks[0];
  if (first) return indentAt(src, first.start);
  return indentAt(src, block.start) + '  ';
}

function indentLines(text, indent) {
  return text.split('\n').map((l, i) => (i === 0 || !l ? l : indent + l)).join('\n');
}

function splice(src, start, end, insert) {
  return src.slice(0, start) + insert + src.slice(end);
}

/** Insert raw (unindented) text into a block body. after='attrs' puts it after the last attribute. */
function insertInBody(src, block, text, after = 'attrs') {
  const ind = bodyIndent(src, block);
  const content = ind + indentLines(text, ind);
  const inner = src.slice(block.open + 1, block.close);
  if (!inner.trim()) {
    return splice(src, block.open + 1, block.close, `\n${content}\n${indentAt(src, block.start)}`);
  }
  if (after === 'attrs' && block.attrs.length) {
    const last = block.attrs[block.attrs.length - 1];
    const pos = lineEndAt(src, last.valueEnd);
    return splice(src, pos, pos, `\n${content}`);
  }
  if (after === 'attrs') {
    // Only nested blocks: put attributes first.
    return splice(src, block.open + 1, block.open + 1, `\n${content}\n`);
  }
  const ls = lineStart(src, block.close);
  if (!src.slice(ls, block.close).trim()) {
    const sep = block.blocks.length || block.attrs.length ? '\n' : '';
    return splice(src, ls, ls, `${sep}${content}\n`);
  }
  return splice(src, block.close, block.close, `\n${content}\n`);
}

/** Walk nested block path; returns {block, key, missing:[remaining block names]} */
function walkPath(block, path) {
  const segs = path.split('.');
  const key = segs.pop();
  let cur = block;
  for (let i = 0; i < segs.length; i++) {
    const next = cur.blocks.find((b) => b.type === segs[i]);
    if (!next) return { block: cur, key, missing: segs.slice(i) };
    cur = next;
  }
  return { block: cur, key, missing: [] };
}

function nestedText(blocks, key, value) {
  if (!blocks.length) return `${key} = ${value}`;
  return `${blocks[0]} {\n  ${indentLines(nestedText(blocks.slice(1), key, value), '  ')}\n}`;
}

function refRegex(address) {
  const esc = address.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\w.\\-])${esc}(?![\\w\\-])`);
}

const typeOfAddress = (address) => {
  const p = address.split('.');
  if (p[0] === 'data') return p[1];
  if (p[0] === 'module') return 'module';
  return p[0];
};

// ------------------------------------------------------------ operations

export function setAttr(files, id, path, value) {
  const { path: file, src, block } = locate(files, id);
  const w = walkPath(block, path);
  let out;
  if (w.missing.length) {
    out = insertInBody(src, w.block, nestedText(w.missing, w.key, value), 'end');
  } else {
    const attr = w.block.attrs.find((a) => a.key === w.key);
    if (attr) {
      const ind = indentAt(src, attr.start);
      out = splice(src, attr.valueStart, attr.valueEnd, indentLines(value, ind));
    } else {
      out = insertInBody(src, w.block, `${w.key} = ${value}`, 'attrs');
    }
  }
  return { files: { ...files, [file]: out } };
}

function getAttr(files, id, path) {
  const { block } = locate(files, id);
  const w = walkPath(block, path);
  if (w.missing.length) return null;
  return w.block.attrs.find((a) => a.key === w.key) || null;
}

export function removeAttr(files, id, path) {
  const { path: file, src, block } = locate(files, id);
  const w = walkPath(block, path);
  const attr = w.missing.length ? null : w.block.attrs.find((a) => a.key === w.key);
  if (!attr) return { files, error: `${path} is not set` };
  const ls = lineStart(src, attr.start);
  const aloneBefore = !src.slice(ls, attr.start).trim();
  const le = lineEndAt(src, attr.valueEnd);
  const restOfLine = src.slice(attr.valueEnd, le).trim();
  let out;
  if (aloneBefore && (!restOfLine || restOfLine.startsWith('#') || restOfLine.startsWith('//'))) {
    out = splice(src, ls, Math.min(le + 1, src.length), '');
  } else {
    out = splice(src, attr.start, attr.valueEnd, '');
  }
  return { files: { ...files, [file]: out } };
}

function addToList(files, id, path, item) {
  const attr = getAttr(files, id, path);
  if (!attr) return setAttr(files, id, path, `[${item}]`);
  const items = splitTopLevel(attr.value);
  if (!items) return { files, error: `${path} is not a plain list; edit it in the code` };
  if (items.includes(item)) return { files, message: 'Already connected' };
  const next = [...items, item];
  const multi = attr.value.includes('\n');
  const val = multi ? `[\n${next.map((x) => `  ${x},`).join('\n')}\n]` : `[${next.join(', ')}]`;
  return setAttr(files, id, path, val);
}

export function connect(files, from, to) {
  if (from === to) return { files, error: 'Cannot connect a resource to itself' };
  const a = splitId(from), b = splitId(to);
  if (a.dir !== b.dir) return { files, error: 'Resources in different folders (modules) cannot reference each other directly. Use module outputs.' };
  const fromType = typeOfAddress(a.address), toType = typeOfAddress(b.address);
  let src = from, dst = to, rule = findRule(fromType, toType);
  if (!rule) {
    const rev = findRule(toType, fromType);
    if (rev) { rule = rev; src = to; dst = from; }
  }
  const dstAddr = splitId(dst).address;
  if (!rule) {
    const r = addToList(files, src, 'depends_on', dstAddr);
    return { ...r, message: r.message || r.error ? r.message : `No direct argument links these types: added depends_on = [${dstAddr}]`, attr: 'depends_on', from: src, to: dst };
  }
  const expr = refExpr(rule, dstAddr);
  const r = rule.form === 'list' ? addToList(files, src, rule.attr, expr) : setAttr(files, src, rule.attr, expr);
  return { ...r, message: r.message || `${splitId(src).address}.${rule.attr} = ${rule.form === 'list' ? `[… ${expr}]` : expr}`, attr: rule.attr, from: src, to: dst };
}

export function disconnect(files, from, to, path) {
  const toAddr = splitId(to).address;
  const attr = getAttr(files, from, path);
  if (!attr) return { files, error: `${path} not found` };
  const re = refRegex(toAddr);
  const items = splitTopLevel(attr.value);
  if (items) {
    const keep = items.filter((x) => !re.test(x));
    if (keep.length === items.length) return { files, error: 'Reference not found in list' };
    if (!keep.length) return removeAttr(files, from, path);
    const multi = attr.value.includes('\n');
    return setAttr(files, from, path, multi ? `[\n${keep.map((x) => `  ${x},`).join('\n')}\n]` : `[${keep.join(', ')}]`);
  }
  if (!re.test(attr.value)) return { files, error: 'Reference not found' };
  return { ...removeAttr(files, from, path), message: `Removed ${path}` };
}

/** Range of a top-level block including directly preceding comment lines. */
function blockRange(src, block) {
  let start = lineStart(src, block.start);
  while (start > 0) {
    const prevStart = lineStart(src, start - 1);
    const line = src.slice(prevStart, start - 1).trim();
    if (line.startsWith('#') || line.startsWith('//')) start = prevStart; else break;
  }
  let end = block.end;
  if (src[end] === '\n') end++;
  return [start, end];
}

function tidyBlankLines(src) {
  return src.replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '');
}

export function deleteBlock(files, id) {
  const { path, src, block } = locate(files, id);
  const [s, e] = blockRange(src, block);
  const out = tidyBlankLines(splice(src, s, e, ''));
  const address = splitId(id).address;
  const re = refRegex(address);
  const dangling = Object.entries(files).filter(([p, t]) => p.endsWith('.tf') && dirOf(p) === dirOf(path) && re.test(p === path ? out : t)).length;
  return {
    files: { ...files, [path]: out },
    message: dangling ? `Deleted ${address}. ${dangling} file(s) still reference it.` : `Deleted ${address}`,
  };
}

export function rename(files, id, newName) {
  if (!NAME_RE.test(newName)) return { files, error: 'Names must start with a letter or _ and use letters, digits, _ or -' };
  const { path, src, block } = locate(files, id);
  const { dir, address } = splitId(id);
  const labelIdx = block.type === 'module' ? 0 : 1;
  const [ls, le] = block.labelRanges[labelIdx];
  const prefix = address.slice(0, address.lastIndexOf('.') + 1);
  const newAddress = prefix + newName;
  const m = buildModel(Object.fromEntries(Object.entries(files).filter(([p]) => dirOf(p) === dir)));
  if (m.nodes.has(nodeId(dir, newAddress))) return { files, error: `${newAddress} already exists` };
  const next = { ...files, [path]: splice(src, ls, le, `"${newName}"`) };
  const re = new RegExp(refRegex(address).source, 'g');
  let count = 0;
  for (const [p, t] of Object.entries(next)) {
    if (!p.endsWith('.tf') || dirOf(p) !== dir) continue;
    next[p] = t.replace(re, () => { count++; return newAddress; });
  }
  return { files: next, id: nodeId(dir, newAddress), message: `Renamed to ${newAddress}${count ? ` and updated ${count} reference(s)` : ''}` };
}

export function moveBlock(files, id, toPath) {
  const { path, src, block } = locate(files, id);
  if (path === toPath) return { files };
  if (dirOf(path) !== dirOf(toPath)) return { files, error: 'Blocks can only move between files in the same folder' };
  const [s, e] = blockRange(src, block);
  const text = src.slice(s, e).replace(/\n*$/, '\n');
  const next = { ...files, [path]: tidyBlankLines(splice(src, s, e, '')) };
  next[toPath] = appendBlock(next[toPath] || '', text);
  return { files: next, message: `Moved ${splitId(id).address} to ${toPath}` };
}

function appendBlock(target, text) {
  if (!target.trim()) return text;
  return target.replace(/\n*$/, '\n\n') + text;
}

export function uniqueName(files, dir, type, base) {
  const m = buildModel(Object.fromEntries(Object.entries(files).filter(([p]) => dirOf(p) === dir)));
  const prefix = type === 'module' ? 'module.' : '';
  let name = base, i = 2;
  while (m.nodes.has(nodeId(dir, `${prefix}${type === 'module' ? '' : type + '.'}${name}`))) name = `${base}_${i++}`;
  return name;
}

export function defaultName(type) {
  const short = type.replace(/^(aws|google|azurerm)_/, '').replace(/^(compute|container|sql)_/, '');
  return short.split('_').slice(-2).join('_') || 'main';
}

export function addResource(files, { path, type, name, body }) {
  if (!NAME_RE.test(name)) return { files, error: 'Invalid name' };
  const tmpl = body ?? paletteEntry(type)?.body ?? '';
  const kebab = name.replace(/_/g, '-');
  const inner = tmpl ? `\n${indentLines(tmpl.replaceAll('NAME', kebab), '  ').replace(/^/, '  ')}\n` : '\n';
  const text = `resource "${type}" "${name}" {${inner}}\n`;
  return {
    files: { ...files, [path]: appendBlock(files[path] || '', text) },
    id: nodeId(dirOf(path), `${type}.${name}`),
    message: `Added ${type}.${name} to ${path}`,
  };
}

export function duplicate(files, id, name) {
  const { path, src, block } = locate(files, id);
  const labelIdx = block.type === 'module' ? 0 : 1;
  const [ls, le] = block.labelRanges[labelIdx];
  const text = src.slice(lineStart(src, block.start), ls) + `"${name}"` + src.slice(le, block.end) + '\n';
  const { address } = splitId(id);
  const newAddress = address.slice(0, address.lastIndexOf('.') + 1) + name;
  return {
    files: { ...files, [path]: appendBlock(src, text) },
    id: nodeId(dirOf(path), newAddress),
    message: `Duplicated as ${newAddress}`,
  };
}
