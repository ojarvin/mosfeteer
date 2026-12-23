/**
 * Work that waits for the end of a press. A press on a control first takes
 * the focus from the field that was edited, and the edit applies then. When
 * that edit rebuilds the control under the pointer, the browser sends no
 * click, and the press is lost. The Tab key has the same problem: its next
 * field is gone. So a rebuild waits until the press is over.
 */

/** A finger can lift with no click after it. The wait ends then, in ms. */
const CLICK_WAIT_MS = 400;

let pressing = false;
let timer = 0;
const waiting = new Set();

function release() {
  clearTimeout(timer);
  pressing = false;
  const runs = [...waiting];
  waiting.clear();
  for (const run of runs) run();
}

function releaseIn(ms) {
  clearTimeout(timer);
  timer = setTimeout(release, ms);
}

function press() {
  clearTimeout(timer);
  pressing = true;
}

if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', press, true);
  window.addEventListener('pointerup', () => releaseIn(CLICK_WAIT_MS), true);
  window.addEventListener('pointercancel', () => releaseIn(0), true);
  window.addEventListener('click', () => { if (pressing) releaseIn(0); }, true);
  window.addEventListener('keydown', (ev) => { if (ev.key === 'Tab') { press(); releaseIn(0); } }, true);
}

/** Run `run` now, or after the press that goes on. The same function waits
 *  one time only. */
export function afterPress(run) {
  if (pressing) waiting.add(run);
  else run();
}
