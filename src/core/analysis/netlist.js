import { formatExpression } from './rational.js';
import { renderExpression } from './present.js';
import { compareNames } from '../compare-names.js';

const AC_GROUND_NAMES = new Set(['0', '@AC_GROUND', 'AC_GROUND', 'GND', 'VSS', 'VDD', 'VCM']);

const KIND_ORDER = new Map([
  ['resistor', 10],
  ['capacitor', 20],
  ['inductor', 30],
  ['voltage-source', 40],
  ['current-source', 50],
  ['admittance', 65],
  ['vccs', 80],
  ['opamp', 90],
  ['opamp-cm', 95],
]);

function primitiveName(primitive) {
  return String(primitive.metadata?.component ?? primitive.id);
}

function stableCompare(left, right) {
  return compareNames(String(left), String(right))
    || String(left).localeCompare(String(right));
}

function sortedPrimitives(primitives) {
  return [...primitives].sort((left, right) => {
    return (KIND_ORDER.get(left.kind) ?? 900) - (KIND_ORDER.get(right.kind) ?? 900)
      || stableCompare(primitiveName(left), primitiveName(right))
      || stableCompare(left.id, right.id);
  });
}

function rawName(value) {
  if (value && typeof value === 'object' && value.kind) {
    if (value.kind === 'symbol') return value.name;
    if (value.kind === 'rational') {
      const numeratorText = rawName(value.numerator);
      const unitDenominator = value.denominator?.kind === 'number'
        && value.denominator.numerator === 1n && value.denominator.denominator === 1n;
      return unitDenominator ? numeratorText : `${numeratorText}/${rawName(value.denominator)}`;
    }
    return formatExpression(value);
  }
  return String(value);
}

function textbookName(value) {
  const raw = rawName(value);
  if (raw === '0' || raw === '@AC_GROUND') return '0';
  if (raw.includes('_{') || raw.includes('^{')) return raw;
  if (/^V[A-Za-z0-9]+$/.test(raw)) return `V_{${raw.slice(1)}}`;
  if (/^g(?:m|mb|o)[A-Za-z0-9_]*$/.test(raw)) {
    const match = raw.match(/^(g)(m|mb|o)(.*)$/);
    return `${match[1]}_{${match[2]}${match[3]}}`;
  }
  if (/^rds[A-Za-z0-9_]*$/.test(raw)) return `r_{ds${raw.slice(3)}}`;
  if (/^rd[A-Za-z0-9_]*$/.test(raw)) return `r_{d${raw.slice(2)}}`;
  if (/^ro[A-Za-z0-9_]*$/.test(raw)) return `r_{o${raw.slice(2)}}`;
  if (/^[RCL][A-Za-z0-9_]+$/.test(raw)) return `${raw[0]}_{${raw.slice(1)}}`;
  return raw;
}

/** How a node reads in the netlist: AC ground is `0`, a net has its name. */
function nodeResolver({ acGroundIds, nodeNames }) {
  return (node) => (AC_GROUND_NAMES.has(node) || acGroundIds.has(node) ? '0' : textbookName(nodeNames.get(node) ?? node));
}

function branchLine(prefix, primitive, a, b) {
  return `${prefix}_${primitiveName(primitive)} ${a} ${b} ${textbookName(primitive.value)}`;
}

function bulkNote(primitive, resolveNode) {
  const bulk = primitive.metadata?.bulk;
  if (!bulk?.implicit) return null;
  const bulkNode = resolveNode(bulk.node);
  const sourceNode = resolveNode(primitive.terminals.b);
  if (bulkNode === sourceNode) return null;
  return `* ${primitiveName(primitive)} bulk: implicit ${textbookName(bulk.reference)} is AC ground; v_{bs} = ${bulkNode}-${sourceNode}`;
}

/** The letters a two-terminal line starts with: a resistor's say what it stands for. */
const LINE_PREFIXES = { capacitor: 'C', inductor: 'L', 'voltage-source': 'V', 'current-source': 'I' };
function linePrefix({ kind, metadata }) {
  if (kind !== 'resistor') return LINE_PREFIXES[kind];
  if (metadata?.model === 'triode') return 'RDS';
  return { diode: 'RD', mos: 'RO' }[metadata?.device] || 'R';
}

function describePrimitive(primitive, resolveNode, options) {
  const { kind, id, metadata = {} } = primitive;
  const name = primitiveName(primitive);
  const a = resolveNode(primitive.terminals.a);
  const b = resolveNode(primitive.terminals.b);
  const prefix = linePrefix(primitive);
  if (prefix) return { kind: prefix === 'RDS' ? 'triode-resistance' : kind, id, line: branchLine(prefix, primitive, a, b), notes: [] };
  if (kind === 'admittance') {
    const format = (value) => value?.kind ? renderExpression(value, options) : textbookName(value);
    const notes = metadata.millerBridge ? [
      `* Miller bridge ${metadata.feedbackComponents.join(', ')} replaced by two shunts: ${resolveNode(metadata.gate)} -> ${resolveNode(metadata.drain)}; Z_fb = ${format(metadata.feedbackImpedance)}; A_v0 = ${format(metadata.gain)} (bridge removed)`,
      `* ${id}: ${metadata.millerSide} shunt admittance from the Miller approximation`,
      ...(metadata.millerSymbol ? [`* ${metadata.millerSymbol} = ${format(metadata.millerCapacitance)}`] : []),
    ] : [];
    return { kind, id, line: `Y_${id} ${a} ${b} ${format(primitive.value)}`, notes };
  }
  if (kind === 'opamp-cm') {
    return { kind, id, line: `* ${name}: output common mode (${a}+${b})/2 held at AC ground`, notes: [] };
  }
  const plus = resolveNode(primitive.control.a);
  const minus = resolveNode(primitive.control.b);
  if (kind === 'opamp') {
    // A VCVS: E out ref in+ in- gain (an ideal opamp's gain is infinite).
    const model = metadata.opampModel;
    const parameter = textbookName(metadata.opampParameter);
    const gain = model === 'finite-gain' ? parameter : model === 'gbw' ? `${parameter}/s` : '\\infty';
    const describe = { ideal: 'ideal (inputs held equal)', 'finite-gain': 'finite gain', gbw: 'single pole, A = omega_t/s' }[model];
    return { kind, id, line: `E_${name} ${a} ${b} ${plus} ${minus} ${gain}`, notes: [`* ${name}: opamp, ${describe}`] };
  }
  const value = textbookName(primitive.value);
  const annotation = `${value}(${plus}-${minus})`;
  return {
    kind,
    id,
    line: `G_${name} ${a} ${b} ${plus} ${minus} ${value}`,
    annotation,
    notes: [bulkNote(primitive, resolveNode), `* G_${name} current: ${annotation}`].filter(Boolean),
  };
}

/**
 * The solved small-signal model as a deterministic text netlist, with its
 * structured entries. `options`: `acGroundIds`, `nodeNames`, and the
 * equations' own rendering options.
 */
export function describeSmallSignalNetlist(primitives, options = {}) {
  const resolveNode = nodeResolver(options);
  const entries = sortedPrimitives(primitives).map((primitive) => describePrimitive(primitive, resolveNode, options));
  const notes = [...new Set(entries.flatMap((entry) => entry.notes))];
  // A note stands one time, above the first line it tells about.
  const body = new Set(entries.flatMap((entry) => [...entry.notes, entry.line]));
  const lines = ['* Small-signal equivalent (symbolic; no numerical values)', ...body];
  if (entries.length === 0) lines.push('* (no small-signal primitives)');
  return { lines, entries, notes, text: lines.join('\n') };
}
