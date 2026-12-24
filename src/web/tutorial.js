// The tutorials: a five-transistor OTA drawn step by step (the first
// drawing), a switched-capacitor integrator's clock, beats and analysis, and
// a first-order delta-sigma modulator's signal-flow analysis. The last two
// start from a drawing of their own and assume the basics. Each is optional
// and self-contained. A step is checked from the drawing's structure (which
// parts exist, which pins share a net), never from exact coordinates, or --
// where it is about a window -- from what the editor shows (`ui`), so any
// sensible layout completes it; `touch` is a step's text for a finger. The marked spots are only suggestions.
// Everything here is pure; the editor draws the card and targets.

import { Circuit, INTERFACE_PIN_TYPES } from '../core/model.js';
import { runCommand } from '../core/commands.js';
import { samePhase, switchGroupKey, switchPhase } from '../core/beats.js';
import { drawnTimingDiagram, existingTimingDiagram, timingPairs, timingRowSources, timingStates } from '../core/timing-diagram.js';

const NMOS = new Set(['nmos', 'nmosb']);
const PMOS = new Set(['pmos', 'pmosb']);

// Suggested spots, as a textbook 5T OTA: the tail at the bottom, the input
// pair above it with gates facing out, and the mirror loads on top with gates
// facing each other, each row eight cells from the next.
export const TUTORIAL_TARGETS = Object.freeze({
  tail: [{ type: 'nmos', x: 0, y: 320, mirrorX: false, caption: 'NMOS (tail)' }],
  pair: [
    { type: 'nmos', x: -240, y: 0, mirrorX: false, caption: 'NMOS' },
    { type: 'nmos', x: 240, y: 0, mirrorX: true, caption: 'NMOS, mirrored' },
  ],
  loads: [
    { type: 'pmos', x: -240, y: -320, mirrorX: true, caption: 'PMOS, mirrored' },
    { type: 'pmos', x: 240, y: -320, mirrorX: false, caption: 'PMOS' },
  ],
});

function netId(circuit, comp, term) {
  if (!comp) return null;
  try { return circuit.netOfTerminal({ comp: comp.refdes, term })?.id || null; } catch { return null; }
}

function netHas(circuit, id, predicate) {
  const net = id && circuit.nets.get(id);
  return !!net && net.terminals.some((terminal) => predicate(circuit.components.get(terminal.comp)));
}

/** The OTA's roles as found in the drawing: which parts are the tail, the
 *  input pair, and the loads. Missing roles are null. */
function tutorialRoles(circuit) {
  const parts = [...circuit.components.values()];
  const nmos = parts.filter((c) => NMOS.has(c.type));
  const pmos = parts.filter((c) => PMOS.has(c.type));
  const byX = (a, b) => a.transform.x - b.transform.x;
  // The input pair: two NMOS on one row with a third NMOS below them.
  let pair = null;
  let tail = null;
  for (const a of nmos) {
    for (const b of nmos) {
      if (a === b || a.transform.y !== b.transform.y || a.transform.x >= b.transform.x) continue;
      const below = nmos.filter((c) => c !== a && c !== b && c.transform.y > a.transform.y)
        .sort((c, d) => Math.abs(c.transform.x - (a.transform.x + b.transform.x) / 2)
          - Math.abs(d.transform.x - (a.transform.x + b.transform.x) / 2))[0];
      if (below && !pair) {
        pair = [a, b];
        tail = below;
      }
    }
  }
  // The loads: two PMOS on one row above the pair, gates facing each other.
  let loads = null;
  for (const a of pmos) {
    for (const b of pmos) {
      if (a === b || a.transform.y !== b.transform.y || a.transform.x >= b.transform.x) continue;
      if (pair && a.transform.y >= pair[0].transform.y) continue;
      const inward = a.terminalWorld('g').x > a.transform.x && b.terminalWorld('g').x < b.transform.x;
      if (inward && !loads) loads = [a, b].sort(byX);
    }
  }
  return { tail, pair, loads, nmos, pmos };
}

const SUPPLY = (c) => c?.type === 'supply';
const GROUND = (c) => c?.type === 'ground';
const PORT = (c) => INTERFACE_PIN_TYPES.has(c?.type);

export const TUTORIAL_STEPS = Object.freeze([
  {
    id: 'tail',
    title: 'Place the tail transistor',
    text: 'Press **i** and type **nmos**. Press **Enter**. Then click the marked position at the bottom. To see all keys, press **?** at any time.',
    touch: 'Tap **Insert** and then **NMOS transistor**. Drag on the drawing to move the part. Let go when the part is on the marked position.',
    targets: 'tail',
    done: (circuit, roles) => roles.nmos.length >= 1,
  },
  {
    id: 'pair',
    title: 'Place the input pair',
    text: 'Put two more NMOS in one row above the tail. To put a mirrored pair, hold **Alt** when you put the part. Move away from the axis and click one time.',
    touch: 'Insert two more NMOS in one row above the tail. For the right one, tap **Mirror** above the tools before you drag it.',
    targets: 'pair',
    done: (circuit, roles) => !!roles.pair,
  },
  {
    id: 'loads',
    title: 'Place the PMOS loads',
    text: 'Put two PMOS in one row at the top, with their gates toward each other. You can use **Alt** again. You can also mirror a part with **Shift+R**.',
    touch: 'Insert two **PMOS transistor** parts in one row at the top. Their gates must be toward each other. Tap **Mirror** for the left one.',
    targets: 'loads',
    done: (circuit, roles) => !!roles.loads,
  },
  {
    id: 'tail-wire',
    title: 'Wire the tail',
    text: 'Press **w**. Connect the sources of the pair to the drain of the tail. If you hold **Alt**, the cursor goes to the nearest pin.',
    touch: 'Tap **Wire**. Drag from the source of each pair transistor to the drain of the tail. Two fingers zoom and move the drawing.',
    done: (circuit, { pair, tail }) => {
      const net = netId(circuit, tail, 'd');
      return !!net && netId(circuit, pair?.[0], 's') === net && netId(circuit, pair?.[1], 's') === net;
    },
  },
  {
    id: 'load-wires',
    title: 'Wire the loads',
    text: 'Connect the drain of each pair transistor to the PMOS drain above it. You can also drag from a pin to start a wire.',
    touch: 'Drag from the drain of each pair transistor to the PMOS drain above it.',
    done: (circuit, { pair, loads }) => {
      const left = netId(circuit, pair?.[0], 'd');
      const right = netId(circuit, pair?.[1], 'd');
      return !!left && !!right && left !== right
        && left === netId(circuit, loads?.[0], 'd') && right === netId(circuit, loads?.[1], 'd');
    },
  },
  {
    id: 'mirror',
    title: 'Make the current mirror',
    text: 'Connect the two PMOS gates together. Then connect them to the drain of the left PMOS.',
    touch: 'Drag from one PMOS gate to the other. Then drag from a gate to the drain of the left PMOS.',
    done: (circuit, { loads }) => {
      const gates = netId(circuit, loads?.[0], 'g');
      return !!gates && gates === netId(circuit, loads?.[1], 'g')
        && [netId(circuit, loads[0], 'd'), netId(circuit, loads[1], 'd')].includes(gates);
    },
  },
  {
    id: 'rails',
    title: 'Add the supply and ground',
    text: 'Insert a **supply** above the PMOS sources and a **ground** below the tail source. Connect them with wires.',
    touch: 'Insert a **Supply** above each PMOS and a **Ground** below the tail. Then tap **Wire** and connect them to the sources.',
    done: (circuit, { loads, tail }) => !!loads
      && loads.every((load) => netHas(circuit, netId(circuit, load, 's'), SUPPLY))
      && netHas(circuit, netId(circuit, tail, 's'), GROUND),
  },
  {
    id: 'pins',
    title: 'Add the pins',
    text: 'Insert **port**, **input**, or **output** pins on the two input gates and on the tail gate (the bias). Also insert one on the output, the right drain.',
    touch: 'Insert an **Input port** for the two input gates and for the tail gate (the bias). Insert an **Output port** for the right drain. Connect them with wires.',
    done: (circuit, { pair, tail, loads }) => {
      if (!pair || !tail || !loads) return false;
      const gates = netId(circuit, loads[0], 'g');
      const output = [netId(circuit, loads[0], 'd'), netId(circuit, loads[1], 'd')].find((id) => id && id !== gates);
      return [netId(circuit, pair[0], 'g'), netId(circuit, pair[1], 'g'), netId(circuit, tail, 'g'), output]
        .every((id) => netHas(circuit, id, PORT));
    },
  },
  {
    id: 'label',
    title: 'Name a net',
    text: 'Press **l** and click a wire to put a net label. Then type a name, for example **X** for the mirror node.',
    touch: 'Hold **Labels** and tap **Net label**. Type a name, for example **X**. Then tap the wire of the mirror node.',
    done: (circuit) => [...circuit.labels.values()].some((label) => label.netId),
  },
  {
    id: 'highlight',
    title: 'Highlight a net',
    text: 'Press **9** and click a wire. The full net shows in a color. Click again to change the color. Press **8** to remove the colors.',
    touch: 'Tap **Tools → Highlight** and tap a wire. The full net shows in a color. Tap again to change the color.',
    done: (circuit) => circuit.netHighlights.size > 0,
  },
]);

// ----- a switched-capacitor integrator: clock, beats, analysis ---------------

/** The stray-insensitive integrator, drawn but not yet clocked: no phases
 *  on its switches. S1 and S3 sample V_IN onto C_S, S2 and S4 dump it into
 *  the virtual ground. */
function scIntegratorDrawing() {
  const circuit = new Circuit();
  for (const line of [
    'add input VIN --at -1240 0', 'add switch_open S1 --at -1040 0', 'add capacitor CS --at -640 0',
    'add switch_open S4 --at -240 0', 'add opamp U1 --at 200 40 --mirrorY', 'add output VOUT --at 640 40',
    'add switch_open S2 --at -840 160 --rot 90', 'add ground G1 --at -840 320',
    'add switch_open S3 --at -440 160 --rot 90', 'add ground G2 --at -440 320',
    'add ground G3 --at -40 160', 'add capacitor CF --at 200 -160',
    'connect VIN.p S1.a', 'connect S1.b CS.a', 'connect S2.a CS.a', 'connect S2.b G1.gnd',
    'connect CS.b S4.a', 'connect S3.a CS.b', 'connect S3.b G2.gnd', 'connect S4.b U1.im',
    'connect U1.ip G3.gnd', 'connect CF.a U1.im', 'connect CF.b U1.o', 'connect U1.o VOUT.p',
  ]) runCommand(circuit, line);
  return circuit.toJSON();
}

/** The integrator's two phases as drawn: S1 and S3's, and S2 and S4's --
 *  each pair on one phase, the two different. Null until then. */
function scPhases(circuit) {
  const key = (refdes) => {
    const component = circuit.components.get(refdes);
    return component && switchPhase(component) ? switchGroupKey(component) : null;
  };
  const [a, b, c, d] = ['S1', 'S3', 'S2', 'S4'].map(key);
  return a && b && c && d && a === b && c === d && a !== c ? { sample: a, transfer: c } : null;
}

/** Whether the timing diagram keeps phases `a` and `b` (keys) apart with a
 *  gap. */
function keptApart(circuit, a, b) {
  const rows = timingRowSources(circuit);
  const [x, y] = [a, b].map((key) => rows.findIndex((row) => samePhase(row.key, key)));
  return timingPairs(rows, existingTimingDiagram(circuit).gaps).some((pair) => pair.includes(x) && pair.includes(y));
}

const SC_STEPS = Object.freeze([
  {
    id: 'phases',
    title: 'Give the switches their phases',
    text: 'S1 and S3 sample V_IN onto C_S. S2 and S4 move the charge into the virtual ground. Select S1 and S3. Right-click one of them and choose **Phase → New phase…**. Type **$\\varphi_1$**. Then give S2 and S4 the phase **$\\varphi_2$** in the same way.',
    touch: 'S1 and S3 sample V_IN onto C_S. Then S2 and S4 move the charge. Tap **Tools → Select more**, S1, and S3. Tap **⋯** above the tools and **Phase → New phase…**. Type **P1**. Tap **⊗** to clear the selection. Give S2 and S4 the phase **P2** in the same way.',
    done: (circuit) => !!scPhases(circuit),
  },
  {
    id: 'clock',
    title: 'Draw the clock',
    text: 'Press **Shift+K** to open the timing editor. It has one row for each phase. Click a slot to make it high or low. Make φ1 high in the first slot and φ2 high in the second slot. Under **Non-overlap**, tick the pair φ1 and φ2. Then press **Annotate**. The clock shows below the drawing, with a gap between the phases.',
    touch: 'Tap **⋯** at the top, then **Windows and beats → Timing diagram**. Tap the first slot of P1. Tap the empty slot after it in row P2, then **High**. Tap the second slot of P1 to make it low. Below, tick P1 and P2 under **Non-overlap**. Then tap **Annotate**.',
    done: (circuit) => {
      const phases = scPhases(circuit);
      const states = phases && timingStates(circuit);
      return !!states && states.some((state) => state.closed.has(phases.sample)) && states.some((state) => state.closed.has(phases.transfer))
        && !states.some((state) => state.closed.has(phases.sample) && state.closed.has(phases.transfer))
        && keptApart(circuit, phases.sample, phases.transfer) && !!drawnTimingDiagram(circuit);
    },
  },
  {
    id: 'span',
    title: 'Show the non-overlap time',
    text: 'Click the bar where φ1 goes low, between its slots. Press **s**, then click where φ2 goes high. This adds a span between the two edges. Type **$t_{nov}$** in the field of the span in the list of the editor.',
    touch: 'Tap the line between the two slots of P1, where P1 goes low. Tap **Span** below. Then tap the same line in row P2. Type **tnov** in the field of the span.',
    done: (circuit) => (drawnTimingDiagram(circuit)?.spans.length || 0) > 0,
  },
  {
    id: 'beats',
    title: 'Make the beats',
    text: 'Press **Make beats** in the timing editor. This makes one beat for each state of the clock. Each beat closes the switches of the phases that are high.',
    touch: 'Tap **Make beats** at the end of the timing editor. This makes one beat for each state of the clock. Each beat closes the switches of the phases that are high.',
    done: (circuit) => (circuit.beats?.length || 0) >= 2,
  },
  {
    id: 'step',
    title: 'Step through the clock',
    text: 'Close the timing editor with **Shift+K**. Go through the beats with **Alt+→**. Open switches show as open. The parts that they disconnect are dim.',
    touch: 'Tap beat **1** and then beat **2** in the **Beats** window. Open switches show as open. The parts that they disconnect are dim.',
    shown: true,
    done: (circuit, roles, ui) => (ui.activeBeat ?? -1) >= 1,
  },
  {
    id: 'derive',
    title: 'Find H(z)',
    text: 'Press **Shift+S**. The analysis window opens in **Switched-cap** mode and shows the states of the clock. Press **Derive** to find the exact H(z).',
    touch: 'Tap **⋯** at the top, then **Windows and beats → Analysis**. The window opens in **Switched-cap** mode. Tap **Derive**. To see the exact H(z), tap **Switched-capacitor analysis** above the window and scroll down.',
    shown: true,
    done: (circuit, roles, ui) => !!ui.scEquation,
  },
  {
    id: 'finite-gain',
    title: 'Give the op-amp a finite gain',
    text: 'Right-click the op-amp. Choose **Small-signal attributes → Opamp model → Finite gain A**. Press **Derive** again. Now H(z) contains A. The integrator leaks, and its pole is inside the unit circle.',
    touch: 'Tap the title of the window to fold it. Tap the op-amp, then **⋯** above the tools. Choose **Small-signal attributes → Opamp model → Finite gain A**. Tap the title again and press **Derive**. Now H(z) contains A.',
    done: (circuit, roles, ui) => circuit.components.get('U1')?.analysis?.model === 'finite-gain' && /A/.test(ui.scEquation || ''),
  },
]);

// ----- a first-order delta-sigma modulator: signal-flow analysis ------------

/** The modulator's parts, its forward path and feedback not yet wired: the
 *  input into a sum, a gain a, a delaying integrator z^-1 / (1 - z^-1),
 *  and a quantizer to the output. The sum's inputs are all positive: making
 *  the feedback negative is a step. */
function sdmDrawing() {
  const circuit = new Circuit();
  for (const line of [
    'add input U --at -1200 0', 'add signal_sum S1 --at -800 0', 'add gain K1 --at -400 0 --value a',
    'add tf_z H1 --at 0 0 --value "tf([0 1], [1 -1])"', 'add quantizer QZ1 --at 400 0', 'add output V --at 800 0',
    'connect U.p S1.w', 'connect QZ1.out V.p',
  ]) runCommand(circuit, line);
  return circuit.toJSON();
}

const SDM_STEPS = Object.freeze([
  {
    id: 'forward',
    title: 'Wire the forward path',
    text: 'Connect the output of the sum to the gain **a**. Connect the gain to the integrator H(z), and the integrator to the quantizer. Drag from a pin, or press **w**.',
    touch: 'Tap **Wire**. Drag from the output of the sum to the gain **a**. Then connect the gain to the integrator H(z), and the integrator to the quantizer. Two fingers zoom the drawing.',
    done: (circuit) => {
      const net = (ref, term) => (circuit.components.get(ref) ? netId(circuit, circuit.components.get(ref), term) : null);
      const joined = (a, b) => !!a && a === b;
      return joined(net('S1', 'e'), net('K1', 'in')) && joined(net('K1', 'out'), net('H1', 'in')) && joined(net('H1', 'out'), net('QZ1', 'in'));
    },
  },
  {
    id: 'feedback',
    title: 'Close the loop with negative feedback',
    text: 'Connect the output back to the lower (south) input of the sum. A sum adds its inputs, but the feedback must be negative. Right-click the sum and choose **Input polarity → s input → Negative**. A − shows next to the input.',
    touch: 'Drag from the output V to the lower input of the sum. The feedback must be negative. Tap **Select** and then the sum. Tap **⋯** above the tools and choose **Input polarity → s input → Negative**.',
    done: (circuit) => {
      const quantizer = circuit.components.get('QZ1');
      const sum = circuit.components.get('S1');
      const out = quantizer && netId(circuit, quantizer, 'out');
      return !!out && out === (sum && netId(circuit, sum, 's')) && !!sum.negativeInputs?.has('s');
    },
  },
  {
    id: 'derive',
    title: 'Find the STF and the NTF',
    text: 'Press **Shift+S**. The analysis window opens in **Signal flow** mode. Press **Derive**. You get the signal transfer function from U and the noise transfer function from the quantizer error, **E_QZ1**.',
    touch: 'Tap **⋯** at the top, then **Windows and beats → Analysis**. The window opens in **Signal flow** mode. Tap **Derive**. You get the STF from U and the NTF from the quantizer error, **E_QZ1**.',
    shown: true,
    done: (circuit, roles, ui) => (ui.signalFlowResults || 0) >= 2,
  },
  {
    id: 'coefficient',
    title: 'Move a coefficient',
    text: 'Under **Coefficients**, drag the slider of **a**. The poles move and the plots change. The equations stay symbolic. When a = 1, the NTF is 1 − z⁻¹.',
    touch: 'Tap **Signal-flow analysis** above the window. Scroll down to **Coefficients** and drag the slider of **a**. The poles move and the plots change. When a = 1, the NTF is 1 − z⁻¹.',
    done: (circuit) => {
      const value = circuit.analysisValues?.coefficients?.a;
      return Number.isFinite(value) && value !== 1;
    },
  },
  {
    id: 'time',
    title: 'See the signals in time',
    text: 'In the Plots window (**Shift+W**), open the **Time** tab. It shows a sine wave through the modulator and the output of the quantizer around it.',
    touch: 'Tap **Plots** above the window and open the **Time** tab. It shows a sine wave through the modulator and the output of the quantizer around it.',
    shown: true,
    done: (circuit, roles, ui) => ui.plotsTab === 'Time',
  },
  {
    id: 'annotate',
    title: 'Put the graph on the drawing',
    text: 'Go back to **Magnitude** and press **Annotate**. The responses show below the drawing, with their names in their colors.',
    touch: 'Go back to **Magnitude**. Scroll down and tap **Annotate**. The responses show below the drawing, with their names in their colors.',
    done: (circuit) => [...circuit.labels.values()].some((label) => label.plot?.kind === 'response'),
  },
]);

/** Each tutorial, as Learn lists them. `start` is the drawing it begins
 *  from (none: a blank page); `targets` its marked spots; `roles` what its
 *  steps find in the drawing; `finish(skipped)` the card's last words. */
export const TUTORIALS = Object.freeze([
  {
    id: 'ota',
    title: 'Draw a five-transistor OTA',
    card: '5T OTA',
    name: 'tutorial-5t-ota',
    blurb: 'This takes about five minutes, in a new design. You put the transistors, connect them, add the rails and ports, and name the nets. The card shows the position of each part.',
    steps: TUTORIAL_STEPS,
    targets: TUTORIAL_TARGETS,
    roles: tutorialRoles,
    done: 'You drew a 5T OTA!',
    finish: 'Next, press **x** for a design check. To find the gain and the output impedance with **Analysis** (Shift+S), make the tail node and the mirror node AC ground. Right-click each wire and choose **Small-signal attributes → DC bias / AC ground**. **?** shows all keys.',
    finishTouch: 'Next, tap **⋯** at the top and **Check the design**. To find the gain with **Analysis**, make the tail node and the mirror node AC ground. Tap each wire, then **⋯** above the tools and **Small-signal attributes → DC bias / AC ground**.',
  },
  {
    id: 'switched-cap',
    title: 'Clock a switched-capacitor integrator',
    card: 'SC integrator',
    name: 'tutorial-sc-integrator',
    blurb: 'The integrator is already drawn. You give its switches their phases, draw the clock, go through the clock as beats, and find its H(z). You must know the basics.',
    start: scIntegratorDrawing,
    steps: SC_STEPS,
    done: 'You clocked and analyzed an SC integrator!',
    finish: 'To see the kT/C noise, tick **Noise** in the analysis window. To present the beats, press **Shift+F5**.',
    finishTouch: 'To see the kT/C noise, tick **Noise** in the analysis window. To present the beats, tap **Present** in the **Beats** window.',
  },
  {
    id: 'sdm',
    title: 'Analyze a delta-sigma modulator',
    card: 'First-order ΣΔ',
    name: 'tutorial-sdm',
    blurb: 'The blocks of a first-order modulator are already there. You close the loop, find the STF and NTF, change a coefficient, see the time signals, and annotate the graph.',
    start: sdmDrawing,
    steps: SDM_STEPS,
    done: 'You analyzed a ΣΔ modulator!',
    finish: 'Look at the **Swing** and **Loop** tabs. You can also add a second integrator to make a second-order loop.',
    finishTouch: 'Look at the **Swing** and **Loop** tabs. You can also add a second integrator to make a second-order loop.',
  },
]);

/** A tutorial by id (the OTA when there is none such). */
export function tutorialById(id) {
  return TUTORIALS.find((tutorial) => tutorial.id === id) || TUTORIALS[0];
}

/** Progress through `tutorial` (the OTA by default) for the current drawing,
 *  `ui` what the editor shows (see onboarding.js). Steps can finish in any
 *  order. A step about what a window shows (`shown`) stays done after the
 *  window changes: `seen` holds the steps that were done. `current` is the first one neither done nor skipped. */
export function tutorialProgress(circuit, skipped = new Set(), { tutorial = TUTORIALS[0], ui = {}, seen = new Set() } = {}) {
  const roles = tutorial.roles ? tutorial.roles(circuit) : {};
  const steps = tutorial.steps.map((step) => {
    let done;
    try { done = !!step.done(circuit, roles, ui); } catch { done = false; }
    if (step.shown && seen.has(step.id)) done = true;
    return { id: step.id, done, skipped: !done && skipped.has(step.id) };
  });
  const current = steps.find((step) => !step.done && !step.skipped) || null;
  return {
    steps,
    current: current ? tutorial.steps.find((step) => step.id === current.id) : null,
    doneCount: steps.filter((step) => step.done).length,
    finished: !current,
  };
}

/** The suggested spots still open for a step: a spot counts as taken after a
 *  part of the same kind stands on it. */
export function openTutorialTargets(circuit, step, tutorial = TUTORIALS[0]) {
  const targets = tutorial.targets?.[step?.targets] || [];
  const parts = [...circuit.components.values()];
  return targets.filter((target) => !parts.some((c) => c.type.startsWith(target.type)
    && c.transform.x === target.x && c.transform.y === target.y));
}

/** Split **bold** markup into text runs, for building the card safely. */
export function tutorialRuns(text) {
  return String(text).split(/(\*\*[^*]+\*\*)/).filter(Boolean)
    .map((part) => (part.startsWith('**') ? { key: true, text: part.slice(2, -2) } : { key: false, text: part }));
}
