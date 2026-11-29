// Tolerant HCL2 structural parser.
// It does not evaluate expressions: it records where every block and
// attribute lives in the source so the writer can make surgical edits.

const IDENT_START = /[A-Za-z_]/;
const IDENT_CHAR = /[A-Za-z0-9_\-]/;

/**
 * @typedef {{key:string, start:number, valueStart:number, valueEnd:number,
 *   lineEnd:number, value:string, line:number}} Attr
 * @typedef {{type:string, labels:string[], labelRanges:[number,number][],
 *   start:number, end:number, open:number, close:number, line:number,
 *   endLine:number, attrs:Attr[], blocks:Block[]}} Block
 */

export function parseHCL(src) {
  const p = new Parser(src);
  const body = p.parseBody(0, false);
  return { blocks: body.blocks, attrs: body.attrs, errors: p.errors };
}

class Parser {
  constructor(src) {
    this.src = src;
    this.n = src.length;
    this.errors = [];
    this.lineStarts = [0];
    for (let i = 0; i < src.length; i++) if (src[i] === '\n') this.lineStarts.push(i + 1);
  }

  lineOf(pos) {
    let lo = 0, hi = this.lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.lineStarts[mid] <= pos) lo = mid; else hi = mid - 1;
    }
    return lo + 1;
  }

  error(pos, msg) {
    this.errors.push({ pos, line: this.lineOf(pos), message: msg });
  }

  // Skip spaces, newlines and comments.
  skipTrivia(i) {
    const s = this.src;
    while (i < this.n) {
      const c = s[i];
      if (c === ' ' || c === '\t' || c === '\r' || c === '\n') { i++; continue; }
      if (c === '#' || (c === '/' && s[i + 1] === '/')) { i = this.toLineEnd(i); continue; }
      if (c === '/' && s[i + 1] === '*') {
        const e = s.indexOf('*/', i + 2);
        i = e < 0 ? this.n : e + 2;
        continue;
      }
      break;
    }
    return i;
  }

  skipInline(i) {
    const s = this.src;
    while (i < this.n && (s[i] === ' ' || s[i] === '\t' || s[i] === '\r')) i++;
    return i;
  }

  toLineEnd(i) {
    const e = this.src.indexOf('\n', i);
    return e < 0 ? this.n : e;
  }

  readIdent(i) {
    const s = this.src;
    if (i >= this.n || !IDENT_START.test(s[i])) return null;
    let j = i + 1;
    while (j < this.n && IDENT_CHAR.test(s[j])) j++;
    return { text: s.slice(i, j), end: j };
  }

  // Parse attributes and blocks until EOF (top) or the matching '}'.
  parseBody(i, nested) {
    const s = this.src;
    const attrs = [], blocks = [];
    while (true) {
      i = this.skipTrivia(i);
      if (i >= this.n) {
        if (nested) this.error(i, 'Unexpected end of file: missing "}"');
        return { attrs, blocks, end: i };
      }
      if (s[i] === '}') {
        if (nested) return { attrs, blocks, end: i };
        this.error(i, 'Unexpected "}"');
        i++;
        continue;
      }
      const id = this.readIdent(i);
      if (!id) {
        this.error(i, `Unexpected character "${s[i]}"`);
        i = this.toLineEnd(i) + 1;
        continue;
      }
      const start = i;
      let j = this.skipInline(id.end);
      if (s[j] === '=' && s[j + 1] !== '=') {
        const vs = this.skipInline(j + 1);
        const ve = this.scanExpr(vs);
        const valueEnd = trimEnd(s, vs, ve);
        attrs.push({
          key: id.text, start, valueStart: vs, valueEnd,
          lineEnd: this.toLineEnd(valueEnd),
          value: s.slice(vs, valueEnd), line: this.lineOf(start),
        });
        i = ve;
        continue;
      }
      // Block: ident (label)* '{'
      const labels = [], labelRanges = [];
      while (j < this.n) {
        if (s[j] === '"') {
          const e = this.skipString(j);
          labels.push(unquote(s.slice(j, e)));
          labelRanges.push([j, e]);
          j = this.skipInline(e);
        } else {
          const l = this.readIdent(j);
          if (!l) break;
          labels.push(l.text);
          labelRanges.push([j, l.end]);
          j = this.skipInline(l.end);
        }
      }
      if (s[j] !== '{') {
        this.error(j, `Expected "{" or "=" after "${id.text}"`);
        i = this.toLineEnd(j) + 1;
        continue;
      }
      const body = this.parseBody(j + 1, true);
      const close = body.end;
      const end = Math.min(close + 1, this.n);
      blocks.push({
        type: id.text, labels, labelRanges, start, end, open: j, close,
        line: this.lineOf(start), endLine: this.lineOf(close),
        attrs: body.attrs, blocks: body.blocks,
      });
      i = end;
    }
  }

  // Scan an expression starting at i; returns the index just past it
  // (the newline, or a closing '}' of a one-line block).
  scanExpr(i) {
    const s = this.src;
    let depth = 0, lastSig = '';
    while (i < this.n) {
      const c = s[i];
      if (c !== ' ' && c !== '\t' && c !== '\r' && c !== '\n') lastSig = c;
      if (c === '"') { i = this.skipString(i); lastSig = '"'; continue; }
      if (c === '<' && s[i + 1] === '<') {
        const h = this.skipHeredoc(i);
        if (h > i) { i = h; lastSig = 'H'; continue; }
      }
      if (c === '#' || (c === '/' && s[i + 1] === '/')) {
        if (depth === 0) return i;
        i = this.toLineEnd(i);
        continue;
      }
      if (c === '/' && s[i + 1] === '*') {
        const e = s.indexOf('*/', i + 2);
        i = e < 0 ? this.n : e + 2;
        continue;
      }
      if (c === '(' || c === '[' || c === '{') depth++;
      else if (c === ')' || c === ']' || c === '}') {
        if (depth === 0) return i; // closing brace of enclosing one-line block
        depth--;
      } else if (c === '\n' && depth === 0) {
        // Allow binary operators that continue onto the next line.
        if (!lastSig || !'?:+-*/%&|=<>!,'.includes(lastSig)) return i;
      }
      i++;
    }
    return i;
  }

  skipString(i) {
    const s = this.src;
    i++;
    while (i < this.n) {
      const c = s[i];
      if (c === '\\') { i += 2; continue; }
      if (c === '"') return i + 1;
      if (c === '\n') return i; // unterminated: stop at line end
      if ((c === '$' || c === '%') && s[i + 1] === c && s[i + 2] === '{') { i += 3; continue; }
      if ((c === '$' || c === '%') && s[i + 1] === '{') { i = this.skipInterp(i + 2); continue; }
      i++;
    }
    return i;
  }

  skipInterp(i) {
    const s = this.src;
    let depth = 1;
    while (i < this.n) {
      const c = s[i];
      if (c === '"') { i = this.skipString(i); continue; }
      if (c === '{') depth++;
      else if (c === '}') { depth--; if (depth === 0) return i + 1; }
      i++;
    }
    return i;
  }

  skipHeredoc(i) {
    const s = this.src;
    const m = /^<<-?([A-Za-z_][A-Za-z0-9_]*)[ \t]*\r?\n/.exec(s.slice(i, i + 200));
    if (!m) return i;
    const marker = m[1];
    let j = i + m[0].length;
    while (j < this.n) {
      const le = this.toLineEnd(j);
      if (s.slice(j, le).trim() === marker) return le;
      j = le + 1;
    }
    this.error(i, `Unterminated heredoc <<${marker}`);
    return this.n;
  }
}

function trimEnd(s, start, end) {
  while (end > start && /\s/.test(s[end - 1])) end--;
  return end;
}

export function unquote(str) {
  if (str.length >= 2 && str[0] === '"' && str[str.length - 1] === '"') {
    return str.slice(1, -1).replace(/\\(["\\])/g, '$1');
  }
  return str;
}

/** Split a list/object literal body on top-level commas. Returns raw items with offsets. */
export function splitTopLevel(text, open = '[', close = ']') {
  const t = text.trim();
  if (t[0] !== open || t[t.length - 1] !== close) return null;
  const inner = t.slice(1, -1);
  const items = [];
  let depth = 0, cur = '', i = 0;
  while (i < inner.length) {
    const c = inner[i];
    if (c === '"') {
      let j = i + 1;
      while (j < inner.length && inner[j] !== '"') j += inner[j] === '\\' ? 2 : 1;
      cur += inner.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (c === '#' || (c === '/' && inner[i + 1] === '/')) {
      const e = inner.indexOf('\n', i);
      i = e < 0 ? inner.length : e;
      continue;
    }
    if ('([{'.includes(c)) depth++;
    if (')]}'.includes(c)) depth--;
    if (c === ',' && depth === 0) { if (cur.trim()) items.push(cur.trim()); cur = ''; i++; continue; }
    cur += c;
    i++;
  }
  if (cur.trim()) items.push(cur.trim());
  return items;
}
