import { createRationalOps } from './algebra-ops.js';
import { solveMNA } from './solve.js';
import { compactRational } from './compact.js';
import { applyApproximations, intrinsicallyDominates } from './approximation.js';
import { renderExpression } from './present.js';
import { compareNames } from '../compare-names.js';

/** The work limit of the stage factoring. A differential pair with its tail and mirror needs this much. */
const STAGE_OPERATIONS = 30000;


function reachable(edges, start, excluded = -1) {
  const seen = new Set();
  const queue = start === excluded ? [] : [start];
  for (let head = 0; head < queue.length; head++) {
    const node = queue[head];
    if (seen.has(node) || node === excluded) continue;
    seen.add(node);
    queue.push(...edges[node].filter((next) => !seen.has(next) && next !== excluded));
  }
  return seen;
}

/**
 * A matrix entry A[row][column] is a directed dependency column -> row.
 * Reciprocal loading and controlled-source feedback therefore remain in
 * one coupled block. A signal cut must dominate the output and have no
 * return path from the output; merely lying on a drawn signal path is not
 * sufficient to license multiplying independent stage gains.
 */
function findSignalCuts(pipeline, ops) {
  const { system, context, excitations } = pipeline;
  const input = system.unknowns.indexOf(`V(${context.input.node})`);
  const output = system.unknowns.indexOf(`V(${context.output.node})`);
  const source = system.unknowns.indexOf(`I(${excitations.input.name})`);
  const edges = system.unknowns.map(() => []);
  const reverse = system.unknowns.map(() => []);
  for (let row = 0; row < edges.length; row++) {
    if (row === input || row === source) continue;
    for (let column = 0; column < edges.length; column++) {
      if (column === source || column === row || ops.isZero(system.A[row][column])) continue;
      edges[column].push(row);
      reverse[row].push(column);
    }
  }
  const fromInput = reachable(edges, input);
  const fromOutput = reachable(edges, output);
  const cuts = [...fromInput].filter((index) => index !== input && index !== output
    && system.unknowns[index].startsWith('V(') && !fromOutput.has(index)
    && !reachable(edges, input, index).has(output));
  // Dominators of one output form an ordered chain. Reachability gives its
  // order without depending on the circuit's insertion order or geometry.
  cuts.sort((a, b) => reachable(edges, a).has(b) ? -1 : 1);
  return { input, output, cuts, edges, reverse };
}

function drivingImpedance(pipeline, index, graph, ops) {
  if (index === graph.output) return pipeline.queries.outputImpedance.branchValue || pipeline.queries.outputImpedance.value;
  const forward = reachable(graph.edges, index);
  const backward = reachable(graph.reverse, index);
  const block = [...forward].filter((node) => backward.has(node));
  const local = block.indexOf(index);
  const system = {
    A: block.map((row) => block.map((column) => pipeline.system.A[row][column])),
    B: block.map((_, row) => [row === local ? ops.one : ops.zero]),
    unknowns: block.map((row) => pipeline.system.unknowns[row]),
  };
  const solved = solveMNA(system, { ops });
  return solved.ok ? compactRational(solved.columns[0][local], ops) : null;
}

/** The block of the node of unknown `index`, and the current that the nodes
 *  outside it drive into a row, per volt at unknown `previous`. */
function stageBlock(pipeline, index, previous, graph, ops) {
  const forward = reachable(graph.edges, index);
  const backward = reachable(graph.reverse, index);
  const block = [...forward].filter((node) => backward.has(node));
  const upstream = pipeline.solution.columns[0][previous];
  const rhs = (row) => pipeline.system.A[row].reduce((sum, coefficient, column) => {
    if (block.includes(column) || ops.isZero(coefficient)) return sum;
    const voltage = pipeline.solution.columns[0][column];
    if (ops.isZero(voltage)) return sum;
    const normalized = column === previous ? ops.one : compactRational(ops.div(voltage, upstream), ops);
    return ops.sub(sum, ops.mul(coefficient, normalized));
  }, ops.zero);
  return { block, rhs };
}

/**
 * The stage's gain from one solve of its block, driven from the stage
 * before. g_m times Z gives the same value, but the inner determinant of a
 * coupled block is in the denominator of g_m and in the numerator of Z, and
 * the product keeps both: it shows too many poles and zeros.
 */
function blockGain(pipeline, index, previous, graph, ops) {
  const { block, rhs } = stageBlock(pipeline, index, previous, graph, ops);
  const system = {
    A: block.map((row) => block.map((column) => pipeline.system.A[row][column])),
    B: block.map((row) => [rhs(row)]),
    unknowns: block.map((row) => pipeline.system.unknowns[row]),
  };
  const solved = solveMNA(system, { ops });
  return solved.ok ? compactRational(solved.columns[0][block.indexOf(index)], ops) : null;
}

function shortCircuitTransadmittance(pipeline, index, previous, graph, ops) {
  const { block, rhs } = stageBlock(pipeline, index, previous, graph, ops);
  const internal = block.filter((node) => node !== index);
  const system = {
    A: internal.map((row) => internal.map((column) => pipeline.system.A[row][column])),
    B: internal.map((row) => [rhs(row)]),
    unknowns: internal.map((row) => pipeline.system.unknowns[row]),
  };
  const solved = internal.length ? solveMNA(system, { ops }) : { ok: true, columns: [[]] };
  if (!solved.ok) return null;
  return compactRational(internal.reduce((current, column, i) => ops.sub(
    current, ops.mul(pipeline.system.A[index][column], solved.columns[0][i]),
  ), rhs(index)), ops);
}

/**
 * Whether an expression carries a sum. A product is worth showing factored
 * when one of its factors is a combination -- `g_m (r_o || R_D)` reads far
 * better than the ratio it expands to -- but two monomials multiplied are
 * always shorter multiplied out: `g_{m1} (1/g_{m2})` is `g_{m1}/g_{m2}`, and
 * `g_m (1/g_m)` is 1.
 */
export function carriesSum(value) {
  if (!value || typeof value !== 'object') return false;
  if (value.kind === 'add') return true;
  if (value.kind === 'rational') return carriesSum(value.numerator) || carriesSum(value.denominator);
  if (value.kind === 'multiply') return value.factors.some(carriesSum);
  if (value.kind === 'power') return carriesSum(value.base);
  return false;
}

export function approximateTopology(topology, queries, options) {
  if (!topology.stages.length) return null;
  const ops = createRationalOps({ variable: options.variable || 's', maxOperations: STAGE_OPERATIONS });
  const localOptions = { ...options, budget: ops.budget, rational: { budget: ops.budget } };
  try {
    const identities = [];
    const stages = topology.stages.map((stage, index) => {
      const gm = applyApproximations(stage.transadmittance, localOptions);
      let load = applyApproximations(stage.impedance, localOptions);
      const parallel = index === topology.stages.length - 1 ? queries.outputImpedance.equivalence : null;
      if (parallel) {
        const branches = parallel.operands.map((branch) => applyApproximations(branch, localOptions));
        // Leave singular/infinite branches to the complete rational limit.
        if (branches.every((branch) => branch.selected.kind !== 'infinity')) {
          const reduced = branches.map((branch) => branch.selected);
          // The branches also compete with each other: a parallel combination
          // is set by its smallest impedance, so `g_m r_o >> 1` drops an r_o
          // branch beside a 1/g_m one. It never drops R_S or R_D, which that
          // assumption says nothing about.
          const dropped = new Set();
          const devices = [];
          reduced.forEach((branch, index) => {
            const swamped = reduced.some((other, otherIndex) => {
              if (index === otherIndex || dropped.has(otherIndex)) return false;
              const verdict = intrinsicallyDominates(branch, other, localOptions);
              if (verdict.dominated) devices.push(...verdict.devices);
              return verdict.dominated;
            });
            if (swamped) dropped.add(index);
          });
          const operands = dropped.size && dropped.size < reduced.length
            ? reduced.filter((_, index) => !dropped.has(index))
            : reduced;
          const combined = operands.reduce((a, b) => a === null ? b : ops.div(ops.mul(a, b), ops.add(a, b)), null);
          load = {
            ...load,
            selected: combined,
            assumptions: [
              ...branches.flatMap((branch) => branch.assumptions),
              ...(operands.length === reduced.length ? [] : devices.map((id) => `g_m r_o >> 1 (${id})`)),
            ],
          };
          if (operands.length > 1) identities.push({ kind: 'parallel-resistance', equivalent: combined, operands });
        }
      }
      const gain = compactRational(ops.mul(gm.selected, load.selected), ops);
      // Keep the proven product only when the factored form is the shorter
      // read. After the load has collapsed to 1/g_m, `g_m (1/g_m)` says less
      // than the 1 it multiplies out to.
      if (stage.active !== false && (carriesSum(gm.selected) || carriesSum(load.selected))) {
        identities.push({ kind: 'product', equivalent: gain, operands: [gm.selected, load.selected] });
      }
      return { gain, gm, load };
    });
    const selected = stages.reduce((a, stage) => ops.mul(a, stage.gain), ops.one);
    if (stages.length > 1) identities.push({ kind: 'product', equivalent: selected, operands: stages.map((stage) => stage.gain) });
    if (ops.budget.exceeded) return null;
    return { selected, output: stages.at(-1).load, identities,
      assumptions: [...new Set(stages.flatMap((stage) => [...stage.gm.assumptions, ...stage.load.assumptions]))] };
  } catch {
    return null;
  }
}

/** The symbol names in a value (a name as a string counts as one). */
function symbolNames(value, out = new Set()) {
  if (typeof value === 'string') out.add(value);
  else if (value?.kind === 'symbol') out.add(value.name);
  else if (value && typeof value === 'object') {
    for (const key of ['terms', 'factors']) for (const item of value[key] || []) symbolNames(item, out);
    for (const key of ['base', 'numerator', 'denominator']) symbolNames(value[key], out);
  }
  return out;
}

const namesAny = (value, names) => [...symbolNames(value)].some((name) => names.has(name));

/**
 * Construct a hierarchy of exact port identities: stage gain = signed
 * short-circuit transadmittance times driving-point impedance, and total
 * gain = the gains across successive unilateral signal cuts. All loading
 * inside a stage stays in its coupled block. Optional factoring has its
 * own bounded budget so it cannot invalidate an already successful solve.
 */
export function buildTopologyIdentities(pipeline, options = {}) {
  const empty = { identities: [], stages: [] };
  if (options.topologicalPresentation === false || pipeline.queries.transfer.value?.kind !== 'rational'
      || pipeline.system?.nullorReduced
      || !pipeline.selectedMna.some((primitive) => primitive.kind === 'vccs')) return empty;
  const ops = createRationalOps({ variable: options.variable || 's', maxOperations: STAGE_OPERATIONS });
  try {
    const graph = findSignalCuts(pipeline, ops);
    const transconductances = new Set();
    for (const primitive of pipeline.selectedMna) if (primitive.kind === 'vccs') symbolNames(primitive.value, transconductances);
    const stages = [];
    const identities = [];
    const gains = [];
    let previous = graph.input;
    for (const index of [...graph.cuts, graph.output]) {
      const upstream = pipeline.solution.columns[0][previous];
      const voltage = pipeline.solution.columns[0][index];
      if (ops.isZero(upstream) || ops.isZero(voltage)) return empty;
      const impedance = drivingImpedance(pipeline, index, graph, ops);
      if (!impedance || ops.isZero(impedance) || impedance.kind === 'infinity') return empty;
      const transadmittance = shortCircuitTransadmittance(pipeline, index, previous, graph, ops);
      if (!transadmittance) return empty;
      const product = ops.mul(transadmittance, impedance);
      const gain = blockGain(pipeline, index, previous, graph, ops) || product;
      // g_m times what it drives reads as a textbook stage; a passive one
      // (a series input resistor, 1/R_1 times R_1/(1 + s C R_1)) reads
      // better as its gain.
      const active = namesAny(transadmittance, transconductances);
      if (active) identities.push({ kind: 'product', equivalent: product, operands: [transadmittance, impedance] });
      gains.push(gain);
      // The node voltages of the stage's coupled block: one, or several coupled
      // through a branch between them (C_M between V_O1 and V_OUT).
      const forward = reachable(graph.edges, index);
      const backward = reachable(graph.reverse, index);
      const blockNodes = [...forward].filter((node) => backward.has(node)).map((node) => pipeline.system.unknowns[node]).filter((name) => name.startsWith('V('));
      stages.push({
        from: pipeline.system.unknowns[previous], to: pipeline.system.unknowns[index],
        gain, transadmittance, impedance, active, blockNodes,
      });
      previous = index;
    }
    if (gains.length > 1) identities.push({ kind: 'product', equivalent: pipeline.queries.transfer.value, operands: gains });
    if (ops.budget.exceeded) return empty;
    return { identities, stages };
  } catch {
    return empty;
  }
}

/**
 * The branches at the node of unknown `index`, as impedances to AC ground,
 * when the node is alone in its block: its driving-point impedance is then
 * the branches in parallel. A merged parallel branch (`reduce.js`) gives its
 * own branches back. Returns null when the branches do not add up to the
 * node's own admittance (an inductor or a source on the node, say).
 */
function nodeBranches(pipeline, index, ops) {
  const unknown = pipeline.system.unknowns[index];
  const at = (id) => id !== undefined && `V(${id})` === unknown;
  const proofs = pipeline.networkReductionProofs || [];
  const branches = [];
  let sum = ops.zero;
  for (const element of pipeline.selectedMna) {
    const { a, b } = element.terminals || {};
    if (!at(a) && !at(b)) continue;
    let admittance;
    if (['resistor', 'admittance', 'conductance', 'capacitor'].includes(element.kind)) {
      if (at(a) && at(b)) continue;
      admittance = element.kind === 'resistor' ? ops.div(ops.one, element.value) : element.value;
    } else if (element.kind === 'vccs') {
      // A transconductance loads its own output node only through its control (a diode).
      const control = element.control || {};
      const out = (at(a) ? 1 : 0) - (at(b) ? 1 : 0);
      const sense = (at(control.a) ? 1 : 0) - (at(control.b) ? 1 : 0);
      if (!out || !sense) continue;
      admittance = out * sense > 0 ? element.value : ops.neg(element.value);
    } else if (element.kind === 'current-source') {
      continue;
    } else {
      return null;
    }
    sum = ops.add(sum, admittance);
    const impedance = ops.div(ops.one, admittance);
    const merged = proofs.find((proof) => ops.isZero(ops.sub(proof.impedance, impedance)));
    branches.push(...(merged ? merged.operands : [impedance]));
  }
  if (!branches.length || !ops.isZero(ops.sub(sum, pipeline.system.A[index][index]))) return null;
  return branches;
}

/** Branches in textbook order: a device's r_o, then resistors R (r_{o5} before r_{o10}), then the rest. */
function branchOrder(a, b) {
  // A symbol over one is a symbol.
  const name = (x) => (x?.kind === 'symbol' ? x.name
    : x?.kind === 'rational' && x.numerator?.kind === 'symbol' && x.denominator?.kind === 'number' && x.denominator.numerator === x.denominator.denominator ? x.numerator.name : null);
  const rank = (x) => (name(x) === null ? 2 : /^[a-z]/.test(name(x)) ? 0 : 1);
  return rank(a) - rank(b) || (name(a) !== null && name(b) !== null ? compareNames(name(a), name(b)) : 0);
}

/**
 * The stages of a unilateral cascade for the report: each stage's signed
 * transadmittance, the impedance at its output node (as branches in
 * parallel when the node is alone in its block), and the poles and zeros of
 * that impedance. A_v is the product of the stage gains, so the poles of
 * A_v are the poles of the node impedances together: each pole has a node.
 * The selected approximations apply to each part. Null with fewer than two
 * stages (one stage is A_v itself).
 */
export function stageDetails(pipeline, topology, options) {
  if ((topology?.stages || []).length < 2) return null;
  const ops = createRationalOps({ variable: options.variable || 's', maxOperations: 20000 });
  const localOptions = { ...options, budget: ops.budget, rational: { budget: ops.budget } };
  const approximate = (value) => applyApproximations(value, localOptions);
  try {
    const unknowns = pipeline.system.unknowns;
    const stages = topology.stages.map((stage) => {
      const index = unknowns.indexOf(stage.to);
      const gm = approximate(stage.transadmittance);
      // Branches in parallel only at a node alone in its block: in a coupled
      // block the other nodes move too, and the node's own branches are not its impedance.
      const raw = index >= 0 && (stage.blockNodes || []).length <= 1 ? nodeBranches(pipeline, index, ops) : null;
      let branches = null;
      let impedance;
      const assumptions = [...gm.assumptions];
      if (raw && raw.length > 1) {
        // A branch keeps its exact form when the approximation does not read
        // shorter: r_o (1 + g_m R) beside 1 + g_m (r_o || R) says less.
        const reduced = raw.map((branch) => {
          const approximated = approximate(branch);
          if (approximated.selected === branch || !approximated.assumptions.length) return approximated;
          return renderExpression(branch).length <= renderExpression(approximated.selected).length
            ? { selected: branch, assumptions: [] } : approximated;
        });
        assumptions.push(...reduced.flatMap((branch) => branch.assumptions));
        // A branch that g_m r_o >> 1 says is far larger than another drops out.
        const kept = reduced.filter((branch, i) => !reduced.some((other, j) => {
          if (i === j) return false;
          const verdict = intrinsicallyDominates(branch.selected, other.selected, localOptions);
          if (verdict.dominated) assumptions.push(...verdict.devices.map((id) => `g_m r_o >> 1 (${id})`));
          return verdict.dominated;
        })).map((branch) => branch.selected);
        branches = (kept.length ? kept : reduced.map((branch) => branch.selected)).sort(branchOrder);
        impedance = branches.reduce((a, b) => (a === null ? b : ops.div(ops.mul(a, b), ops.add(a, b))), null);
      } else {
        const load = approximate(stage.impedance);
        assumptions.push(...load.assumptions);
        impedance = load.selected;
      }
      impedance = compactRational(impedance, ops);
      // A coupled block's gain from its exact gain: g_m and Z approximated
      // apart no longer share the inner determinant exactly, and it does not cancel.
      let gain;
      if ((stage.blockNodes || []).length > 1 && stage.gain) {
        const whole = approximate(stage.gain);
        assumptions.push(...whole.assumptions);
        gain = whole.selected;
      } else gain = compactRational(ops.mul(gm.selected, impedance), ops);
      return {
        from: stage.from,
        to: stage.to,
        blockNodes: stage.blockNodes || [stage.to],
        active: stage.active !== false,
        transadmittance: gm.selected,
        impedance,
        branches,
        gain,
        assumptions: [...new Set(assumptions)],
      };
    });
    if (ops.budget.exceeded) return null;
    return stages;
  } catch {
    return null;
  }
}
