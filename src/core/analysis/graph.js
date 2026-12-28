import { AC_GROUND } from './context.js';

/** A function from a node to the one that stands for it: AC ground, or its alias. */
function canonicalizer({ acGroundIds, nodeAliases } = {}) {
  return (node) => (acGroundIds?.has(node) ? AC_GROUND : nodeAliases?.get(node) || node);
}

/** The nodes a primitive ties together, ground aside: its terminals and its
 *  controls. A current source and a branch with no admittance tie none. */
function tiedNodes({ kind, terminals, control, value }, canonicalNode) {
  if (kind === 'current-source') return [];
  if (['capacitor', 'conductance', 'admittance'].includes(kind) && isZero(value)) return [];
  return [...new Set([terminals.a, terminals.b, control?.a, control?.b].map(canonicalNode))]
    .filter((node) => node && node !== AC_GROUND);
}

function isZero(value) {
  if (value?.kind === 'rational') return value.budgetExceeded !== true && isZero(value.numerator);
  return value?.kind === 'number' ? value.numerator === 0n : value === 0;
}

/**
 * Split a coupled primitive set at `node`, treating it (like ground) as a
 * non-traversable boundary. Each returned component is a maximal set of
 * primitives whose non-ground, non-`node` nodes are mutually reachable
 * without passing through `node`; a VCCS's control nodes count toward its
 * reach exactly as they do for the relevance walk above, so a primitive
 * that couples two can-be components (directly, or through a control
 * terminal) forces them into one component instead of a false split.
 * Returns `null` when `node` is not an articulation point (fewer than two
 * components result), so the caller's single combined solve remains the
 * only correct option. A primitive touching only `node` and ground (a direct
 * node-to-ground branch) is a component of its own, after the others.
 * Returns the components, each a list of indices into `primitives`.
 */
export function splitAtNode(primitives, node, options) {
  const canonicalNode = canonicalizer(options);
  const target = canonicalNode(node);
  if (target === AC_GROUND) return null;

  const parent = new Map();
  const find = (value) => {
    if (!parent.has(value)) parent.set(value, value);
    let root = value;
    while (parent.get(root) !== root) root = parent.get(root);
    parent.set(value, root);
    return root;
  };
  const entries = primitives.map((primitive, index) => {
    const nodes = tiedNodes(primitive, canonicalNode);
    return { index, nodes: nodes.filter((other) => other !== target), touchesTarget: nodes.includes(target) };
  });
  for (const { nodes } of entries) for (const other of nodes.slice(1)) parent.set(find(nodes[0]), find(other));

  const groups = new Map();
  const shunts = [];
  for (const { index, nodes, touchesTarget } of entries) {
    if (!nodes.length) {
      if (touchesTarget) shunts.push([index]);
      continue;
    }
    const root = find(nodes[0]);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(index);
  }
  const components = [...groups.values(), ...shunts];
  return components.length < 2 ? null : components;
}

/**
 * Return the primitive subgraph coupled to the supplied analysis ports.
 * Ground is a terminal boundary, never a traversable bridge between islands.
 */
export function coupledSubgraph(primitives, roots, options) {
  const canonicalNode = canonicalizer(options);
  const nodesOf = primitives.map((primitive) => tiedNodes(primitive, canonicalNode));
  const adjacency = new Map();
  nodesOf.forEach((nodes, index) => {
    for (const node of nodes) {
      if (!adjacency.has(node)) adjacency.set(node, []);
      adjacency.get(node).push(index);
    }
  });

  const rootNodes = [...new Set(roots.map(canonicalNode))].filter((root) => root && root !== AC_GROUND);
  const included = new Set();
  // A Set visits what is added to it: the walk goes on until it finds no new node.
  const visited = new Set(rootNodes);
  for (const node of visited) {
    for (const index of adjacency.get(node) || []) {
      included.add(index);
      for (const next of nodesOf[index]) visited.add(next);
    }
  }

  const primitiveIndices = primitives.map((_, index) => index).filter((index) => included.has(index));
  return {
    nodeOrder: [...new Set([...rootNodes, ...primitiveIndices.flatMap((index) => nodesOf[index])])],
    primitives: primitiveIndices.map((index) => primitives[index]),
    primitiveIndices,
    diagnostics: rootNodes.length ? [] : [{ code: 'missing-roots', message: 'at least one non-ground analysis root is required' }],
  };
}
