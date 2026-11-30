/** Display names and extra search words for the insert menu, keyed by symbol type. */
/** A part's name short enough for a radial tile: the parenthetical and the
 *  words every sibling shares go (the full name stays in the tooltip). */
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
  tf_s: 'Transfer function H(s)', tf_z: 'Transfer function H(z)', tf_dac: 'DAC, z to s (NRZ pulse: zero-order hold)', tf_dac_rz: 'DAC, z to s (RZ pulse: half-period hold)', tf_delay: 'Delay e^-sT', tf_zdelay: 'Delay z^-1', gain: 'Gain', sampler: 'Sampler, s to z (ideal: no hold)', downsample: 'Downsampler (↓M)', upsample: 'Upsampler (↑L)', quantizer: 'Quantizer (N levels)', dither: 'Dither', tone: 'Tone',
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
 *  once, and the list is trimmed to `limit`. */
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
    ['Shift+P', 'show or hide the components, nets, and selection panel'],
    ['Shift+S', 'show or hide the analysis window: circuit, signal flow, switched-cap, logic'],
    ['Shift+V', 'show or hide reference windows: another design beside this one'],
    ['Shift+W', 'show or hide the plots; drag pans, right-drag zooms, double-click fits'],
    ['Shift+E', 'show or hide the calculator; Up/Down recall'],
    ['Shift+Z', 'show or hide the sizing window: transistor W, L, m and passive values'],
    ['Shift+Y', 'show or hide the history: the last saves and pinned checkpoints'],
    ['Shift+N', 'show or hide the design\'s notes: Markdown with $math$, @M1 mentions, [[amp]] links; double-click edits, Esc finishes'],
    ['Shift+K', 'show or hide the timing diagram of the switch phases and signals'],
    ['Shift+B', 'show or hide the beats window (closing it shows the whole drawing)'],
    ['#', 'toggle the placement grid'],
    ['Shift+C', 'toggle crosshair visibility'],
    ['Shift+G', 'toggle the spacing and alignment guides'],
    ['Shift+D', 'toggle dark mode'],
    ['Shift+Backspace', 'Atlas: all designs in the workspace; Enter opens the picked one'],
    ['?', 'show this help'],
    ['Esc (in a window)', 'close the window, once what has the focus there has let go (a pick, the find bar)'],
  ]],
  ['draw', [
    ['i', 'insert mode (fuzzy-search component and label placement)'],
    ['w', 'wire mode: click terminals or points, Enter commits; hold Alt to snap to the nearest terminal or wire end'],
    ['F3', 'toggle the wire route choice (orthogonal / diagonal)'],
    ['/ (wire)', 'flip which way the corner under the cursor turns'],
    ['drag from a pin', 'draw a wire without Wire mode; drop on a pin or wire, or in space to add a part'],
    ['terminal letters', 'pick or complete a terminal connection while wiring'],
    ['Backspace (wire)', 'remove the latest uncommitted wire vertex'],
    ['l', 'type net label names (a bus DOUT[3:0] spells out its bits), then click wires to place each'],
    ['p', 'type port names, then click to place each; p while placing steps input, output, inout'],
    ['n', 'type free text, then click to place it; asks for the next until Esc'],
    ['e', 'place LaTeX equation labels; each starts with $$ and opens the inline editor'],
    ['Alt+Shift+F', 'line up the table being written (a table on the drawing, or in the notes)'],
    ['Alt+Shift+Arrow', 'move the column or row the caret is in, in a table being written'],
    ['a', 'place multi-point arrows; click vertices and press Enter'],
    ['b', 'place boxes; with a selection, box it'],
    ['b b', 'place circles: b again while placing boxes, and back'],
    ['Shift+L', 'place multi-point line annotations; double-click or Enter ends one'],
  ]],
  ['edit', [
    ['Ctrl/Cmd+Z / u', 'undo; insert search keeps u as text'],
    ['Ctrl/Cmd+Shift+Z / Ctrl/Cmd+Y / Shift+U', 'redo'],
    ['Arrow keys', 'nudge selected objects or move the cursor'],
    ['r', 'rotate selected objects 90° clockwise'],
    ['Shift+R', 'mirror selected horizontally'],
    ['Ctrl/Cmd+R', 'mirror selected vertically'],
    ['r / Shift+R / Ctrl+R (dragging)', 'rotate or mirror a part while it is being dragged'],
    ['m', 'move selected objects with connectivity; with a selection, the click is the anchor wherever it lands; stays armed'],
    ['Shift+M', 'move selected objects without connected nets; stays armed'],
    ['c', 'copy a selected object or set; with a selection, the click is the anchor wherever it lands; stays armed'],
    ['Ctrl/Cmd+C', 'copy the selected objects, also for another editor'],
    ['copy a net label', 'copied alone it carries its name: paste (or Ctrl-drag) it onto a wire to give that net the name'],
    ['Ctrl/Cmd+Shift+C', 'copy selection (or whole drawing) as an image for other apps'],
    ['Ctrl/Cmd+V', 'paste objects copied here or in another editor at the cursor'],
    ['Ctrl/Cmd+Shift+V', 'paste style from one copied object'],
    ['Delete', 'persistent delete; click objects while armed'],
    ['dd', 'delete the selected object set'],
    ['q', 'type a value for the selected or pointed-at parts and labels: a value, size, name, or text; all of them take it'],
    ['z', 'change the type of the selected parts (nmos to pmos, R to C); wiring stays'],
    ['- (on a sum input)', 'flip the sign of the sum or multiply input under the cursor'],
    ['g / v (on a pin)', 'wire a ground / supply to the unconnected pin under the cursor'],
    ['j', 'sketch over the design with a marker; Shift-drag erases; Esc hides the sketch'],
    ['k', 'hold a vertical symmetry axis through the selection or the cursor; again turns it horizontal, again releases it: what is drawn on one side is drawn on the other'],
    ['Shift+Q', 'arrange the selected parts like another drawing of them: this design, the workspace, or a built-in one'],
    ['Shift+T', 'tidy the selection: re-lay its nets fresh and move its crowded labels clear, as one undo'],
    ['o', 'show or hide the selected part\'s linked design beside the drawing'],
    ['Shift+O', 'show or hide the designs of all linked parts beside the drawing'],
    ['Alt+↓ / Alt+↑', 'open the selected part\'s linked design / back up to the design it was opened from'],
    ['Shift+J', 'join the selected line annotations into one continuous line (they meet end to end or share a stretch)'],
    ['Box over vertices', 'pick vertices of lines or arrows; Shift+box or Shift/Ctrl-click adds more; drag moves them, Delete removes them'],
    ['Shift+Up / Shift+Down', 'bring selected objects to front / send to back'],
    ['Ctrl/Cmd+Shift+Arrows', 'align selected edges; repeat to center that axis'],
    ['Shift+A', 'align to: click an edge or point of the selection, then a matching one of another object; the set moves as one'],
    ['Space', 'wire stubs: a labeled stub on each unconnected terminal of the selected parts'],
    ['9', 'highlight nets: each click cycles a net group\'s color'],
    ['8', 'remove all net highlights'],
    ['t / = / F2', 'edit the text of the selection or of what the cursor points at; with several switches or rails, edits them all'],
    ['Ctrl/Cmd+I', 'toggle italic on selected labels'],
    ['Ctrl/Cmd+B', 'toggle bold on selected labels'],
    ['Shift+Enter / Tab', 'while editing text: a new line; in free text Tab indents and Shift+Tab unindents'],
  ]],
  ['select', [
    ['Enter', 'select the label or component under the cursor'],
    ['click a selected object', 'select the next object stacked at that point'],
    ['Ctrl/Cmd+A', 'select all components, labels, and non-empty nets'],
    ['Tab / Shift+Tab (selection)', 'cycle a selected component or label forward / backward'],
    ['Tab / Shift+Tab (focus)', 'focus semantic canvas objects; Enter/Space selects one'],
    ['Esc', 'cancel the active interaction'],
  ]],
  ['view', [
    ['f', 'fit view to contents'],
    ['Shift+F', 'zoom to the selection (fit when nothing is selected)'],
    ['Space+drag', 'pan the view'],
    ['touch / pen', 'blank touch pans; object gestures use pointer capture and cancel safely'],
  ]],
  ['atlas', [
    ['drag / scroll', 'move over the desk; right-drag zooms to a box'],
    ['click', 'pick a design (Ctrl/Shift+click several); copy as an image then copies the picked ones'],
    ['double-click / Enter', 'open the picked design'],
    ['/ / Ctrl/Cmd+F', 'search all designs: parts, nets, text, #tags'],
    ['#', 'edit the picked design\'s tags'],
    ['z', 'zoom to the picked design'],
    ['f', 'fit all designs'],
    ['m (held)', 'a loupe under the pointer, three times nearer (with hardware acceleration)'],
    ['l', 'show or hide the links between designs'],
    ['Shift+L', 'list all designs: ↑/↓ steps through them, Enter opens one, F2 or a double-click renames, # edits tags'],
    ['Shift+T', 'arrange the desk by kinship, the same every time'],
    ['Esc', 'clear the search, then the pick'],
    ['Enter (nothing picked) / Shift+Backspace', 'back to the drawing'],
  ]],
  ['beats', [
    ['+', 'add a beat after the one on screen; it starts out looking the same'],
    ['Alt+→ / Alt+←', 'next / previous beat (also PageDown / PageUp); before the first is the whole drawing'],
    ['h (on a beat)', 'hide the selection from this beat on, or show it when hidden'],
    ['Shift+H (on a beat)', 'dim the selection from this beat on, or show it when dimmed'],
    ['s', 'open or close the selected switches with their whole phase (on a beat: from that beat on)'],
    ['9 / 8 (on a beat)', 'highlights belong to the beat on screen and the ones after it'],
    ['Ctrl/Shift+click a beat', 'pick several beats in the strip; Delete then removes them (undoable)'],
    ['Shift+F5', 'present the beats full screen; arrows or Space step, . blanks, Esc ends'],
  ]],
  ['file and console', [
    ['Ctrl/Cmd+S', 'save'],
    ['Ctrl/Cmd+Shift+S', 'save as: choose a folder and name'],
    ['Ctrl/Cmd+O', 'open a document file from any folder'],
    ['Ctrl/Cmd+E', 'open the export dialog'],
    ['drop a file', 'drop a .json file on the window to open a copy'],
    ['x / Shift+X', 'check / save without checking'],
    ['/ / Ctrl/Cmd+F', 'find parts, nets, and label text; Esc clears. In the notes, Learn, or the sizing window, Ctrl/Cmd+F searches there'],
    ['Ctrl/Cmd+H', 'replace text in names and labels; Aa matches case, .* uses a regular expression; Enter replaces all'],
    [':', 'search the actions, or type a command (connect R1.a R2.a); Up/Down recall history'],
    [': Tab / Shift+Tab', 'complete the command word (:grid off, :panel, :export)'],
    ['status message', 'click (or hover) the last message to open the log; the pin keeps it open'],
    ['explain eval', 'group design-check issues with repair hints'],
    ['explain connect A.t B.t', 'dry-run a route and report path/bends/pin escapes'],
    ['F5', 'reload the application'],
  ]],
  ['insert', [
    ['type', 'fuzzy-search names and aliases'],
    ['Enter / Tab', 'pick the highlighted match as a placement ghost'],
    ['Up / Down', 'browse matches; Left / Right jump between categories'],
    ['Enter / click', 'place the ghost at the cursor'],
    ['Arrow keys (ghost)', 'move the cursor and placement ghost'],
    ['Shift while moving', 'lock a drag or ghost to the dominant horizontal or vertical direction'],
    ['r / Shift+R', 'rotate / mirror the component ghost'],
    ['Ctrl/Cmd+R', 'mirror the component ghost vertically'],
    ['hold Alt', 'symmetric placement/copy: pin a mirror axis, move off it, and place both halves'],
    ['hold Alt (wire)', 'snap the cursor to the nearest terminal or free wire end while wiring'],
    ['Alt-drag (wire)', 'wire the pins the stroke passes; let go of Alt to lift the pen; go back over a pin or press Backspace to let it go; a stroke from a drain to its gate makes a diode'],
    ['Backspace', 'edit the search string or drop the ghost'],
    ['Esc', 'drop the ghost or exit insert mode'],
  ]],
  ['labels', [
    ['l', 'type the names, then click a wire for each; Esc exits'],
    ['n', 'type the text, then click to place it; returns to selection'],
    ['t / = / F2', 'edit the selected (or pointed-at) label or part name'],
    ['Shift+Left / Shift+Right', 'align left / right (center default)'],
    ['dd / Delete', 'delete the selected label'],
    ['double-click', 'edit the label text inline'],
    ['Tab / Shift+Tab', 'commit label edit, then select next / previous label'],
    ['Ctrl/Cmd+, / Ctrl/Cmd+.', 'in the label editor, subscript / superscript the selection'],
    ['Enter / blur', 'commit label edits; Esc cancels'],
  ]],
  ['mouse', [
    ['left', 'click to select; drag empty space for a marquee; drag an object to move'],
    ['wire', 'w, then click a terminal or point; Enter commits'],
    ['wire join', 'click an existing wire to branch; Enter on it joins the net'],
    ['wire select', 'click a run; Shift-click toggles runs; drag reroutes selected runs'],
    ['wire delete', 'dd removes selected runs'],
    ['shift-click / shift-drag', 'add or toggle selection; Shift constrains an active drag'],
    ['Ctrl/Cmd+drag a part', 'drag a copy; a Ctrl/Cmd-click still toggles selection'],
    ['Ctrl/Cmd+drag a wire', 'grow a new branch from that point'],
    ['drop a part on a wire', 'a free part whose two in-line pins lie along one straight wire is spliced in'],
    ['Shift+drag (Delete)', 'knife: cut the wire segments the stroke crosses'],
    ['double-click paper', 'open the insert menu at that point'],
    ['middle', 'drag to pan'],
    ['right-hold paper', 'part palette: flick toward a part to drop it there; rest on a sector for its variants'],
    ['right-hold a pin', 'connect it: ground, supply, VCM, a port, a labeled stub, or a wire'],
    ['right-hold a part', 'swap it for a related type'],
    ['right-hold a wire', 'its net: name, label, highlight color, tidy, delete the run'],
    ['right tap / drag', 'tap for the context menu; a drag zooms to the box, from paper or a part'],
    ['wheel', 'zoom about the pointer (with Trackpad scrolling: scroll pans, pinch zooms)'],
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
    ...entries.map(([key, description]) => `${key.padEnd(24)}${description}`),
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
