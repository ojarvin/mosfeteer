/**
 * The handle on an edge of a panel that sets its size: dragged, or moved by
 * the arrow keys (Shift: a larger step). A double-click gives the panel its
 * own size again. The size is kept in this browser.
 */

/** Make `handle` size `panel` through the CSS variable `cssVar`. It is on
 *  the panel's left edge (`axis` 'x', its width) or its top edge ('y', its
 *  height). `max()` is the largest size now; `onStart` runs before a size
 *  changes. */
export function bindResizer(panel, handle, { key, cssVar, axis = 'x', min, max, onStart = null }) {
  if (!panel || !handle) return;
  const size = () => panel.getBoundingClientRect()[axis === 'x' ? 'width' : 'height'];
  const at = (ev) => (axis === 'x' ? ev.clientX : ev.clientY);
  const show = (value) => {
    panel.style.setProperty(cssVar, `${value}px`);
    handle.setAttribute('aria-valuenow', String(value));
  };
  const setSize = (value, persist = true) => {
    if (value == null) {
      panel.style.removeProperty(cssVar);
      handle.removeAttribute('aria-valuenow');
      try { localStorage.removeItem(key); } catch { /* storage unavailable */ }
      return;
    }
    const next = Math.round(Math.min(Math.max(min, max()), Math.max(min, value)));
    show(next);
    if (persist) {
      try { localStorage.setItem(key, String(next)); } catch { /* storage unavailable */ }
    }
  };
  try {
    const saved = Number(localStorage.getItem(key));
    if (saved) show(Math.max(min, saved));
  } catch { /* storage unavailable */ }
  handle.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    handle.setPointerCapture(ev.pointerId);
    onStart?.();
    const start = at(ev);
    const startSize = size();
    let moved = false;
    panel.classList.add('resizing');
    const move = (moveEv) => {
      moved = moved || at(moveEv) !== start;
      if (moved) setSize(startSize + start - at(moveEv), false);
    };
    const end = () => {
      panel.classList.remove('resizing');
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      if (moved) setSize(size());
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  });
  handle.addEventListener('dblclick', () => setSize(null));
  const [larger, smaller] = axis === 'x' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
  handle.addEventListener('keydown', (ev) => {
    if (ev.key !== larger && ev.key !== smaller) return;
    ev.preventDefault();
    ev.stopPropagation();
    onStart?.();
    const step = ev.shiftKey ? 64 : 16;
    setSize(size() + (ev.key === larger ? step : -step));
  });
}
