import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Circuit, LABEL_LINE_ADVANCE } from '../src/core/model.js';
import { svgString } from '../src/core/render.js';

test('labels preserve multiline text and render each line', () => {
  const circuit = new Circuit();
  const label = circuit.addLabel({ id: 'L1', text: 'first\nsecond', x: 0, y: 0 });

  assert.equal(label.text, 'first\nsecond');
  assert.ok(label.rowHeight() >= 2);
  const svg = svgString(circuit);
  assert.ok(svg.includes(`<tspan x="0" dy="0">first</tspan><tspan x="0" dy="${LABEL_LINE_ADVANCE}">second</tspan>`));
  // Lines are a quarter of the font size further apart than the font size.
  assert.equal(LABEL_LINE_ADVANCE, 58);
});
