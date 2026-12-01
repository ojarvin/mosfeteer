/**
 * A plot's panes (core/plot-panes.js) in a window: one interactive plot
 * (plot-view.js) per pane, in the plot's grid. A shared axis pans and
 * zooms every pane together and is numbered only on the outside, as on
 * the drawing. The markers are the plot's: each pane shows its own
 * (core/plot-spec.js paneSpecs), and one dragged or added there is the
 * plot's again. While a trace is dragged over it, `dropAt` says where it
 * would go -- into a pane, or into a new pane on a side of it -- and
 * `showDrop` shades that part of the pane. A pane's number, dragged onto
 * another pane, swaps the two (`onSwap`).
 */

import { createPlotView } from './plot-view.js';
import { element as el } from './dom.js';

/** How far in from a pane's edge (of its size) a drop makes a new pane there. */
const EDGE = 0.28;

/** A marker moved in a pane: the plot's own, at its new place. */
const moved = (old, next) => ({ ...old, ...(next.x !== undefined ? { x: next.x } : {}), ...(next.y !== undefined ? { y: next.y } : {}), ...(next.trace !== undefined ? { trace: next.trace } : {}) });

/**
 * The grid. `height` is one row's height in pixels (the whole grid at
 * least `minHeight`); `onCursors(cursors)` hears the plot's markers moved
 * or added; `onSwap(a, b)` hears pane a's number dropped on pane b. Returns `{ el, set(grid, cursors), zooms(), zoomTo(views),
 * addCursor(kind), spec(), dropAt(x, y, accept), showDrop(drop),
 * highlight(k), dispose() }`.
 */
export function createPaneGrid({ height = 260, rowHeight = 190, wheel = 'always', className = '', onCursors = null, onSwap = null } = {}) {
  const host = el('div', { class: `plot-pane-grid${className ? ` ${className}` : ''}` });
  const shade = el('div', { class: 'plot-pane-drop', hidden: true });
  let views = [];
  let grid = null;
  let cursors = [];
  let shape = '';
  let hovered = 0;

  const dispose = () => { for (const view of views) view.dispose(); views = []; };
  /** Mark pane `k` (the picked trace's), or none with -1. */
  let lit = -1;
  function highlight(k) {
    lit = k;
    views.forEach((view, j) => view.el.classList.toggle('plot-pane-lit', views.length > 1 && j === k));
  }

  /** One plot per pane, made again when the grid's shape changes. */
  function build() {
    dispose();
    host.replaceChildren();
    const { rows, cols, share } = grid;
    host.style.gridTemplateRows = `repeat(${rows}, 1fr)`;
    host.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
    host.style.height = `${rows === 1 ? height : Math.max(height, rows * rowHeight)}px`;
    views = grid.panes.map((entry, k) => {
      const view = createPlotView({
        fill: true, wheel, xAxis: entry.x.numbers, yAxis: entry.y.numbers, className: 'plot-pane',
        onCursors: onCursors && ((next) => {
          const mine = grid.panes[k].cursors;
          const all = cursors.map((c, i) => (mine.includes(i) && next[mine.indexOf(i)] ? moved(c, next[mine.indexOf(i)]) : c));
          // One added here: in this pane (a vertical line on a shared x is every pane's).
          for (const added of next.slice(mine.length)) all.push(added.kind === 'point' || k === 0 || (added.kind === 'vertical' && grid.share.x) ? added : { ...added, pane: k });
          onCursors(all);
        }),
      });
      view.el.style.gridRow = String(entry.row + 1);
      view.el.style.gridColumn = String(entry.col + 1);
      view.el.addEventListener('pointerenter', () => { hovered = k; });
      // Several: each numbered, as its traces' rows say.
      if (grid.panes.length > 1) {
        const number = el('span', { class: 'plot-pane-number', text: String(k + 1), 'aria-hidden': 'true', ...(onSwap ? { title: 'Drag onto another subplot to swap them (Alt+Shift+arrows)' } : {}) });
        if (onSwap) number.addEventListener('pointerdown', (ev) => dragNumber(ev, k));
        view.el.append(number);
      }
      host.append(view.el);
      return view;
    });
    // Shared axes pan and zoom together.
    views.forEach((view, k) => view.listen((range) => {
      views.forEach((other, j) => {
        if (j === k) return;
        if (share.x) other.setXView(range);
        if (share.y && range) other.setYView(range);
      });
    }));
    host.append(shade);
  }

  /** Pane `k`'s number dragged: the pane under the pointer shaded, the two swapped when let go there. */
  function dragNumber(ev, k) {
    if (ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    const handle = ev.currentTarget;
    handle.setPointerCapture(ev.pointerId);
    let target = -1;
    const move = (e) => {
      const drop = this_.dropAt(e.clientX, e.clientY, (index) => index !== k);
      target = drop ? drop.index : -1;
      this_.showDrop(drop && { index: drop.index, side: 'into' });
    };
    const end = (e) => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      this_.showDrop(null);
      if (e.type === 'pointerup' && target >= 0) onSwap(k, target);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }

  const this_ = {
    el: host,
    highlight,
    /** Show `next` (paneSpecs of the plot) and the plot's `markers`; a
     *  grid of the same shape keeps each pane's zoom. */
    set(next, markers = []) {
      cursors = markers;
      if (!next) { grid = null; shape = ''; dispose(); host.replaceChildren(); return; }
      const nextShape = JSON.stringify([next.rows, next.cols, next.share, next.panes.map((p) => [p.row, p.col, p.x.numbers, p.y.numbers])]);
      grid = next;
      if (nextShape !== shape) { shape = nextShape; build(); highlight(lit); }
      grid.panes.forEach((entry, k) => views[k].set(entry.spec));
    },
    /** Each pane's zoom to keep, `[{ x?, y? } | null]` in its data's
     *  units: one pane's whole view when zoomed; of several, the axes
     *  zoomed in each, a shared one's on the first pane. */
    zooms() {
      if (!grid) return [];
      if (views.length === 1) return [views[0].zoom()];
      const own = views.map((view) => view.ownZoom());
      const first = (axis) => {
        const k = own.findIndex((z) => z?.[axis]);
        return k < 0 ? null : own[k][axis];
      };
      return own.map((z, k) => {
        const x = grid.share.x ? (k === 0 ? first('x') : null) : z?.x;
        const y = grid.share.y ? (k === 0 ? first('y') : null) : z?.y;
        return x || y ? { ...(x ? { x } : {}), ...(y ? { y } : {}) } : null;
      });
    },
    /** Zoom each pane as `zooms[k]` says (a shared axis as the first's). */
    zoomTo(zooms) {
      if (!grid) return;
      views.forEach((view, k) => {
        const own = zooms[k] || {};
        const first = zooms[0] || {};
        const x = grid.share.x ? first.x : own.x;
        const y = grid.share.y ? first.y : own.y;
        view.zoomTo(x || y ? { ...(x ? { x } : {}), ...(y ? { y } : {}) } : null);
      });
    },
    /** A marker of `kind` in the pane last under the pointer. */
    addCursor(kind) {
      return views[Math.min(hovered, views.length - 1)]?.addCursor(kind) || false;
    },
    /** The first pane's spec, or that of pane `k`. */
    spec: (k = 0) => views[k]?.spec() || null,
    /**
     * Where a trace dropped at the page point (x, y) goes: `{ index, side
     * }` -- 'into' pane `index`, or a new pane 'above', 'below', 'left', or
     * 'right' of it, near that edge -- or null off the grid, or where
     * `accept(index, side)` says no.
     */
    dropAt(x, y, accept = () => true) {
      for (const [index, view] of views.entries()) {
        const r = view.el.getBoundingClientRect();
        if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
        const fx = (x - r.left) / r.width;
        const fy = (y - r.top) / r.height;
        const edges = [['left', fx], ['right', 1 - fx], ['above', fy], ['below', 1 - fy]].sort((a, b) => a[1] - b[1]);
        const side = edges[0][1] < EDGE ? edges[0][0] : 'into';
        return accept(index, side) ? { index, side } : null;
      }
      return null;
    },
    /** Shade where `drop` (dropAt's) goes: the half of the pane a new one takes, or all of it. */
    showDrop(drop) {
      if (!drop) { shade.hidden = true; return; }
      const r = views[drop.index].el.getBoundingClientRect();
      const g = host.getBoundingClientRect();
      const half = { into: [0, 0, 1, 1], above: [0, 0, 1, 0.5], below: [0, 0.5, 1, 0.5], left: [0, 0, 0.5, 1], right: [0.5, 0, 0.5, 1] }[drop.side];
      Object.assign(shade.style, { left: `${r.left - g.left + half[0] * r.width}px`, top: `${r.top - g.top + half[1] * r.height}px`, width: `${half[2] * r.width}px`, height: `${half[3] * r.height}px` });
      shade.dataset.side = drop.side;
      shade.hidden = false;
    },
    dispose,
  };
  return this_;
}
