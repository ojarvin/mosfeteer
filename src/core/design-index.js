/**
 * What a design contains, for searching a workspace: its tags, parts (name,
 * label, type), named nets, and texts, each with where it is drawn. It is
 * small and plain JSON, so the Atlas keeps it beside a design's cached
 * drawing and never reparses an unchanged file to search it.
 *
 * Matching looks through markup: `vcm`, `V_CM`, and `V_{CM}` are the same
 * word, as are `phi1` and `$\phi_1$`.
 */

import { isReferenceMarker, normalizeTags } from './model.js';
import { noteDesignLinks } from './notes.js';

export { normalizeTags };

/** Tags as typed in a tag field: words split on spaces or commas. */
export function parseTags(text) {
  return normalizeTags(String(text ?? '').split(/[\s,]+/));
}

/** Tags as a tag field shows them. */
export function tagsText(tags) {
  return normalizeTags(tags).join(' ');
}

/** Text as it is searched: lower case, markup and spacing gone. */
export function searchKey(text) {
  return String(text ?? '').toLowerCase().replace(/[\s$\\_^{}]/g, '');
}

const box = (r) => ({ x: r.x, y: r.y, w: r.w, h: r.h });

/** A wire segment as a thin box along it, to highlight the wire itself. */
function segmentBox(a, b, pad = 10) {
  return { x: Math.min(a.x, b.x) - pad, y: Math.min(a.y, b.y) - pad, w: Math.abs(b.x - a.x) + 2 * pad, h: Math.abs(b.y - a.y) + 2 * pad };
}

/**
 * The index of one circuit: `{ tags, notes?, noteLinks?, items }` (`notes`
 * as one search key, `noteLinks` the designs they link to; `links`, `beats`,
 * `timing`, `checkpoints` when it has them), each item
 * `{ kind: 'part'|'net'|'text', id, text, type?, boxes, labels? }` in drawing
 * units, `labels` the ids of a part's or net's own labels.
 */
export function designIndex(circuit) {
  const items = [];
  // The labels by the part that owns them and the net they name. The index groups them after.
  const owned = new Map();
  const named = new Map();
  for (const label of circuit.labels.values()) {
    for (const [map, key] of [[owned, label.owner], [named, label.netId]]) {
      if (!key) continue;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(label);
    }
  }
  for (const component of circuit.components.values()) {
    if (component.type === 'solder') continue;
    const label = circuit.labelOf(component.refdes);
    const words = [isReferenceMarker(component) && !label ? '' : component.refdes, label?.text, component.type === 'block' ? component.value : ''];
    items.push({
      kind: 'part',
      id: component.refdes,
      text: words.filter(Boolean).join(' '),
      type: component.type,
      boxes: [box(component.bboxWorld())],
      labels: (owned.get(component.refdes) || []).map((l) => l.id),
      // The design it links to: the Atlas draws the link from this part.
      ...(component.link ? { link: component.link } : {}),
    });
  }
  for (const net of circuit.nets.values()) {
    if (!net.name) continue;
    const boxes = [];
    for (const path of net.paths()) for (let i = 1; i < path.length; i++) boxes.push(segmentBox(path[i - 1], path[i]));
    const labels = named.get(net.id) || [];
    for (const label of labels) boxes.push(box(label.inkRect()));
    items.push({ kind: 'net', id: net.id, text: net.name, boxes, labels: labels.map((label) => label.id) });
  }
  for (const label of circuit.labels.values()) {
    if (label.owner || label.netId || label.role || !label.text) continue;
    items.push({ kind: 'text', id: label.id, text: label.text, boxes: [box(label.inkRect())] });
  }
  const links = [...new Set([...circuit.components.values()].map((component) => component.link).filter(Boolean))];
  // What else the design holds, for the Atlas's listing: beats, and a
  // timing diagram (the design's, or drawn: its annotations carry `timing`).
  const beats = circuit.beats.length;
  const timing = circuit.timing ? circuit.timing.rows.length > 0 : [...circuit.labels.values()].some((label) => label.timing);
  // Its pinned save points (save-history.js), counted.
  const checkpoints = (circuit.history?.entries || []).filter((entry) => entry.pinned).length;
  // The notes are searched as one text, drawn nowhere (notes.js).
  const notes = circuit.notes ? searchKey(circuit.notes) : '';
  const noteLinks = noteDesignLinks(circuit.notes);
  return { tags: normalizeTags(circuit.tags), ...(links.length ? { links } : {}), ...(beats ? { beats } : {}), ...(timing ? { timing: true } : {}), ...(checkpoints ? { checkpoints } : {}), ...(notes ? { notes } : {}), ...(noteLinks.length ? { noteLinks } : {}), items };
}

/**
 * Search one design. Each word of `query` must be found -- in the design's
 * name, its tags, its notes, or one of its items (a part's type counts: `pmos`,
 * `current source`); `#word` looks only at tags. Returns null when the design
 * does not match, else `{ hits }`: the items that matched a word.
 */
export function searchDesign(index, name, query) {
  const terms = String(query ?? '').trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return null;
  const tagKeys = (index?.tags || []).map(searchKey);
  const items = index?.items || [];
  const hits = new Set();
  for (const term of terms) {
    const tagOnly = term.startsWith('#');
    const key = searchKey(tagOnly ? term.slice(1) : term);
    if (!key) continue;
    const inTags = tagKeys.some((tag) => tag.includes(key));
    if (tagOnly) {
      if (!inTags) return null;
      continue;
    }
    const matching = items.filter((item) => searchKey(item.text).includes(key) || (item.type && searchKey(item.type).includes(key)));
    for (const item of matching) hits.add(item);
    if (!matching.length && !inTags && !searchKey(name).includes(key) && !index?.notes?.includes(key)) return null;
  }
  return { hits: [...hits] };
}
