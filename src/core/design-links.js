/**
 * The workspace's links as a graph: which designs a design's parts link to
 * (its children) and which designs link to it (where it is used). A link
 * names a design (ComponentInstance#link); a name no design has is a broken
 * link and joins nothing.
 */

/**
 * `designs`: [{ id, name, links: [name] }]. Returns `{ edges, children,
 * parents }`: edges `{ from, to }` by id, parent to child, each pair one time;
 * children and parents map an id to the ids on the other end. A name shared
 * by several designs resolves to the first, as a link does.
 */
export function linkGraph(designs) {
  const byName = new Map();
  for (const design of designs) if (!byName.has(design.name)) byName.set(design.name, design.id);
  const edges = [];
  const children = new Map(designs.map((design) => [design.id, []]));
  const parents = new Map(designs.map((design) => [design.id, []]));
  for (const design of designs) {
    for (const name of new Set(design.links || [])) {
      const to = byName.get(name);
      if (to === undefined || to === design.id || children.get(design.id).includes(to)) continue;
      edges.push({ from: design.id, to });
      children.get(design.id).push(to);
      parents.get(to).push(design.id);
    }
  }
  return { edges, children, parents };
}

/**
 * How far each design is from the picked ones (`focus`, a set of ids) in the
 * hierarchy below them, for a `linkGraph`. The picks are at 0; the designs
 * they link to and those using them at 1; below that only children are
 * followed -- a child's children at 2, theirs at 3, up to `depth` -- never
 * back up to a parent or across to a sibling. Returns `{ depths, chain }`:
 * depths maps id -> level (the nearest, when reached more than one way);
 * chain lists the edges `{ from, to, depth }` that carry the hierarchy on
 * below the picks' own links, `depth` being the child's level.
 */
export function linkDepths(graph, focus, depth = 3) {
  const depths = new Map([...focus].map((id) => [id, 0]));
  let frontier = [];
  for (const id of focus) {
    for (const child of graph.children.get(id) || []) if (!depths.has(child)) { depths.set(child, 1); frontier.push(child); }
  }
  for (const id of focus) {
    for (const parent of graph.parents.get(id) || []) if (!depths.has(parent)) depths.set(parent, 1);
  }
  const chain = [];
  for (let level = 2; level <= depth && frontier.length; level++) {
    const next = [];
    for (const id of frontier) {
      for (const child of graph.children.get(id) || []) {
        if (!depths.has(child)) { depths.set(child, level); next.push(child); }
        if (depths.get(child) === level) chain.push({ from: id, to: child, depth: level });
      }
    }
    frontier = next;
  }
  return { depths, chain };
}

/** Where the line from `r`'s center toward `toward` leaves the rectangle. */
function exitPoint(r, toward) {
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  const dx = toward.x - cx;
  const dy = toward.y - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const t = Math.min(dx ? (r.w / 2) / Math.abs(dx) : Infinity, dy ? (r.h / 2) / Math.abs(dy) : Infinity);
  return { x: cx + dx * t, y: cy + dy * t };
}

/**
 * An arrow from one tile to another along the line joining their centers,
 * starting and ending `gap` outside their edges -- less when the tiles sit
 * close, so neighbors still get a short arrow. Null when they overlap.
 */
export function linkArrow(from, to, gap = 0) {
  const fromCenter = { x: from.x + from.w / 2, y: from.y + from.h / 2 };
  const toCenter = { x: to.x + to.w / 2, y: to.y + to.h / 2 };
  const a = exitPoint(from, toCenter);
  const b = exitPoint(to, fromCenter);
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  // The tiles overlap when the exits cross over.
  const along = (b.x - a.x) * (toCenter.x - fromCenter.x) + (b.y - a.y) * (toCenter.y - fromCenter.y);
  if (along <= 0 || !length) return null;
  const ux = (b.x - a.x) / length;
  const uy = (b.y - a.y) / length;
  const g = Math.min(gap, length / 4);
  return { x1: a.x + ux * g, y1: a.y + uy * g, x2: b.x - ux * g, y2: b.y - uy * g };
}

/**
 * A link drawn from a point (the part that links, in screen units) to a
 * design's frame `to` ({ x, y, w, h }): a cubic curve that leaves toward
 * the frame and arrives square to the side facing the point, at the point's
 * own height (or width) on that side, kept within its middle so arrows to
 * one design spread out without crowding its corners. `gap` keeps the head
 * off the frame. Returns `{ start, c1, c2, end, direction }` (direction the
 * unit vector the head points along), or null when the point is inside the
 * frame.
 */
export function linkCurve(from, to, gap = 6) {
  const left = to.x - from.x;
  const right = from.x - (to.x + to.w);
  const above = to.y - from.y;
  const below = from.y - (to.y + to.h);
  const outside = Math.max(left, right, above, below);
  if (outside <= 0) return null;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  let end;
  let normal;
  if (outside === left || outside === right) {
    const y = clamp(from.y, to.y + to.h * 0.2, to.y + to.h * 0.8);
    normal = { x: outside === left ? -1 : 1, y: 0 };
    end = { x: outside === left ? to.x - gap : to.x + to.w + gap, y };
  } else {
    const x = clamp(from.x, to.x + to.w * 0.2, to.x + to.w * 0.8);
    normal = { x: 0, y: outside === above ? -1 : 1 };
    end = { x, y: outside === above ? to.y - gap : to.y + to.h + gap };
  }
  const length = Math.hypot(end.x - from.x, end.y - from.y);
  const reach = Math.min(length * 0.45, 160);
  const towards = { x: (end.x - from.x) / (length || 1), y: (end.y - from.y) / (length || 1) };
  return {
    start: { ...from },
    c1: { x: from.x + towards.x * reach, y: from.y + towards.y * reach },
    c2: { x: end.x + normal.x * reach, y: end.y + normal.y * reach },
    end,
    direction: { x: -normal.x, y: -normal.y },
  };
}
