import { MOS_TYPES } from './shared.js';
import { AC_GROUND } from './context.js';
// Primitive contract: terminals.a -> terminals.b is the branch direction;
// VCCS control.a -> control.b is its voltage-control direction.
const PASSIVE_TYPES = new Map([
  ['resistor', 'resistor'],
  ['variable_resistor', 'resistor'],
  ['capacitor', 'capacitor'],
  ['variable_capacitor', 'capacitor'],
  ['inductor', 'inductor'],
  ['variable_inductor', 'inductor'],
]);

const MOS_CURRENT_SOURCE_MODELS = new Set([
  'current-source',
  'current_source',
  'ideal-current-source',
  'open',
]);
const TRIODE_MODELS = new Set(['triode', 'rds', 'r-ds', 'resistor']);
// A chopper is a short, which the analysis context makes by joining its
// nets (context.js virtualNetAliases): it adds no element of its own.
const IGNORED_TYPES = new Set([
  'ground', 'supply', 'vcm', 'port',
  'input', 'output', 'inputoutput', 'solder', 'chopper',
]);

function diagnostic(code, message, component = null, severity = 'error', migration = null) {
  return {
    code,
    severity,
    ...(component ? { component: component.refdes, type: component.type } : {}),
    message,
    ...(migration ? { migration } : {}),
  };
}

function terminalNode(component, terminal, context) {
  return context.terminalNodes.get(`${component.refdes}.${terminal}`) ?? null;
}

/** The nodes of `terminals` by name, as a list, and an error for each that has none. */
function terminalNodes(component, terminals, context) {
  const results = terminals.map((terminal) => [terminal, terminalNode(component, terminal, context)]);
  return {
    nodes: Object.fromEntries(results),
    touched: results.map(([, node]) => node).filter(Boolean),
    diagnostics: results.filter(([, node]) => !node).map(([terminal]) => diagnostic(
      'missing-terminal-node', `${component.refdes}.${terminal} has no resolved physical net`, component,
    )),
  };
}

function normalizeModel(value) {
  if (value === undefined || value === null || value === '') return null;
  return String(value).trim().toLowerCase().replace(/_/g, '-');
}

/** `ro` for M1 is `ro1`, `rd` for D1 `rd1`: the device's own letter
 *  (`letter`) leaves its name. */
function parameterName(prefix, refdes, letter = 'M') {
  const raw = String(refdes);
  if (['R', 'C', 'L'].includes(prefix) && raw.startsWith(prefix)) return raw;
  const suffix = raw.replace(new RegExp(`^${letter}(?=[A-Za-z0-9_])`), '').replace(/[^A-Za-z0-9]/g, '_');
  return `${prefix}${suffix}`;
}

function twoTerminalPrimitive(component, kind, a, b) {
  const parameter = parameterName(kind === 'resistor' ? 'R' : kind === 'capacitor' ? 'C' : 'L', component.refdes);
  return {
    kind,
    id: `${component.refdes}.${kind}`,
    terminals: { a, b },
    value: parameter,
    metadata: { component: component.refdes },
  };
}

function sourcePrimitive(component, kind, positive, negative) {
  return {
    kind,
    id: `${component.refdes}.${kind}`,
    terminals: { a: positive, b: negative },
    value: 0,
    metadata: { component: component.refdes, dcValue: component.value },
  };
}

/**
 * Whether this device contributes its own gate capacitances. They are part of
 * the device's small-signal model exactly as `g_m` and `r_o` are -- nobody
 * draws those either -- so they are opt-in per device, or globally from the
 * analysis form, rather than symbols the user has to wire up by hand. A
 * capacitor drawn in the schematic remains the user's own component and is
 * modeled separately.
 */
function includesParasitics(component, context) {
  const own = component.analysis?.parasitics;
  if (own === 'include') return true;
  if (own === 'omit') return false;
  return context.parasitics === true;
}

/** `C_gs` and `C_gd`: the two that set a stage's input pole and drive Miller. */
function parasiticPrimitives(component, nodes, metadata) {
  return [
    {
      kind: 'capacitor',
      id: `${component.refdes}.cgs`,
      terminals: { a: nodes.g, b: nodes.s },
      value: parameterName('Cgs', component.refdes),
      metadata: { ...metadata, parasitic: 'cgs' },
    },
    {
      kind: 'capacitor',
      id: `${component.refdes}.cgd`,
      terminals: { a: nodes.g, b: nodes.d },
      value: parameterName('Cgd', component.refdes),
      metadata: { ...metadata, parasitic: 'cgd' },
    },
  ];
}

/** i_ds = gm(v_g-v_s) + gmb(v_b-v_s) + (v_d-v_s)/ro, drain to source for
 *  both polarities. */
function mosPrimitives(component, nodes, metadata) {
  const names = {
    gm: parameterName('gm', component.refdes),
    gmb: parameterName('gmb', component.refdes),
    ro: parameterName('ro', component.refdes),
  };
  const channel = component.type.startsWith('pmos') ? 'p' : 'n';
  const explicitBulk = component.def.terminals.some((terminal) => terminal.name === 'b');
  const deviceMetadata = {
    ...metadata,
    device: 'mos',
    channel,
    bulk: {
      node: nodes.b,
      implicit: !explicitBulk,
      ...(!explicitBulk ? { reference: channel === 'p' ? 'VDD' : 'VSS' } : {}),
    },
  };
  return [
    {
      kind: 'resistor',
      id: `${component.refdes}.ro`,
      terminals: { a: nodes.d, b: nodes.s },
      value: names.ro,
      metadata: deviceMetadata,
    },
    {
      kind: 'vccs',
      id: `${component.refdes}.gm`,
      terminals: { a: nodes.d, b: nodes.s },
      value: names.gm,
      control: { a: nodes.g, b: nodes.s },
      metadata: { ...deviceMetadata, controlExpression: `${names.gm}(v_g-v_s)` },
    },
    {
      kind: 'vccs',
      id: `${component.refdes}.gmb`,
      terminals: { a: nodes.d, b: nodes.s },
      value: names.gmb,
      control: { a: nodes.b, b: nodes.s },
      metadata: { ...deviceMetadata, controlExpression: `${names.gmb}(v_b-v_s)` },
    },
  ];
}

function triodePrimitive(component, nodes, metadata) {
  const parameter = parameterName('rds', component.refdes);
  return {
    kind: 'resistor',
    id: `${component.refdes}.rds`,
    terminals: { a: nodes.d, b: nodes.s },
    value: parameter,
    metadata: { ...metadata, device: 'mos', model: 'triode' },
  };
}

function convertMos(component, context) {
  const diagnostics = [];
  const override = context.deviceRegions?.[component.refdes];
  const model = normalizeModel(override ? override.region : component.analysis?.model);
  if (MOS_CURRENT_SOURCE_MODELS.has(model)) {
    diagnostics.push(diagnostic(
      'legacy-mos-current-source',
      `${component.refdes} uses the removed MOS current-source override`,
      component,
      'error',
      'Remove the override. Use the exact MOS model; a zero-controlled device contributes no gm/gmb current, and r_o -> infinity is the channel-length-modulation approximation.',
    ));
    return { primitives: [], diagnostics, nodes: [] };
  }
  if (model && !TRIODE_MODELS.has(model) && !['ro', 'r-o', 'output-resistance', 'small-signal'].includes(model)) {
    diagnostics.push(diagnostic(`unknown-mos-model`, `unknown MOS small-signal model override "${model}"`, component));
    return { primitives: [], diagnostics, nodes: [] };
  }

  const hasBulk = component.def.terminals.some((terminal) => terminal.name === 'b');
  const { nodes, diagnostics: missing } = terminalNodes(component, ['d', 's', 'g', ...(hasBulk ? ['b'] : [])], context);
  diagnostics.push(...missing);
  if (!hasBulk) nodes.b = context.referenceNodes.get(component.type.startsWith('pmos') ? 'VDD' : 'VSS');
  if (diagnostics.length) return { primitives: [], diagnostics, nodes: Object.values(nodes).filter(Boolean) };
  const metadata = { component: component.refdes, model, ...(override ? { deviceRegion: { ...override } } : {}) };
  // A device's own capacitances belong to whichever region it is in.
  const parasitics = includesParasitics(component, context)
    ? parasiticPrimitives(component, nodes, { ...metadata, device: 'mos' })
    : [];
  if (model && TRIODE_MODELS.has(model)) {
    return {
      primitives: [triodePrimitive(component, nodes, metadata), ...parasitics],
      diagnostics,
      nodes: Object.values(nodes),
    };
  }
  return {
    primitives: [...mosPrimitives(component, nodes, metadata), ...parasitics],
    diagnostics,
    nodes: Object.values(nodes),
  };
}

// Amplifiers: an opamp is a voltage-controlled voltage source from its
// inputs' difference to its output, ideal (infinite gain, the inputs held
// equal: a nullor) unless its model says finite gain A or a single pole of
// gain-bandwidth omega_t (A = omega_t / s); a fully differential one adds
// its outputs' common mode held at AC ground. A Gm cell is a VCCS. A CMFB
// input is drawn only: the outputs' common mode stays held, so it takes no
// part (and can be left open).
const OPAMP_TYPES = new Set(['opamp', 'opamp_diff', 'opamp_diff_cmfb']);
const GM_TYPES = new Set(['gm', 'gm_cmfb']);

/** The opamp's gain parameters: its inverse gain is what MNA stamps (0 when ideal). */
export function opampModel(component) {
  const suffix = String(component.refdes).replace(/^U(?=\d)/, '').replace(/[^A-Za-z0-9]/g, '');
  const model = component.analysis?.model;
  if (model === 'finite-gain') return { model, parameter: `A${suffix}` };
  if (model === 'gbw') return { model, parameter: `\\omega_{t${suffix}}` };
  return { model: 'ideal', parameter: null };
}

function convertAmplifier(component, context) {
  const names = component.def.terminals.map((terminal) => terminal.name).filter((name) => name !== 'cmfb');
  const { nodes, touched, diagnostics } = terminalNodes(component, names, context);
  if (diagnostics.length) return { primitives: [], diagnostics, nodes: touched };
  const metadata = { component: component.refdes, device: component.type };
  if (GM_TYPES.has(component.type)) {
    const gm = `Gm${String(component.refdes).replace(/^G(?=\d)/, '')}`;
    return {
      primitives: [{
        kind: 'vccs',
        id: `${component.refdes}.gm`,
        // Gm (v_ip - v_im) leaves om and enters op.
        terminals: { a: nodes.om, b: nodes.op },
        value: gm,
        control: { a: nodes.ip, b: nodes.im },
        metadata: { ...metadata, controlExpression: `${gm}(v_ip-v_im)` },
      }],
      diagnostics: [],
      nodes: touched,
    };
  }
  const { model, parameter } = opampModel(component);
  const amplifier = (id, a, b) => ({
    kind: 'opamp',
    id,
    terminals: { a, b },
    control: { a: nodes.ip, b: nodes.im },
    value: parameter ?? 0,
    metadata: { ...metadata, opampModel: model, ...(parameter ? { opampParameter: parameter } : {}) },
  });
  if (component.type === 'opamp') {
    return { primitives: [amplifier(`${component.refdes}.opamp`, nodes.o, AC_GROUND)], diagnostics: [], nodes: touched };
  }
  return {
    primitives: [
      amplifier(`${component.refdes}.opamp`, nodes.op, nodes.om),
      { kind: 'opamp-cm', id: `${component.refdes}.cm`, terminals: { a: nodes.op, b: nodes.om }, value: 0, metadata },
    ],
    diagnostics: [],
    nodes: touched,
  };
}

/** A diode is its small-signal resistance `r_d = n V_T / I_D` from anode to
 *  cathode, forward biased; marked off (`analysis.resistance` infinite: a
 *  reverse-biased clamp, say), it is open and adds nothing. */
function convertDiode(component, context) {
  const { nodes, touched, diagnostics } = terminalNodes(component, ['a', 'b'], context);
  if (diagnostics.length) return { primitives: [], diagnostics, nodes: touched };
  if (component.analysis?.resistance === 'infinite') return { primitives: [], diagnostics: [], nodes: touched };
  return {
    primitives: [{
      kind: 'resistor',
      id: `${component.refdes}.rd`,
      terminals: { a: nodes.a, b: nodes.b },
      value: parameterName('rd', component.refdes, 'D'),
      metadata: { component: component.refdes, device: 'diode' },
    }],
    diagnostics: [],
    nodes: touched,
  };
}

function convertOneComponent(component, context) {
  if (IGNORED_TYPES.has(component.type)) return { primitives: [], diagnostics: [], nodes: [] };
  if (component.type === 'diode') return convertDiode(component, context);
  if (MOS_TYPES.has(component.type)) return convertMos(component, context);
  if (OPAMP_TYPES.has(component.type) || GM_TYPES.has(component.type)) return convertAmplifier(component, context);
  if (component.type === 'voltage_source' || component.type === 'current_source') {
    const { nodes, touched, diagnostics } = terminalNodes(component, ['a', 'b'], context);
    if (diagnostics.length) return { primitives: [], diagnostics, nodes: touched };
    return {
      primitives: [sourcePrimitive(component, component.type === 'voltage_source' ? 'voltage-source' : 'current-source', nodes.a, nodes.b)],
      diagnostics: [],
      nodes: touched,
    };
  }
  const kind = PASSIVE_TYPES.get(component.type);
  if (kind) {
    const { nodes, touched, diagnostics } = terminalNodes(component, ['a', 'b'], context);
    if (diagnostics.length) return { primitives: [], diagnostics, nodes: touched };
    // "Treat as R = infinity" (model.js `setComponentAnalysis`, a per-component
    // small-signal attribute, mirroring the MOS triode `analysis.model`
    // override) removes the branch entirely — an open circuit is exactly "no
    // primitive here", not a primitive carrying an infinite value.
    if (kind === 'resistor' && component.analysis?.resistance === 'infinite') {
      return { primitives: [], diagnostics: [], nodes: touched };
    }
    return { primitives: [twoTerminalPrimitive(component, kind, nodes.a, nodes.b)], diagnostics: [], nodes: touched };
  }
  const terminals = component.def?.terminals
    ?.map((terminal) => terminalNode(component, terminal.name, context))
    .filter(Boolean) || [];
  if (terminals.length) {
    return {
      primitives: [],
      // Its nodes let the pipeline refuse it when it touches the solved circuit.
      diagnostics: [{ ...diagnostic('unsupported-component', `${component.type} has no exact small-signal primitive conversion`, component, 'warning'), nodes: terminals }],
      nodes: terminals,
    };
  }
  return { primitives: [], diagnostics: [], nodes: [] };
}

/** Convert each supported electrical component in a Circuit. */
export function convertCircuitToPrimitives(circuit, context) {
  const primitives = [];
  const diagnostics = [];
  const nodes = new Set();
  for (const component of circuit.components.values()) {
    const converted = convertOneComponent(component, context);
    primitives.push(...converted.primitives);
    diagnostics.push(...converted.diagnostics);
    converted.nodes.forEach((node) => nodes.add(node));
  }
  return {
    ok: !diagnostics.some((entry) => entry.severity === 'error'),
    primitives,
    diagnostics,
    nodes: [...nodes].sort(),
  };
}
