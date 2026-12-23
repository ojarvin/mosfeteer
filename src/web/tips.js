// Contextual tips: one short line in a corner of the canvas, offered when the
// user is doing something a faster way exists for. They are deliberately
// scarce. A tip waits until its situation has come up a few times, is retired
// for good after the user uses the feature (or dismisses it), is shown at most
// twice ever, and at most one an hour.
// A tip with `touch` is for a finger or a pen, and the others are for the mouse
// and the keys.
// Everything here is pure; the editor supplies the clock and the storage.

export const TIPS = Object.freeze([
  {
    id: 'wire-alt',
    trigger: 'wire-start',
    after: 2,
    retiredBy: 'terminal-snap',
    text: 'When you draw a wire, hold Alt to go to the nearest terminal or wire end.',
  },
  {
    id: 'touch-pin-drag',
    touch: true,
    trigger: 'wire-tool-start',
    after: 3,
    retiredBy: 'pin-drag',
    text: 'You can also draw a wire without the Wire tool: drag from a pin.',
  },
  {
    id: 'touch-turn',
    touch: true,
    trigger: 'touch-drag',
    after: 1,
    retiredBy: 'touch-turn',
    text: 'To turn a part that you drag, twist with a second finger. To flip it, tap beside it with that finger.',
  },
  {
    id: 'touch-undo',
    touch: true,
    trigger: 'touch-undo',
    after: 2,
    retiredBy: 'fingers-undo',
    text: 'Tap the drawing with two fingers to undo. Tap it with three fingers to redo.',
  },
  {
    id: 'touch-pick',
    touch: true,
    trigger: 'touch-select',
    after: 5,
    retiredBy: 'touch-pick',
    text: 'To select more objects, hold a finger on one object and tap the others with a second finger.',
  },
  {
    id: 'touch-ring',
    touch: true,
    trigger: 'place-repeat',
    after: 2,
    retiredBy: 'radial',
    text: 'Hold a finger on the drawing to open a ring of parts and actions.',
  },
  {
    id: 'pin-drag',
    trigger: 'wire-tool-start',
    after: 3,
    retiredBy: 'pin-drag',
    text: 'Drag from a pin to draw a wire. Drop the wire on empty space, and pick the part to connect.',
  },
  {
    id: 'place-symmetry',
    trigger: 'place-repeat',
    after: 2,
    retiredBy: 'symmetry',
    text: 'When you put a part, hold Alt to add a mirrored copy. Use this for differential pairs and current mirrors.',
  },
  {
    id: 'radial',
    trigger: 'move-start',
    after: 3,
    retiredBy: 'radial',
    text: 'Hold the right button to open a ring of parts. On a part, a pin, a wire, or a text, the ring has its actions.',
  },
  {
    id: 'knife',
    trigger: 'delete-click',
    after: 4,
    retiredBy: 'knife',
    text: 'In the delete tool, Shift-drag a stroke. This removes the wires and parts that the stroke crosses.',
  },
  {
    id: 'wire-stroke',
    trigger: 'wire-commit',
    after: 3,
    retiredBy: 'wire-stroke',
    text: 'In wire mode, Alt-drag through pins to connect them in one stroke. Release Alt to lift the pen.',
  },
  {
    id: 'net-highlight',
    trigger: 'wire-commit',
    after: 6,
    retiredBy: 'net-highlight',
    text: 'Press 9 and click a net to give it a color on the full drawing. Press 8 to remove all highlights.',
  },
  {
    id: 'switch-phase',
    trigger: 'switch-phase-set',
    after: 2,
    retiredBy: 'phase-menu',
    text: 'To set the phase of a switch, right-click it and choose Phase. Press s to switch all of that phase.',
  },
  {
    id: 'timing-diagram',
    trigger: 'switch-phase-set',
    after: 4,
    retiredBy: 'timing-open',
    text: 'Press Shift+K to open the timing diagram of the switch phases.',
  },
  {
    id: 'timing-beats',
    trigger: 'timing-drawn',
    after: 2,
    retiredBy: 'phase-beats',
    text: 'Click Make beats in the timing diagram to add one beat for each clock state.',
  },
  {
    id: 'symmetry-axis',
    trigger: 'mirrored-pair',
    after: 1,
    retiredBy: 'symmetry-axis',
    text: 'Press k to set a symmetry axis. Items that you draw on one side are also drawn on the other side.',
  },
  {
    id: 'arrange-like',
    trigger: 'cell-selected',
    after: 1,
    retiredBy: 'arrange',
    text: 'Press Shift+Q to arrange the selected parts as in your other drawings of the same parts.',
  },
  {
    id: 'arrange-suggestions',
    trigger: 'arrange',
    after: 1,
    retiredBy: 'arrange-suggestions-on',
    text: 'Switch on Settings → Arrange suggestions. Then, when you complete a pair, press Tab to arrange it as before.',
  },
  {
    id: 'paste-style',
    trigger: 'style-set',
    after: 3,
    retiredBy: 'style-paste',
    text: 'To copy the color and width of a part, press Ctrl+C on it. Then press Ctrl+Shift+V on the other parts.',
  },
  {
    id: 'built-in-drawings',
    trigger: 'arrange-built-in',
    after: 1,
    retiredBy: 'built-in-drawings-open',
    text: 'Learn → Symbols → Built-in drawings shows the cells that Shift+Q uses when your designs have none.',
  },
]);

export const TIP_COOLDOWN_MS = 60 * 60 * 1000;
export const TIPS_PER_SESSION = 3;
export const TIP_MAX_SHOWS = 2;

const TIP_EVENTS = new Set(TIPS.flatMap((tip) => [tip.trigger, tip.retiredBy]));

/** The persisted part of the tip state, normalized from whatever was stored. */
export function loadTipState(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const ids = new Set(TIPS.map((tip) => tip.id));
  const counts = (value, keys) => Object.fromEntries(Object.entries(value && typeof value === 'object' ? value : {})
    .filter(([key, n]) => keys.has(key) && Number.isFinite(n) && n > 0));
  return {
    off: data.off === true,
    retired: [...new Set((Array.isArray(data.retired) ? data.retired : []).filter((id) => ids.has(id)))],
    shown: counts(data.shown, ids),
    seen: counts(data.seen, TIP_EVENTS),
  };
}

/** Tip bookkeeping for one editor session over a persisted state. */
export class TipBook {
  constructor(state = {}) {
    this.state = loadTipState(state);
    this.sessionShown = [];
    this.lastShownAt = -Infinity;
  }

  /** Record that `event` happened at `now` (ms). Returns the tip to show, or
   *  null. Using a feature retires its tip before anything else is decided.
   *  `touch`: the user works with a finger or a pen. `quiet`: no tip can
   *  show now, so none is counted as shown. */
  note(event, now, { touch = false, quiet = false } = {}) {
    if (!TIP_EVENTS.has(event)) return null;
    const { state } = this;
    state.seen[event] = (state.seen[event] || 0) + 1;
    for (const tip of TIPS) if (tip.retiredBy === event) this.retire(tip.id);
    if (quiet || state.off || this.sessionShown.length >= TIPS_PER_SESSION || now - this.lastShownAt < TIP_COOLDOWN_MS) return null;
    const tip = TIPS.find((candidate) => candidate.trigger === event
      && !!candidate.touch === touch
      && !state.retired.includes(candidate.id)
      && !this.sessionShown.includes(candidate.id)
      && (state.shown[candidate.id] || 0) < TIP_MAX_SHOWS
      && state.seen[event] >= candidate.after);
    if (!tip) return null;
    state.shown[tip.id] = (state.shown[tip.id] || 0) + 1;
    this.sessionShown.push(tip.id);
    this.lastShownAt = now;
    return tip;
  }

  retire(id) {
    if (!this.state.retired.includes(id)) this.state.retired.push(id);
  }

  setOff(off) {
    this.state.off = !!off;
  }

  toJSON() {
    return { ...this.state, retired: [...this.state.retired], shown: { ...this.state.shown }, seen: { ...this.state.seen } };
  }
}
