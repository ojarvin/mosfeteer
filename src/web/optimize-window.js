/**
 * The window a coefficient search runs in (optimize-ui.js: the optimizer
 * and the rounding): one small floating window over the drawing, so it is
 * plain that this is the run. It shows the specs' transfer functions at the
 * numbers the run started from (gray) and at its best so far (in color),
 * redrawn as each new best is found, with the progress bar, the status
 * line, and Stop -- which turns to Close when the run is over. Closing the
 * window leaves the run going; its progress then shows in the analysis
 * window again (`onClose`).
 */

import { canvasEl } from './elements.js';
import { PLACE, floatingWindow } from './floating-window.js';
import { createPlotView } from './plot-view.js';
import { element as el } from './dom.js';
import { busyIndicator } from './busy-indicator.js';

/** The least height of the window as a half sheet on a phone, in px: room for
 *  a plot that is easy to read above the progress, the status, and Stop. */
const SHEET_MIN_PX = 320;

let open = null;

/**
 * Open the run window. `title` names the run ("Optimizer", "Rounding");
 * `plotAt({ start, best })` returns the plot's spec (plot-spec.js) for the numbers
 * given -- role 'start' or 'best' -- or null; `onStop` stops the run;
 * `onClose` is told when the window closes; `legend` says what the plot
 * shows (blank: nothing). Returns `{ say(text, error),
 * progress(fraction), best(values), done(text, error), isOpen() }`.
 */
export function openRunWindow({ title, plotAt, onStop, onClose = () => {}, legend: legendText = 'Gray: where it started. Color: the best so far.' }) {
  open?.dispose();
  let finished = false;
  let startValues = null;
  const status = el('p', { class: 'field-hint run-window-status', 'aria-live': 'polite', text: 'Preparing...' });
  const bar = el('progress', { class: 'run-window-progress', max: '1', value: '0' });
  // The plot takes whatever room the window has: resize it for a larger one.
  const plotView = createPlotView({ height: 220, fill: true });
  const plot = el('div', { class: 'run-window-plot' }, [plotView.el]);
  const legend = el('p', { class: 'field-hint run-window-legend', text: legendText });
  // The dots beside the title when the search runs.
  const busy = busyIndicator({ label: 'Running' });
  busy.set('run', true);
  const stop = el('button', { type: 'button', class: 'run-window-stop', text: 'Stop', onclick: () => (finished ? dispose() : onStop()) });
  const dialog = el('section', { class: 'floating-window run-window', 'aria-labelledby': 'run-window-title' }, [
    el('header', { class: 'floating-window-header' }, [
      el('h2', { id: 'run-window-title', class: 'floating-window-title', text: title }),
      busy.el,
      el('button', { type: 'button', class: 'floating-window-close', 'aria-label': `Close the ${title.toLowerCase()} window`, title: 'Close', text: '×' }),
    ]),
    el('div', { class: 'run-window-body' }, [plot, legend, bar]),
    // The status is beside Stop: the two stay in view in a short sheet.
    el('div', { class: 'dialog-actions run-window-actions' }, [status, stop]),
  ]);
  let closed = false;
  function dispose() {
    if (closed) return;
    closed = true;
    dialog.remove();
    plotView.dispose();
    if (open?.dialog === dialog) open = null;
    onClose();
  }
  dialog.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') dispose();
  });
  canvasEl.closest('.canvas-pane').append(dialog);
  const handle = floatingWindow(dialog, { key: 'run', onClose: dispose, place: PLACE.topCenter, resizable: true, help: 'optimize', sheetMin: SHEET_MIN_PX });
  handle.place();
  open = { dialog, dispose };

  const draw = (values) => {
    const spec = plotAt({ start: startValues, best: values });
    plotView.set(spec);
    plot.hidden = !spec;
    legend.hidden = !spec || !legendText;
  };
  return {
    start(values) { startValues = values; draw(null); },
    say(text, error = false) { status.textContent = text; status.classList.toggle('analysis-error', error); },
    progress(fraction) { bar.value = fraction; },
    isOpen: () => !closed,
    best(values) { draw(values); },
    done(text, error = false) {
      finished = true;
      busy.set('run', false);
      status.textContent = text;
      status.classList.toggle('analysis-error', error);
      bar.value = 1;
      stop.textContent = 'Close';
      stop.classList.add('primary-action');
    },
  };
}
