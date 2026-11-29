// Automatic layout: containers are packed recursively (VPC > subnet > node),
// loose resources are placed in columns by layer, folders stack vertically.

export const NODE_W = 210;
export const NODE_H = 58;
const GAP_X = 36, GAP_Y = 28, PAD = 26, HEAD = NODE_H + 22;

/**
 * @param model   built model
 * @param ids     node ids to lay out (visible scope)
 * @param layerIndex fn(node) -> sort index of the node's layer
 * @returns {Object<string,{x:number,y:number}>}
 */
export function autoLayout(model, ids, layerIndex) {
  const idSet = new Set(ids);
  const kids = new Map();
  for (const id of ids) {
    const n = model.nodes.get(id);
    const p = n.parent && idSet.has(n.parent) ? n.parent : null;
    if (!kids.has(p)) kids.set(p, []);
    kids.get(p).push(id);
  }
  const sortIds = (list) => list.slice().sort((a, b) => {
    const na = model.nodes.get(a), nb = model.nodes.get(b);
    return layerIndex(na) - layerIndex(nb) || na.type.localeCompare(nb.type) || na.name.localeCompare(nb.name);
  });

  const pos = {};

  // Measure and place a container subtree. Returns {w,h,place(x,y)}.
  const measure = (id) => {
    const children = kids.get(id) || [];
    if (!children.length) return { w: NODE_W, h: NODE_H, place: (x, y) => { pos[id] = { x, y }; } };
    const leaves = sortIds(children.filter((c) => !(kids.get(c) || []).length));
    const subs = sortIds(children.filter((c) => (kids.get(c) || []).length)).map((c) => ({ id: c, m: measure(c) }));
    const cols = Math.max(1, Math.min(3, leaves.length));
    const rows = Math.ceil(leaves.length / cols);
    const leafW = leaves.length ? cols * NODE_W + (cols - 1) * GAP_X : 0;
    const leafH = leaves.length ? rows * NODE_H + (rows - 1) * GAP_Y : 0;
    // Child containers flow in rows, wrapping at ~3 per row.
    const subRows = [];
    for (let i = 0; i < subs.length; i += 3) subRows.push(subs.slice(i, i + 3));
    const subRowDims = subRows.map((r) => ({ w: r.reduce((s, x) => s + x.m.w, 0) + (r.length - 1) * GAP_X, h: Math.max(...r.map((x) => x.m.h)) }));
    const subsW = Math.max(0, ...subRowDims.map((d) => d.w));
    const subsH = subRowDims.reduce((s, d) => s + d.h, 0) + Math.max(0, subRowDims.length - 1) * GAP_Y;
    const innerW = Math.max(NODE_W, leafW, subsW);
    const w = innerW + PAD * 2;
    const h = HEAD + subsH + (subs.length && leaves.length ? GAP_Y * 1.5 : 0) + leafH + PAD;
    return {
      w, h,
      place: (x, y) => {
        pos[id] = { x: x + PAD, y: y + PAD - 6 };
        let cy = y + HEAD;
        subRows.forEach((r, ri) => {
          let cx = x + PAD;
          for (const s of r) { s.m.place(cx, cy); cx += s.m.w + GAP_X; }
          cy += subRowDims[ri].h + GAP_Y;
        });
        if (subs.length && leaves.length) cy += GAP_Y * 0.5;
        leaves.forEach((c, i) => {
          pos[c] = { x: x + PAD + (i % cols) * (NODE_W + GAP_X), y: cy + Math.floor(i / cols) * (NODE_H + GAP_Y) };
        });
      },
    };
  };

  // Group roots by folder.
  const roots = kids.get(null) || [];
  const byDir = new Map();
  for (const id of roots) {
    const d = model.nodes.get(id).dir;
    if (!byDir.has(d)) byDir.set(d, []);
    byDir.get(d).push(id);
  }
  const dirs = [...byDir.keys()].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)));

  let oy = 0;
  for (const d of dirs) {
    const list = byDir.get(d);
    const containers = sortIds(list.filter((id) => (kids.get(id) || []).length));
    const loose = sortIds(list.filter((id) => !(kids.get(id) || []).length));
    let x = 0, rowH = 0, y = oy;
    const MAX_W = 2600;
    for (const c of containers) {
      const m = measure(c);
      if (x > 0 && x + m.w > MAX_W) { x = 0; y += rowH + GAP_Y * 2; rowH = 0; }
      m.place(x, y);
      x += m.w + GAP_X * 2;
      rowH = Math.max(rowH, m.h);
    }
    const containersBottom = containers.length ? y + rowH : oy;
    const containersRight = containers.length ? Math.min(MAX_W, Math.max(...containers.map((c) => pos[c].x)) + 400) : 0;
    // Loose nodes: one column per layer, max 7 per column.
    const columns = [];
    let last = null;
    for (const id of loose) {
      const li = layerIndex(model.nodes.get(id));
      if (li !== last || columns[columns.length - 1].length >= 7) { columns.push([]); last = li; }
      columns[columns.length - 1].push(id);
    }
    const COL_W = NODE_W + GAP_X * 1.5;
    const sideBySide = containers.length && columns.length <= 4;
    const lx = sideBySide ? Math.max(x, containersRight) : 0;
    const ly = sideBySide ? oy : (containers.length ? containersBottom + GAP_Y * 3 : oy);
    // Wrap columns into bands no wider than the containers above (min 5 columns).
    const perBand = sideBySide ? columns.length : Math.max(5, Math.floor(Math.max(x, 1) / COL_W));
    let bandY = ly, looseBottom = ly;
    for (let b = 0; b < columns.length; b += perBand) {
      const band = columns.slice(b, b + perBand);
      band.forEach((col, ci) => col.forEach((id, ri) => {
        pos[id] = { x: lx + ci * COL_W, y: bandY + ri * (NODE_H + GAP_Y) };
      }));
      looseBottom = bandY + Math.max(...band.map((c) => c.length)) * (NODE_H + GAP_Y);
      bandY = looseBottom + GAP_Y * 2;
    }
    oy = Math.max(containersBottom, looseBottom) + 180;
  }
  return pos;
}

/** Place a node that has no position yet, near its container or to the right of everything. */
export function placeNew(model, id, positions) {
  const n = model.nodes.get(id);
  const siblings = [...model.nodes.values()].filter((m) => m.id !== id && positions[m.id] && (n.parent ? m.parent === n.parent || m.id === n.parent : m.dir === n.dir));
  if (siblings.length) {
    const maxY = Math.max(...siblings.map((m) => positions[m.id].y));
    const lowest = siblings.filter((m) => positions[m.id].y === maxY);
    const maxX = Math.max(...lowest.map((m) => positions[m.id].x));
    return { x: maxX + NODE_W + GAP_X, y: maxY };
  }
  const all = Object.values(positions);
  if (!all.length) return { x: 0, y: 0 };
  return { x: Math.max(...all.map((p) => p.x)) + NODE_W + 80, y: Math.min(...all.map((p) => p.y)) };
}
