/** Display names and extra search words for the insert menu, keyed by symbol type. */
/** A part's name short enough for a radial tile: the parenthetical and the
 *  words each sibling shares go (the full name stays in the tooltip). */
export function shortPlacementLabel(type) {
  const label = PLACEMENT_LABELS[type] || String(type).replace(/_/g, ' ');
  const sequential = label.match(/^(D flip-flop|L latch) \((.*)\)$/);
  if (sequential) return `${sequential[1] === 'L latch' ? 'Latch' : 'DFF'} ${sequential[2].replace(/, /g, ' ')}`;
  return label
    .replace(/ \(.*\)$/, '')
    .replace(/^Operational amplifier$/, 'Op-amp')
    .replace(/ transistor/, '')
    .replace(/ with bulk$/, ' bulk')
    .replace(/^Differential /, 'Diff. ')
    .replace(/^Variable /, 'Var. ')
    .replace(/^Input\/output port$/, 'In/out port')
    .replace(/^(\d)-input (\w+) gate$/, '$2$1');
}

export const PLACEMENT_LABELS = {
  resistor: 'Resistor', capacitor: 'Capacitor', inductor: 'Inductor', transformer: 'Transformer', impedance: 'Impedance', diode: 'Diode',
  nmos: 'NMOS transistor', pmos: 'PMOS transistor',
  nmosb: 'NMOS transistor with bulk', pmosb: 'PMOS transistor with bulk',
  npn: 'NPN transistor', pnp: 'PNP transistor',
  ground: 'Ground', vcm: 'VCM (Common potential)', supply: 'Supply (VDD/VCC)',
  input: 'Input port', output: 'Output port', inputoutput: 'Input/output port',
  port: 'Port',
  current_source: 'Current source', voltage_source: 'Voltage source',
  vccs: 'VCCS (voltage-controlled current source)',
  vcvs: 'VCVS (voltage-controlled voltage source)',
  opamp: 'Operational amplifier', opamp_diff: 'Differential op-amp', opamp_diff_cmfb: 'Differential op-amp with CMFB', gm: 'Gm cell (transconductor)', gm_cmfb: 'Gm cell with CMFB', inverter: 'Inverter', buffer: 'Buffer',
  tristate_inverter: 'Tri-state inverter', tristate_buffer: 'Tri-state buffer',
  mux: 'Multiplexer',
  adc: 'ADC', dac: 'DAC', adc_diff: 'Differential ADC', dac_diff: 'Differential DAC',
  dff: 'D flip-flop (CLK, Q)', dff_qb: 'D flip-flop (CLK, Q, QB)',
  dff_clkb: 'D flip-flop (CLKB, Q)', dff_clkb_qb: 'D flip-flop (CLKB, Q, QB)',
  dff_rst: 'D flip-flop (CLK, RST)', dff_rst_qb: 'D flip-flop (CLK, RST, Q, QB)',
  dff_clkb_rst: 'D flip-flop (CLKB, RST)', dff_clkb_rst_qb: 'D flip-flop (CLKB, RST, Q, QB)',
  dff_rstb: 'D flip-flop (CLK, RSTB)', dff_rstb_qb: 'D flip-flop (CLK, RSTB, Q, QB)',
  dff_clkb_rstb: 'D flip-flop (CLKB, RSTB)', dff_clkb_rstb_qb: 'D flip-flop (CLKB, RSTB, Q, QB)',
  latch: 'L latch (EN, Q)', latch_qb: 'L latch (EN, Q, QB)',
  latch_enb: 'L latch (ENB, Q)', latch_enb_qb: 'L latch (ENB, Q, QB)',
  latch_rst: 'L latch (EN, RST)', latch_rst_qb: 'L latch (EN, RST, Q, QB)',
  latch_enb_rst: 'L latch (ENB, RST)', latch_enb_rst_qb: 'L latch (ENB, RST, Q, QB)',
  latch_rstb: 'L latch (EN, RSTB)', latch_rstb_qb: 'L latch (EN, RSTB, Q, QB)',
  latch_enb_rstb: 'L latch (ENB, RSTB)', latch_enb_rstb_qb: 'L latch (ENB, RSTB, Q, QB)',
  and2_gate: '2-input AND gate', nand2_gate: '2-input NAND gate', or2_gate: '2-input OR gate', nor2_gate: '2-input NOR gate',
  xor2_gate: '2-input XOR gate', xnor2_gate: '2-input XNOR gate',
  and3_gate: '3-input AND gate', nand3_gate: '3-input NAND gate', or3_gate: '3-input OR gate', nor3_gate: '3-input NOR gate',
  xor3_gate: '3-input XOR gate', xnor3_gate: '3-input XNOR gate',
  variable_resistor: 'Variable resistor', variable_capacitor: 'Variable capacitor', variable_inductor: 'Variable inductor',
  solder: 'Solder dot', switch_open: 'Switch, open', switch_closed: 'Switch, closed', chopper: 'Chopper', label: 'Annotation', block: 'Block',
  signal_sum: 'Sum junction', signal_multiply: 'Multiply junction',
  comparator: 'Comparator', comparator_clocked: 'Clocked comparator',
  filter_lpf: 'Low-pass filter', filter_hpf: 'High-pass filter', filter_bpf: 'Band-pass filter', filter_notch: 'Notch filter', oscillator: 'Oscillator',
  tf_s: 'Transfer function H(s)', tf_z: 'Transfer function H(z)', tf_dac: 'DAC, z to s (NRZ pulse: zero-order hold)', tf_dac_rz: 'DAC, z to s (RZ pulse: half-period hold)', tf_delay: 'Delay e^-sT', tf_zdelay: 'Delay z^-1', gain: 'Gain', sampler: 'Sampler, s to z (ideal: no hold)', downsample: 'Downsampler (↓M)', upsample: 'Upsampler (↑L)', quantizer: 'Quantizer (N levels)', dither: 'Dither', tone: 'Tone', constant: 'Constant',
};

export const PLACEMENT_ALIASES = {
  resistor: ['res', 'resistance'], capacitor: ['cap'], inductor: ['coil'], transformer: ['xfmr', 'coupled inductors', 'balun', 'coil'], impedance: ['load', 'network'],
  nmos: ['mos', 'n-channel', 'fet'], pmos: ['mos', 'p-channel', 'fet'],
  nmosb: ['mos', 'body', 'bulk', 'n-channel', 'fet'], pmosb: ['mos', 'body', 'bulk', 'p-channel', 'fet'],
  npn: ['bjt'], pnp: ['bjt'],
  supply: ['vdd', 'vcc', 'power'], vcm: ['common', 'potential', 'vcm'], input: ['in'], output: ['out'], inputoutput: ['io'],
  ground: ['gnd', 'vss'],
  current_source: ['idc', 'current'], voltage_source: ['vdc', 'voltage'],
  vccs: ['transconductance', 'controlled current', 'gm'],
  vcvs: ['controlled voltage', 'voltage gain'],
  opamp: ['op amp'], opamp_diff: ['fully differential', 'diff'], opamp_diff_cmfb: ['cmfb', 'common mode'], gm_cmfb: ['cmfb', 'ota'],
  gm: ['transconductor', 'ota', 'gm cell', 'transconductance', 'differential'],
  adc_diff: ['converter', 'differential', 'diff'], dac_diff: ['converter', 'differential', 'diff'],
  tristate_inverter: ['tri-state', 'tristate', 'three-state', 'enable'],
  tristate_buffer: ['tri-state', 'tristate', 'three-state', 'enable'],
  mux: ['mux', 'multiplexer', 'select'],
  dff: ['flip flop', 'flip-flop', 'sequential', 'clocked'],
  dff_qb: ['flip flop', 'flip-flop', 'sequential', 'clocked', 'complementary'],
  dff_clkb: ['flip flop', 'flip-flop', 'sequential', 'clocked', 'active low clock'],
  dff_clkb_qb: ['flip flop', 'flip-flop', 'sequential', 'clocked', 'active low clock', 'complementary'],
  dff_rst: ['flip flop', 'flip-flop', 'sequential', 'clocked', 'reset'],
  dff_rst_qb: ['flip flop', 'flip-flop', 'sequential', 'clocked', 'reset', 'complementary'],
  dff_clkb_rst: ['flip flop', 'flip-flop', 'sequential', 'clocked', 'active low clock', 'reset'],
  dff_clkb_rst_qb: ['flip flop', 'flip-flop', 'sequential', 'clocked', 'active low clock', 'reset', 'complementary'],
  dff_rstb: ['flip flop', 'flip-flop', 'sequential', 'clocked', 'active low reset'],
  dff_rstb_qb: ['flip flop', 'flip-flop', 'sequential', 'clocked', 'active low reset', 'complementary'],
  dff_clkb_rstb: ['flip flop', 'flip-flop', 'sequential', 'clocked', 'active low'],
  dff_clkb_rstb_qb: ['flip flop', 'flip-flop', 'sequential', 'clocked', 'active low', 'complementary'],
  and2_gate: ['and', 'logic', 'two input', '2 input'],
  nand2_gate: ['nand', 'logic', 'two input', '2 input'],
  or2_gate: ['or', 'logic', 'two input', '2 input'],
  nor2_gate: ['nor', 'logic', 'two input', '2 input'],
  xor2_gate: ['xor', 'logic', 'two input', '2 input'],
  xnor2_gate: ['xnor', 'logic', 'two input', '2 input'],
  and3_gate: ['and', 'logic', 'three input', '3 input'],
  nand3_gate: ['nand', 'logic', 'three input', '3 input'],
  or3_gate: ['or', 'logic', 'three input', '3 input'],
  nor3_gate: ['nor', 'logic', 'three input', '3 input'],
  xor3_gate: ['xor', 'logic', 'three input', '3 input'],
  xnor3_gate: ['xnor', 'logic', 'three input', '3 input'],
  latch: ['latch', 'level sensitive', 'sequential', 'enable'],
  latch_qb: ['latch', 'level sensitive', 'sequential', 'enable', 'complementary'],
  latch_enb: ['latch', 'level sensitive', 'sequential', 'active low enable'],
  latch_enb_qb: ['latch', 'level sensitive', 'sequential', 'active low enable', 'complementary'],
  latch_rst: ['latch', 'level sensitive', 'sequential', 'enable', 'reset'],
  latch_rst_qb: ['latch', 'level sensitive', 'sequential', 'enable', 'reset', 'complementary'],
  latch_enb_rst: ['latch', 'level sensitive', 'sequential', 'active low enable', 'reset'],
  latch_enb_rst_qb: ['latch', 'level sensitive', 'sequential', 'active low enable', 'reset', 'complementary'],
  latch_rstb: ['latch', 'level sensitive', 'sequential', 'active low reset'],
  latch_rstb_qb: ['latch', 'level sensitive', 'sequential', 'active low reset', 'complementary'],
  latch_enb_rstb: ['latch', 'level sensitive', 'sequential', 'active low'],
  latch_enb_rstb_qb: ['latch', 'level sensitive', 'sequential', 'active low', 'complementary'],
  variable_resistor: ['potentiometer', 'pot', 'var res', 'tunable'], variable_capacitor: ['var cap', 'tunable'], variable_inductor: ['var coil', 'tunable'],
  switch_open: ['switch', 'open'], switch_closed: ['switch', 'closed'], chopper: ['chopper', 'modulator', 'switch', 'cross'], solder: ['junction', 'dot'],
  label: ['annotation', 'text'], block: ['block', 'rectangle', 'node'],
  signal_sum: ['sum', 'summer', 'signal flow', 'junction'],
  signal_multiply: ['multiply', 'multiplier', 'signal flow', 'junction'],
  filter_lpf: ['lpf', 'lowpass', 'low pass', 'filter', 'signal flow'],
  filter_hpf: ['hpf', 'highpass', 'high pass', 'filter', 'signal flow'],
  filter_bpf: ['bpf', 'bandpass', 'band pass', 'filter', 'signal flow'],
  filter_notch: ['notch', 'band stop', 'bandstop', 'band reject', 'filter', 'signal flow'],
  gain: ['gain', 'amplifier', 'coefficient', 'scale', 'triangle', 'signal flow'],
  dither: ['dither', 'noise', 'random', 'source', 'tpdf', 'rpdf', 'sigma delta', 'signal flow'],
  tone: ['tone', 'sine', 'ripple', 'spur', 'aggressor', 'source', 'sigma delta', 'signal flow'],
  constant: ['constant', 'const', 'dc', 'offset', 'reference', 'source', 'signal flow'],
  quantizer: ['quantizer', 'adc', 'comparator', 'levels', 'single-bit', 'multibit', 'sigma delta', 'signal flow'],
  sampler: ['sampler', 'sample', 'switch', 'ideal sampler', 'adc', 's to z', 'continuous-time', 'sigma delta', 'signal flow'],
  downsample: ['downsample', 'decimate', 'decimator', 'rate change', 'multirate', 'sigma delta', 'signal flow'],
  upsample: ['upsample', 'interpolate', 'interpolator', 'zero stuffing', 'rate change', 'multirate', 'signal flow'],
  tf_s: ['tf', 'transfer function', 'laplace', 's-domain', 'gain', 'integrator', 'block', 'signal flow'],
  tf_z: ['tf', 'transfer function', 'z-domain', 'discrete', 'delay', 'accumulator', 'gain', 'signal flow'],
  tf_dac: ['dac', 'nrz', 'zero-order hold', 'zoh', 'hold', 'sample and hold', 'z to s', 'pulse', 'feedback', 'sigma delta', 'signal flow'],
  tf_dac_rz: ['dac', 'rz', 'return to zero', 'z to s', 'pulse', 'feedback', 'sigma delta', 'signal flow'],
  tf_delay: ['delay', 'excess loop delay', 'eld', 'exp', 'signal flow'],
  tf_zdelay: ['delay', 'z^-1', 'unit delay', 'register', 'signal flow'],
};

/** Rank a name against a query: prefix beats substring beats subsequence, and
 *  a shorter match wins within a tier. -1 means no match. */
export function fuzzyScore(q, name) {
  const s = String(name).toLowerCase();
  const query = String(q).toLowerCase();
  if (!query) return 0;
  if (s.startsWith(query)) return 100 - s.length;
  if (s.includes(query)) return 80 - s.length;
  let i = 0;
  for (const ch of s) {
    if (ch === query[i]) i++;
    if (i === query.length) return 60 - s.length;
  }
  return -1;
}

/** Best rank of a symbol type across its id, display name, and aliases. */
export function placementSearchScore(query, type) {
  return Math.max(
    fuzzyScore(query, type),
    fuzzyScore(query, PLACEMENT_LABELS[type] || type),
    ...(PLACEMENT_ALIASES[type] || []).map((alias) => fuzzyScore(query, alias)),
  );
}

// How many placements the insert menu's Recent group offers.
export const INSERT_RECENT_LIMIT = 5;

/** Most-recently-used ordering: `type` moves to the front of `list`, appearing
 *  one time, and the list is trimmed to `limit`. */
export function withRecentType(list, type, limit = INSERT_RECENT_LIMIT) {
  if (!type) return [...list];
  return [type, ...list.filter((entry) => entry !== type)].slice(0, limit);
}

/** Return the smallest clamped scroll offset that fully reveals a target. */
export function minimalRevealScroll(viewStart, viewEnd, targetStart, targetEnd, scroll = 0, maxScroll = 0) {
  const delta = targetStart < viewStart
    ? targetStart - viewStart
    : targetEnd > viewEnd
      ? targetEnd - viewEnd
      : 0;
  return Math.max(0, Math.min(maxScroll, scroll + delta));
}

/** Keep generated junction markers out of the user-facing component list. */
export function componentPaletteItems(components) {
  return [...components].filter((component) => component.type !== 'solder');
}

// Human ordering: S1, S2, S10 rather than lexicographic S1, S10, S2.
export const naturalCompare = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;

// The editor's keyboard reference is data, not a second hand-written list in
// the dialog. Keep this registry alongside the keyboard-facing toolbar.
const EDITOR_KEYMAP = Object.freeze([
  // Editor keys: anywhere in the editor -- the drawing, a window, a
  // panel -- but a text field. main.js `editorKey` takes these.
  ['anywhere in the editor', [
    ['Shift+P', 'Show or hide the side panel with the components, the nets, and the selection.'],
    ['Shift+S', 'Show or hide the analysis window. Its modes are Circuit, Signal flow, Switched-cap, Logic, and Synthesis.'],
    ['Shift+V', 'Show or hide the reference windows. A reference window shows a different design next to this design.'],
    ['Shift+W', 'Show or hide the plots. Drag to move the view. Right-drag to zoom. Double-click to see the full plot.'],
    ['Shift+E', 'Show or hide the calculator. Up and Down show the earlier lines.'],
    ['Shift+Z', 'Show or hide the sizing window. It shows the W, L, and m of the transistors and the values of the passive parts.'],
    ['Shift+Y', 'Show or hide the history. It shows the last saves and the pinned checkpoints.'],
    ['Shift+N', 'Show or hide the notes of the design. Double-click the notes to edit them. Press Esc to stop.'],
    ['Shift+K', 'Show or hide the timing diagram of the switch phases and signals.'],
    ['Shift+B', 'Show or hide the beats window. When you close it, the editor shows the full drawing.'],
    ['#', 'Show or hide the placement grid.'],
    ['Shift+C', 'Show or hide the crosshair.'],
    ['Shift+G', 'Show or hide the spacing and alignment guides.'],
    ['Shift+D', 'Switch dark mode on or off.'],
    ['Shift+Backspace', 'Show the Atlas with all designs of the workspace. Press Enter to open the selected design.'],
    ['?', 'Show this help.'],
    ['Esc (in a window)', 'Close the window. If an item in the window is selected or the find bar is open, the first Esc releases it.'],
  ]],
  ['draw', [
    ['i', 'Start insert mode. Type some letters to find a part or a label to put on the drawing.'],
    ['w', 'Start wire mode. Click terminals or points. Press Enter to complete the wire. Hold Alt to go to the nearest terminal or wire end.'],
    ['F3', 'Change the wire route between orthogonal and diagonal.'],
    ['/ (wire)', 'Change the direction of the corner at the cursor.'],
    ['drag from a pin', 'Draw a wire without wire mode. Drop it on a pin or a wire. Drop it on empty space to add a part.'],
    ['terminal letters', 'Select a terminal or complete a connection during wiring.'],
    ['Backspace (wire)', 'Remove the last point of the wire that is not complete.'],
    ['l', 'Type net label names and press Enter. Then click a wire for each name. A bus name such as DOUT[3:0] gives one name for each bit.'],
    ['p', 'Type port names and press Enter. Then click to put each port. Press p again to change between input, output, and inout.'],
    ['n', 'Type free text and press Enter. Then click to put it. The editor asks for more text until you press Esc.'],
    ['e', 'Put an equation label in LaTeX. The label starts with $$ and opens the text editor.'],
    ['Alt+Shift+F', 'Align the columns of the table that you write, on the drawing or in the notes.'],
    ['Alt+Shift+Arrow', 'Move the column or the row of the text cursor in the table that you write.'],
    ['a', 'Draw arrows with more than one segment. Click the points, then press Enter.'],
    ['b', 'Draw boxes. If there is a selection, draw a box around the selection.'],
    ['b b', 'Draw circles. Press b again to go back to boxes.'],
    ['Shift+L', 'Draw line annotations with more than one segment. Double-click or press Enter to complete a line.'],
  ]],
  ['edit', [
    ['Ctrl/Cmd+Z / u', 'Undo. In the insert search, u is text.'],
    ['Ctrl/Cmd+Shift+Z / Ctrl/Cmd+Y / Shift+U', 'Redo.'],
    ['Arrow keys', 'Move the selected objects a small distance, or move the cursor.'],
    ['r', 'Turn the selected objects 90° clockwise.'],
    ['Shift+R', 'Mirror the selected objects horizontally.'],
    ['Ctrl/Cmd+R', 'Mirror the selected objects vertically.'],
    ['r / Shift+R / Ctrl+R (dragging)', 'Turn or mirror a part when you drag it.'],
    ['m', 'Move the selected objects with their connections. Click a point to start the move. The tool stays on until Esc.'],
    ['Shift+M', 'Move the selected objects without their connected nets. The tool stays on until Esc.'],
    ['c', 'Copy the selected objects. Click a point to start the copy. The tool stays on until Esc.'],
    ['Ctrl/Cmd+C', 'Copy the selected objects. You can paste them in this editor or in a different editor.'],
    ['copy a net label', 'A copied net label keeps its name. Paste it on a wire, or Ctrl-drag it, to give that name to the net.'],
    ['Ctrl/Cmd+Shift+C', 'Copy the selection as an image for other applications. If nothing is selected, copy the full drawing.'],
    ['Ctrl/Cmd+V', 'Paste the copied objects, a picture, or the cells of a table at the cursor.'],
    ['Ctrl/Cmd+Shift+V', 'Paste the style of one copied object.'],
    ['Delete', 'Delete the selected objects. If nothing is selected, start the delete tool: click each object to delete. The tool stays on until Esc.'],
    ['dd', 'Delete the selected objects.'],
    ['q', 'Type a value for the selected parts and labels, or for the item at the cursor. The value can be a value, a size, a name, or text.'],
    ['z', 'Change the type of the selected parts, for example nmos to pmos or R to C. The wires stay. On a box or a circle, z changes the shape.'],
    ['- (on a sum input)', 'Change the sign of the sum or multiply input at the cursor.'],
    ['g / v (on a pin)', 'Connect a ground or a supply to the pin at the cursor.'],
    ['j', 'Draw on the design with a marker. Shift-drag erases. Press Esc to hide the sketch.'],
    ['k', 'Set a vertical symmetry axis through the selection or the cursor. Press k again for a horizontal axis, and again to remove it. Items drawn on one side are also drawn on the other side.'],
    ['Shift+Q', 'Arrange the selected parts like a different drawing of the same parts. That drawing can be in this design, in the workspace, or built in.'],
    ['Shift+T', 'Tidy the selection. The editor draws its nets again and moves crowded labels apart. This is one undo step.'],
    ['o', 'Show or hide the linked design of the selected part next to the drawing.'],
    ['Shift+O', 'Show or hide the linked designs of all parts next to the drawing.'],
    ['Alt+↓ / Alt+↑', 'Open the linked design of the selected part. Go back to the design that you opened it from.'],
    ['Shift+J', 'Join the selected line annotations into one line. The lines must touch at their ends or have a common segment.'],
    ['Box over vertices', 'Select points of lines or arrows. Shift+box or Shift-click adds points. Drag to move them. Press Delete to remove them.'],
    ['Shift+Up / Shift+Down', 'Move the selected objects to the front or to the back.'],
    ['Ctrl/Cmd+Shift+Arrows', 'Align the edges of the selected objects. Press again to center them on that axis.'],
    ['Shift+A', 'Align the selection to a different object. Click an edge or a point of the selection, then the matching edge or point of the other object.'],
    ['Space', 'Add a stub with a label to each terminal of the selected parts that is not connected.'],
    ['9', 'Highlight nets. Each click changes the color of the net group.'],
    ['8', 'Remove all net highlights.'],
    ['t / = / F2', 'Edit the text of the selection or of the item at the cursor. If you select several switches or rails, you edit all of them.'],
    ['Ctrl/Cmd+I', 'Make the selected labels italic or not italic.'],
    ['Ctrl/Cmd+B', 'Make the selected labels bold or not bold.'],
    ['Shift+Enter / Tab', 'When you edit text, Shift+Enter starts a new line. In free text, Tab indents and Shift+Tab removes the indent.'],
  ]],
  ['select', [
    ['Enter', 'Select the label or the component at the cursor.'],
    ['click a selected object', 'Select the next object below it at that point.'],
    ['Ctrl/Cmd+A', 'Select all components, labels, and nets that are not empty.'],
    ['Tab / Shift+Tab (selection)', 'With one component or label selected, select the next or the previous one.'],
    ['Esc', 'Stop the current action.'],
  ]],
  ['view', [
    ['f', 'Fit the view to the drawing.'],
    ['Shift+F', 'Zoom to the selection. If nothing is selected, fit the view to the drawing.'],
    ['Space+drag', 'Move the view.'],
    ['two fingers', 'Move the view and zoom.'],
    ['drag with a finger', 'Move the view from an empty area. On an object, move the object.'],
    ['double tap', 'Edit the name, the value, or the text of an object. If it has none, open its menu. On an empty area, open the parts list.'],
    ['hold', 'Open the ring of parts or related items. Slide to an item and let go, or let go and then tap an item.'],
  ]],
  ['atlas', [
    ['drag / scroll', 'Move over the desk. Right-drag to zoom to a box.'],
    ['click', 'Select a design. Ctrl-click or Shift-click selects more designs. Copy as an image then copies the selected designs.'],
    ['double-click / Enter', 'Open the selected design.'],
    ['/ / Ctrl/Cmd+F', 'Find parts, nets, text, or #tags in all designs.'],
    ['#', 'Edit the tags of the selected design.'],
    ['z', 'Zoom to the selected design.'],
    ['f', 'Fit all designs in the view.'],
    ['m (held)', 'Show a magnifier at the pointer, three times larger. This needs hardware acceleration.'],
    ['l', 'Show or hide the links between designs.'],
    ['Shift+L', 'Show a list of all designs. Up and Down go through the list. Enter opens a design. F2 or a double-click renames it. # edits the tags.'],
    ['Shift+T', 'Arrange the desk by relation between the designs. The result is always the same.'],
    ['Esc', 'Clear the search. Press again to clear the selection.'],
    ['Enter (nothing picked) / Shift+Backspace', 'Go back to the drawing.'],
  ]],
  ['beats', [
    ['+', 'Add a beat after the beat on the screen. The new beat starts with the same appearance.'],
    ['Alt+→ / Alt+←', 'Go to the next or the previous beat. PageDown and PageUp do the same. Before the first beat, the editor shows the full drawing.'],
    ['h (on a beat)', 'Hide the selection from this beat on. If it is hidden, show it.'],
    ['Shift+H (on a beat)', 'Dim the selection from this beat on. If it is dim, show it.'],
    ['s', 'Open or close the selected switches and all switches of their phase. On a beat, this starts at that beat.'],
    ['9 / 8 (on a beat)', 'Highlights belong to the beat on the screen and to the beats after it.'],
    ['Ctrl/Shift+click a beat', 'Select several beats in the strip. Then press Delete to remove them. You can undo this.'],
    ['Shift+F5', 'Present the beats on the full screen. Arrows or Space go to the next beat. Press . to blank the screen. Press Esc to stop.'],
  ]],
  ['file and console', [
    ['Ctrl/Cmd+S', 'Save.'],
    ['Ctrl/Cmd+Shift+S', 'Save as. Select a folder and a name.'],
    ['Ctrl/Cmd+O', 'Open a design file from a folder.'],
    ['Ctrl/Cmd+E', 'Open the export dialog.'],
    ['drop a file', 'Drop a .json file on the window to open the design. Drop a CSV file to plot it.'],
    ['x / Shift+X', 'Check the design. Shift+X saves without a check.'],
    ['/ / Ctrl/Cmd+F', 'Find parts, nets, and label text. Esc clears the search. In the notes, Learn, or the sizing window, Ctrl/Cmd+F finds text in that window.'],
    ['Ctrl/Cmd+H', 'Replace text in names and labels. Aa makes the search case-sensitive. .* uses a regular expression. Enter replaces all.'],
    [':', 'Find an action, or type a command, for example connect R1.a R2.a. Up and Down show the earlier commands.'],
    [': Tab / Shift+Tab', 'Complete the command word, for example :grid off, :panel, or :export.'],
    ['status message', 'Click (or hover) the last message to open the log. The pin keeps the log open.'],
    ['explain eval', 'Show the design check issues in groups, with hints to repair them.'],
    ['explain connect A.t B.t', 'Test a route without a change. Show the path, the bends, and the pin escapes.'],
    ['F5', 'Load the application again.'],
  ]],
  ['insert', [
    ['type', 'Find parts by their names and other names.'],
    ['Enter / Tab', 'Use the highlighted match as a placement ghost.'],
    ['Up / Down', 'Go through the matches. Left and Right go to the next category.'],
    ['Enter / click', 'Put the ghost at the cursor.'],
    ['Arrow keys (ghost)', 'Move the cursor and the placement ghost.'],
    ['Shift during a move', 'Keep a drag or a ghost on a horizontal or vertical line.'],
    ['r / Shift+R', 'Turn or mirror the component ghost.'],
    ['Ctrl/Cmd+R', 'Mirror the component ghost vertically.'],
    ['hold Alt', 'Put or copy symmetrically. Set a mirror axis, move away from it, and put the two halves.'],
    ['hold Alt (wire)', 'During wiring, move the cursor to the nearest terminal or free wire end.'],
    ['Alt-drag (wire)', 'Connect the pins that the stroke crosses. Release Alt to lift the pen. To release a pin, go back over it or press Backspace. A stroke from a drain to its gate makes a diode.'],
    ['Backspace', 'Edit the search text or remove the ghost.'],
    ['Esc', 'Remove the ghost or stop insert mode.'],
  ]],
  ['labels', [
    ['l', 'Type the names and press Enter. Then click a wire for each name. Press Esc to stop.'],
    ['n', 'Type the text and press Enter. Then click to put it. Press Esc to stop.'],
    ['t / = / F2', 'Edit the selected label or part name, or the one at the pointer.'],
    ['Shift+Left / Shift+Right', 'Align the text to the left or to the right. Press the same keys again to go back to the default.'],
    ['dd / Delete', 'Delete the selected label.'],
    ['double-click', 'Edit the label text in place.'],
    ['Tab / Shift+Tab', 'Save the label edit, then select the next or the previous label.'],
    ['Ctrl/Cmd+, / Ctrl/Cmd+.', 'In the label editor, make the selected text a subscript or a superscript.'],
    ['Enter / click outside', 'Save the label edits. Esc cancels them.'],
  ]],
  ['mouse', [
    ['left', 'Click to select. Drag on empty space to select an area. Drag an object to move it.'],
    ['wire', 'Press w, then click a terminal or a point. Press Enter to complete the wire.'],
    ['wire join', 'Click a wire to start a branch. Press Enter on the wire to join the net.'],
    ['wire select', 'Click a wire run to select it. Shift-click adds or removes runs. Drag to route the selected runs again.'],
    ['wire delete', 'Press dd to remove the selected runs.'],
    ['shift-click / shift-drag', 'Add to the selection or remove from it. During a drag, Shift keeps the direction.'],
    ['Ctrl/Cmd+drag a part', 'Drag a copy. A Ctrl/Cmd-click without a drag adds the part to the selection or removes it.'],
    ['Ctrl/Cmd+drag a wire', 'Start a new branch from that point.'],
    ['drag a resize handle', 'Change the size of a block or a box. Hold Shift to make it square. Hold Ctrl/Cmd to keep its center.'],
    ['drop a part on a wire', 'If two in-line pins of a free part are on one straight wire, the editor puts the part into the wire.'],
    ['Shift+drag (Delete)', 'Delete the wire segments, parts, and labels that the stroke crosses.'],
    ['double-click paper', 'Open the insert menu at that point.'],
    ['middle', 'Drag to move the view.'],
    ['right-hold paper', 'Open the ring of parts. Move toward a part and let go. Then click to put it. Stop on a sector to see its variants.'],
    ['right-hold a pin', 'Connect the pin to a ground, a supply, VCM, a port, a stub with a label, or a wire. On a connected pin, show the net options.'],
    ['right-hold a part', 'Turn, mirror, copy, move, or delete the part, or change its value or its type.'],
    ['right-hold a wire', 'Show the net options: name, label, highlight color, tidy, and delete the run.'],
    ['right tap / drag', 'Tap to open the context menu. Drag to zoom to a box.'],
    ['wheel', 'Zoom at the pointer. With trackpad scrolling on, scroll moves the view and pinch zooms.'],
  ]],
]);

/** The editor keys: the keys of the keymap's first section. */
export const EDITOR_KEYS = Object.freeze(EDITOR_KEYMAP[0][1].map(([key]) => key).filter((key) => !key.startsWith('Esc')));

export function editorKeymap() {
  return EDITOR_KEYMAP;
}

export function editorKeymapText() {
  const keymap = editorKeymap();
  return keymap.flatMap(([section, entries]) => [
    `-- ${section} --`,
    ...entries.map(([key, description]) => `${key.padEnd(23)} ${description}`),
  ]).join('\n');
}

/** Return a layer command for an unmodified normal-mode arrow shortcut. */
export function layerActionForKey({
  key,
  shiftKey = false,
  ctrlKey = false,
  metaKey = false,
  altKey = false,
  mode = 'normal',
  wire = false,
  drag = false,
  moveMode = null,
  copyMode = false,
  deleteMode = false,
  labelMode = null,
  textEntry = false,
} = {}) {
  if (textEntry || !shiftKey || ctrlKey || metaKey || altKey || mode !== 'normal'
      || wire || drag || moveMode || copyMode || deleteMode || labelMode) return null;
  if (key === 'ArrowUp') return 'bring-front';
  if (key === 'ArrowDown') return 'send-back';
  return null;
}

const LAYOUT_ALIGN_KEYS = {
  ArrowLeft: { align: 'left', repeat: 'center-x' },
  ArrowRight: { align: 'right', repeat: 'center-x' },
  ArrowUp: { align: 'top', repeat: 'center-y' },
  ArrowDown: { align: 'bottom', repeat: 'center-y' },
};

/** Ctrl/Cmd+Shift+arrow aligns the selected set's edges, like the Align
 * buttons. Like Shift+Left/Right for text, repeating the key on an already
 * aligned set centers that axis (`repeat`). Idle normal editor only. */
export function layoutAlignKey({
  key, shiftKey = false, ctrlKey = false, metaKey = false, altKey = false,
  mode = 'normal', wire = false, drag = false,
  moveMode = null, copyMode = false, deleteMode = false, labelMode = null, textEntry = false,
} = {}) {
  if (textEntry || !shiftKey || !(ctrlKey || metaKey) || altKey || mode !== 'normal'
      || wire || drag || moveMode || copyMode || deleteMode || labelMode) return null;
  return LAYOUT_ALIGN_KEYS[key] || null;
}
