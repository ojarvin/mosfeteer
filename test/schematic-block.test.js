import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../src/core/model.js';
import { evaluate, runCommand } from '../src/core/commands.js';
import { editorOverlay, svgString } from '../src/core/render.js';
import { moveAnnotationEndpoint } from '../src/web/interaction.js';
import { hasPinArrowhead } from '../src/core/pin-arrowheads.js';
import { GRID } from '../src/core/grid.js';

test('schematic block exposes perimeter pins, centered value text, and no dangling-pin error', () => {
  const circuit = new Circuit();
  const block = circuit.addComponent('block', { refdes: 'B1', value: 'FVF', x: 0, y: 0 });
  assert.equal(block.def.terminals.length, 12);
  assert.deepEqual(block.worldTerminals().map(({ x, y }) => `${x},${y}`), [
    '-40,-80', '40,-80', '80,-40', '80,40', '40,80', '-40,80', '-80,40', '-80,-40',
    '0,-80', '80,0', '0,80', '-80,0',
  ]);
  const report = evaluate(circuit);
  assert.equal(report.ok, true);
  assert.deepEqual(report.unconnectedTerminals, []);
  assert.match(svgString(circuit), /font-size="46"[^>]*>FVF<\/text>/);
  assert.doesNotMatch(svgString(circuit, { terminals: false, junctions: false }), /<circle/);
  const wireOverlay = editorOverlay(circuit, { wireMode: true });
  assert.equal((wireOverlay.match(/cx="0" cy="-80"/g) || []).length, 1);
});

test('schematic block captions preserve block-style multiline text', () => {
  const circuit = new Circuit();
  circuit.addComponent('block', { refdes: 'B1', value: 'Gain\nstage', x: 0, y: 0 });
  const svg = svgString(circuit);
  assert.match(svg, /<tspan x="0" dy="-23">Gain<\/tspan>/);
  assert.match(svg, /<tspan x="0" dy="46">stage<\/tspan>/);
});

test('schematic blocks remain part of component overlap checks', () => {
  const circuit = new Circuit();
  circuit.addComponent('block', { refdes: 'B1', x: 0, y: 0 });
  circuit.addComponent('resistor', { refdes: 'R1', x: 0, y: 0 });
  circuit.addLabel({ text: 'overlap', x: 0, y: 0 });
  const report = evaluate(circuit);
  assert.equal(report.overlappingBBoxes.length, 1);
  assert.ok(report.labelComponentOverlaps.some((message) => /B1\(block\)/.test(message)));
  assert.equal(report.ok, false);
  assert.ok(report.issues.some((issue) => issue.kind === 'component-overlap'));
});

test('schematic block terminals connect with ordinary outward-routed wires', () => {
  const circuit = new Circuit();
  const block = circuit.addComponent('block', { refdes: 'B1', x: 0, y: 0 });
  const resistor = circuit.addComponent('resistor', { refdes: 'R1', x: 320, y: 0 });
  // The path leaves the perimeter pin in its outward direction. It has no
  // connector arrowhead and does not cross the block body.
  circuit.wireDirectTo(`${block.refdes}.T3`, `${resistor.refdes}.a`, [{ x: 160, y: -40 }]);
  const report = evaluate(circuit);
  assert.deepEqual(report.wireThroughBBoxes, []);
  assert.doesNotMatch(svgString(circuit), /<polygon/);
});

test('schematic block edge midpoint terminals are wireable', () => {
  const circuit = new Circuit();
  const block = circuit.addComponent('block', { refdes: 'B1', x: 0, y: 0 });
  const resistor = circuit.addComponent('resistor', { refdes: 'R1', x: 0, y: -320 });
  circuit.connect('B1.T9', 'R1.a');
  assert.deepEqual(block.terminalWorld('T9'), { x: 0, y: -80 });
  assert.equal(circuit.netOfTerminal('B1.T9')?.terminals.some((t) => t.comp === 'B1' && t.term === 'T9'), true);
});

test('resizing a schematic block materializes new perimeter terminals', () => {
  const circuit = new Circuit();
  const block = circuit.addComponent('block', { refdes: 'B1', x: 0, y: 0 });
  assert.equal(block.worldTerminals().length, 12);
  block.setBlockSize({ w: 240, h: 240 });
  assert.equal(block.worldTerminals().length, 20);
  assert.ok(block.worldTerminals().some(({ name, x, y }) => name === 'T13' && x === 0 && y === 120));
});

test('schematic blocks resize from a world rectangle and preserve connected terminal identity', () => {
  const circuit = new Circuit();
  const block = circuit.addComponent('block', { refdes: 'B1', x: 0, y: 0 });
  const resistor = circuit.addComponent('resistor', { refdes: 'R1', x: 320, y: 0 });
  circuit.connect('B1.T3', 'R1.a');
  const net = circuit.netOfTerminal('B1.T3');
  circuit.resizeBlock('B1', { x: -80, y: -80, w: 240, h: 240 });
  assert.deepEqual(block.bboxWorld(), { x: -80, y: -80, w: 240, h: 240 });
  assert.ok(block.localTerminal('T3'));
  assert.equal(circuit.netOfTerminal('B1.T3').id, net.id);
  assert.deepEqual(evaluate(circuit).wireThroughBBoxes, []);
  const restored = Circuit.fromJSON(circuit.toJSON());
  assert.deepEqual(restored.components.get('B1').bboxWorld(), { x: -80, y: -80, w: 240, h: 240 });
  assert.ok(restored.components.get('B1').localTerminal('T3'));
  assert.match(svgString(restored), /<rect x="-120" y="-120" width="240" height="240"/);
});

test('schematic block resize preserves occupied perimeter positions and clamps shrinking edges', () => {
  const circuit = new Circuit();
  const block = circuit.addComponent('block', { refdes: 'B1', x: 0, y: 0 });
  const resistor = circuit.addComponent('resistor', { refdes: 'R1', x: 80, y: -320 });
  const net = circuit.connect('B1.T9', 'R1.a');

  assert.deepEqual(block.terminalWorld('T9'), { x: 0, y: -80 });
  circuit.resizeBlock('B1', { x: -160, y: -80, w: 240, h: 160 });
  assert.deepEqual(block.bboxWorld(), { x: -160, y: -80, w: 240, h: 160 });
  assert.deepEqual(block.terminalWorld('T9'), { x: 0, y: -80 });
  assert.deepEqual(net.paths()[0][0], { x: 0, y: -80 });

  // The clamp stops the left edge one cell short of the pin at x=0; the odd
  // span that leaves grows back out to an even one on the moved side.
  circuit.resizeBlock('B1', { x: 0, y: -80, w: 80, h: 160 });
  assert.deepEqual(block.bboxWorld(), { x: -80, y: -80, w: 160, h: 160 });
  assert.deepEqual(block.terminalWorld('T9'), { x: 0, y: -80 });
  assert.deepEqual(net.paths()[0][0], { x: 0, y: -80 });
});

test('resizing a block moves only the legs at pins on a moved edge', () => {
  const circuit = new Circuit();
  const block = circuit.addComponent('block', { refdes: 'B1', x: 0, y: 0 });
  circuit.addComponent('resistor', { refdes: 'R1', x: 480, y: 320, rotation: 90 });
  circuit.addComponent('resistor', { refdes: 'R2', x: -480, y: -320, rotation: 90 });
  const right = circuit.connect('B1.T4', 'R1.a');
  const left = circuit.connect('B1.T12', 'R2.b');
  // An authored detour on the right, which a fresh layout would straighten.
  right.branches = [[{ x: 80, y: 40 }, { x: 240, y: 40 }, { x: 240, y: -160 }, { x: 480, y: -160 }, { x: 480, y: 240 }]];
  right.route = right.branches[0].map((p) => ({ ...p }));
  const leftBefore = JSON.stringify(left.paths());

  circuit.resizeBlock('B1', { x: -80, y: -80, w: 240, h: 160 });
  assert.deepEqual(block.terminalWorld('T4'), { x: 160, y: 40 });
  assert.deepEqual(right.paths(), [[{ x: 160, y: 40 }, { x: 240, y: 40 }, { x: 240, y: -160 }, { x: 480, y: -160 }, { x: 480, y: 240 }]]);
  assert.equal(JSON.stringify(left.paths()), leftBefore);
  assert.deepEqual(evaluate(circuit).wireThroughBBoxes, []);
});

test('arrow annotations preserve authored intermediate vertices and render the head on the final leg', () => {
  const circuit = new Circuit();
  const arrow = circuit.addAnnotation('arrow', {
    points: [{ x: 0, y: 0 }, { x: 0, y: 160 }, { x: 240, y: 160 }],
    text: 'loop',
  });
  assert.deepEqual(arrow.points, [{ x: 0, y: 0 }, { x: 0, y: 160 }, { x: 240, y: 160 }]);
  const restored = Circuit.fromJSON(circuit.toJSON());
  assert.deepEqual(restored.labels.get(arrow.id).points, arrow.points);
  const svg = svgString(restored);
  assert.match(svg, /M 0 0 L 0 160 L 208 160/);
  const child = [...restored.labels.values()].find((label) => label.parent === arrow.id);
  assert.deepEqual(child.anchor, { x: 0, y: -40 });
});

test('arrow vertices move and edit as a path, including intermediate corners', () => {
  const circuit = new Circuit();
  const arrow = circuit.addAnnotation('arrow', {
    points: [{ x: 0, y: 0 }, { x: 0, y: 160 }, { x: 240, y: 160 }],
  });
  arrow.moveTo(80, 80);
  assert.deepEqual(arrow.points, [{ x: 80, y: 80 }, { x: 80, y: 240 }, { x: 320, y: 240 }]);
  assert.equal(moveAnnotationEndpoint(arrow, 'vertex:1', { x: 160, y: 240 }), true);
  assert.deepEqual(arrow.points[1], { x: 160, y: 240 });
  assert.deepEqual(arrow.anchor, arrow.points[0]);
  assert.deepEqual(arrow.end, arrow.points.at(-1));
});

test('blocks and box annotations share the eight resize handles; arrow vertices show drag points', () => {
  const circuit = new Circuit();
  circuit.addComponent('block', { refdes: 'B1', x: 0, y: 0 });
  const box = circuit.addAnnotation('box', { x: 200, y: 0, end: { x: 360, y: 120 } });
  const arrow = circuit.addAnnotation('arrow', { points: [{ x: 0, y: 200 }, { x: 0, y: 280 }, { x: 160, y: 280 }] });
  const overlay = editorOverlay(circuit, { resizeBlocks: ['B1'], resizeBoxes: [box.id], selLabels: [box.id, arrow.id] });
  assert.match(overlay, /data-resize-kind="component" data-resize-id="B1"/);
  assert.match(overlay, new RegExp(`data-resize-kind="annotation" data-resize-id="${box.id}"`));
  assert.equal((overlay.match(/data-resize-handle=/g) || []).length, 16);
  assert.match(overlay, /data-resize-handle="e"[^>]*><rect x="346" y="46" width="28" height="28"/);
  // Handles keep their screen size: at 2 world units per pixel they double,
  // on a box big enough on screen to hold them.
  const big = circuit.addAnnotation('box', { x: 0, y: 400, end: { x: 480, y: 720 } });
  const zoomedOut = editorOverlay(circuit, { resizeBoxes: [big.id], handleScale: 2 });
  assert.match(zoomedOut, /data-resize-handle="e"[^>]*><rect x="452" y="532" width="56" height="56"/);
  // A box small on screen keeps only its corners, shrunk to a quarter of its
  // shorter side, so its body stays clickable.
  const small = editorOverlay(circuit, { resizeBoxes: [box.id], handleScale: 2 });
  assert.equal((small.match(/data-resize-handle=/g) || []).length, 4);
  assert.match(small, /data-resize-handle="nw"[^>]*><rect x="185" y="-15" width="30" height="30"/);
  assert.equal((overlay.match(/class="annotation-vertex-handle"/g) || []).length, 3);

  const hovered = editorOverlay(circuit, { hoverAnnotation: arrow.id });
  assert.equal((hovered.match(/class="annotation-vertex-handle"[^>]*fill="var\(--paper/g) || []).length, 3);
});

test('resizing a box keeps its child labels in place relative to the box', () => {
  const circuit = new Circuit();
  const box = circuit.addAnnotation('box', { x: 0, y: 0, end: { x: 400, y: 200 }, text: 'Bias' });
  const title = [...circuit.labels.values()].find((label) => label.parent === box.id);
  const title0 = { ...title.anchor };
  const centered = circuit.addLabel({ text: 'mid', parent: box.id, x: 200, y: 80 });
  const corner = circuit.addLabel({ text: 'c', parent: box.id, x: 360, y: 160 });

  assert.equal(box.resizeBox({ x: -80, y: 0, w: 640, h: 360 }), true);
  assert.deepEqual([box.anchor, box.end], [{ x: -80, y: 0 }, { x: 560, y: 360 }]);
  // The title above the top edge keeps its offset from the top center.
  assert.deepEqual(title.anchor, { x: title0.x + 40, y: title0.y });
  // Near-center text stays near the center; corner text keeps its corner gap.
  assert.deepEqual(centered.anchor, { x: 240, y: 160 });
  assert.deepEqual(corner.anchor, { x: 520, y: 320 });

  // Shrinking never pushes an inside label out of the box.
  box.resizeBox({ x: 0, y: 0, w: 40, h: 40 });
  assert.ok(corner.anchor.x <= 40 && corner.anchor.y <= 40);
  assert.equal(box.resizeBox({ x: 0, y: 0, w: 0, h: 40 }), false);
});

test('block sizes are even cell counts, keeping the center and every pin on the grid', () => {
  const circuit = new Circuit();
  const block = circuit.addComponent('block', { refdes: 'B1', x: 0, y: 0, width: 120, height: 200 });
  assert.deepEqual(block.blockSize, { w: 160, h: 240 });
  circuit.resizeBlock('B1', { x: -80, y: -80, w: 160, h: 120 });
  assert.deepEqual(block.bboxWorld(), { x: -80, y: -120, w: 160, h: 160 });
  circuit.resizeBlock('B1', { x: -120, y: -80, w: 200, h: 160 });
  assert.deepEqual(block.bboxWorld(), { x: -160, y: -80, w: 240, h: 160 });
  const onGrid = (v) => v % GRID === 0;
  assert.ok(onGrid(block.transform.x) && onGrid(block.transform.y));
  assert.ok(block.worldTerminals().every(({ x, y }) => onGrid(x) && onGrid(y)));

  // A saved odd size loads as authored rather than moving its edges.
  const legacy = circuit.toJSON();
  legacy.components.find((c) => c.refdes === 'B1').blockSize = { w: 240, h: 120 };
  assert.deepEqual(Circuit.fromJSON(legacy).components.get('B1').blockSize, { w: 240, h: 120 });
});

test('a pasted picture is a box that keeps its proportions, saved and drawn whole', async () => {
  const { normalizeImage } = await import('../src/core/model.js');
  const { svgString } = await import('../src/core/render.js');
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  assert.equal(normalizeImage({ src: 'data:image/svg+xml;base64,PHN2Zz4=', aspect: 1 }), null, 'no SVG: it could carry script');
  assert.equal(normalizeImage({ src: png, aspect: 0 }), null);
  const circuit = new Circuit();
  const box = circuit.addAnnotation('box', { x: 0, y: 0, end: { x: 400, y: 200 }, image: { src: png, aspect: 2 } });
  // Dragging the right edge out: the height follows.
  box.resizeBox({ x: 0, y: 0, w: 800, h: 200 });
  assert.deepEqual([box.anchor, box.end], [{ x: 0, y: 0 }, { x: 800, y: 400 }]);
  // Dragging the top edge up from the bottom: the width follows, left kept.
  box.resizeBox({ x: 0, y: -400, w: 800, h: 800 });
  assert.deepEqual([box.anchor, box.end], [{ x: 0, y: -400 }, { x: 1600, y: 400 }]);
  const loaded = Circuit.fromJSON(JSON.parse(JSON.stringify(circuit.toJSON())));
  const again = [...loaded.labels.values()][0];
  assert.deepEqual(again.image, { src: png, aspect: 2 });
  assert.match(svgString(loaded), /<image class="image-annotation"[^>]*preserveAspectRatio="xMidYMid meet" href="data:image\/png;base64,/);
});

const heads = (circuit) => (svgString(circuit).match(/<polygon/g) || []).length;
const run = (circuit, ...lines) => lines.map((line) => runCommand(circuit, line)).at(-1);

test('add --size and resize set the size of a block, with a pin on each grid slot', () => {
  const circuit = new Circuit();
  run(circuit, 'add block B1 --at 0 0 --size 320 240 --value "Analog\\nfront end"');
  const block = circuit.getComponent('B1');
  assert.deepEqual(block.blockSize, { w: 320, h: 240 });
  assert.equal(block.value, 'Analog\nfront end');
  assert.equal(block.terminalDefs.length, 2 * (7 + 5));
  const { x, y, w, h } = block.bboxWorld();
  for (const pin of block.worldTerminals()) assert.ok([x, x + w].includes(pin.x) || [y, y + h].includes(pin.y), `${pin.name} is on an edge`);
  assert.match(run(circuit, 'resize B1 160 80').text, /B1 is 160 by 80 at/);
  assert.deepEqual([block.transform.x, block.transform.y], [0, 0]);
  run(circuit, 'value B1 "$\\nu$"');
  assert.equal(block.value, '$\\nu$', 'TeX keeps its command');
  run(circuit, 'add resistor R1 --at 800 0');
  assert.throws(() => run(circuit, 'resize B1 100 80'), /multiples of 80/);
  assert.throws(() => run(circuit, 'resize B1 160'), /usage: resize/);
  assert.throws(() => run(circuit, 'resize R1 160 160'), /Only a block/);
  assert.throws(() => run(circuit, 'add resistor R2 --size 160 160'), /--size is for a block/);
  assert.throws(() => run(circuit, 'add block B2 --size 90 160'), /multiples of 80/);
  assert.equal(circuit.components.has('B2'), false);
});

test('a connected pin limits a resize, and the command says so', () => {
  const circuit = new Circuit();
  run(circuit, 'add block B1 --at 0 0 --size 480 160', 'add output V --at 160 400', 'connect B1.bottom+160 V.p');
  assert.match(run(circuit, 'resize B1 160 160').text, /a connected pin limits the size/);
  assert.ok(circuit.getComponent('B1').blockSize.w > 160);
});

test('the pins of a block have place names, which follow its size and its turn', () => {
  const circuit = new Circuit();
  run(circuit, 'add block B1 --at 0 0 --size 240 160', 'add block B2 --at 800 0 --size 80 240 --value A');
  const at = (ref) => { const { comp, term } = circuit.resolveTerm(ref); const { x, y } = circuit.getComponent(comp).terminalWorld(term); return [x, y]; };
  assert.deepEqual(at('B1.left'), [-120, 0]);
  assert.deepEqual(at('B1.top+80'), [80, -80]);
  assert.deepEqual(at('B2.right-80'), [840, -80]);
  assert.throws(() => at('B1.left-80'), /from -40 to 40/);
  assert.throws(() => at('B1.middle'), /no terminal/);
  run(circuit, 'rotate B1');
  assert.deepEqual(at('B1.top'), [0, -120]);
  run(circuit, 'connect B1.right B2.left');
  assert.deepEqual([...circuit.nets.values()][0].terminals.map(({ comp }) => comp), ['B1', 'B2']);
  assert.deepEqual(evaluate(circuit).issues, []);
});

const headed = (circuit, ...refs) => refs.filter((ref) => circuit.netOfTerminal(circuit.resolveTerm(ref)) && hasPinArrowhead(circuit, ref));

test('a wire into a block points in the direction of the wiring', () => {
  const circuit = new Circuit();
  run(circuit, 'add block B1 --at 0 0', 'add block B2 --at 480 0', 'add block B3 --at 480 400', 'add block B4 --at 480 -400', 'add input U --at -400 0', 'connect U.p B1.left', 'connect B1.right B2.left');
  assert.deepEqual(headed(circuit, 'B1.left', 'B1.right', 'B2.left'), ['B1.left', 'B2.left']);
  // Branches: one that ends on the wire, and one that ends on the pin which drives it.
  run(circuit, 'connect B3.left --at 240 0 --via 240,400', 'connect B4.left B1.right');
  assert.deepEqual(headed(circuit, 'B1.right', 'B2.left', 'B3.left', 'B4.left'), ['B2.left', 'B3.left', 'B4.left']);
  assert.equal(heads(circuit), 4);
  // To a pin by its place, as to its name; to an open end or a circuit part, none.
  run(circuit, 'connect B2.right --at 960 400 --via 960,0', 'add block B5 --at 480 1200', 'add resistor R1 --at 0 1200', 'connect R1.b B5.left');
  assert.equal(heads(circuit), 4);
  run(circuit, 'add block B6 --at 1600 1200', 'connect B5.right --at 1520 1200');
  assert.deepEqual(headed(circuit, 'B5.right', 'B6.left'), ['B6.left']);
});

test('arrow adds and removes arrowheads at pins, and they stay with their pins through later edits', () => {
  const circuit = new Circuit();
  run(circuit, 'add block B1 --at 0 0', 'add block B2 --at 480 0', 'add block B3 --at 480 400', 'add signal_sum S1 --at 0 400', 'connect B1.right B2.left', 'arrow B1.right');
  assert.equal(heads(circuit), 2, 'two directions');
  run(circuit, 'arrow B1.right off', 'connect B3.left --at 240 0 --via 240,400', 'move B2 480 -120');
  assert.deepEqual(headed(circuit, 'B1.right', 'B2.left', 'B3.left'), ['B2.left', 'B3.left']);
  assert.equal(heads(circuit), 2);
  assert.equal(heads(Circuit.fromJSON(JSON.parse(JSON.stringify(circuit.toJSON())))), 2);
  run(circuit, 'arrow B1.right,B2.left,B3.left off');
  assert.equal(heads(circuit), 0);
  assert.throws(() => run(circuit, 'arrow B2.left,B2.top'), /not connected/);
  assert.equal(heads(circuit), 0, 'an error changes nothing');
  assert.throws(() => run(circuit, 'arrow B2.left maybe'), /usage: arrow/);
  // A sum draws its own arrowhead: asked for, it stays one.
  run(circuit, 'connect B1.bottom S1.n', 'arrow S1.n');
  assert.equal(heads(circuit), 1);
  assert.throws(() => run(circuit, 'arrow S1.n off'), /always shows/);
});

test('the Design Check finds a caption that is larger than its block', () => {
  const circuit = new Circuit();
  run(circuit, 'add block B1 --at 0 0 --value Microcontroller', 'add block B2 --at 800 0 --size 240 160 --value "Analog\\nfront end"', 'add block B3 --at 1600 0 --value "$\\\\frac{1}{1 + s/\\\\omega_p}$"', 'add block B4 --at 2400 0 --size 160 80 --value "PLL\\nVCO"');
  const report = evaluate(circuit);
  assert.deepEqual(report.issues.map(({ kind, refs }) => [kind, refs[0]]), [['caption-overflow', 'B1'], ['caption-overflow', 'B4']]);
  assert.match(run(circuit, 'eval').text, /the caption of B1 does not fit/);
  run(circuit, 'resize B1 480 160', 'resize B4 160 160');
  assert.equal(evaluate(circuit).ok, true);
});

test('each command that takes a pin takes the place name of a block pin', () => {
  const circuit = new Circuit();
  run(circuit, 'add block B1 --at 0 0', 'add block B2 --at 480 0', 'connect B1.right B2.left', 'net N1 drop B2.left');
  assert.equal(circuit.netOfTerminal(circuit.resolveTerm('B2.left')), null);
  assert.throws(() => run(circuit, 'net N1 drop B2.left'), /net N1 has no terminal B2\.left/);
  assert.match(run(circuit, 'rail B1.bottom ground').text, /\(ground\) on B1\.T11/);
  assert.ok(circuit.netOfTerminal(circuit.resolveTerm('B1.bottom')));
});
