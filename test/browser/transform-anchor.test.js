/** Move and copy with a selection: the click is the anchor the selection
 *  moves or copies from, wherever it lands -- on paper or on another
 *  object -- and never picks that object. With nothing selected, a click on
 *  an object picks it, as before. */

import { describe, before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../../src/core/model.js';
import { runCommand } from '../../src/core/commands.js';
import { start, browserSkip } from './harness.js';

function design() {
  const circuit = new Circuit();
  for (const line of ['add resistor R1 --at 0 0', 'add resistor R2 --at 400 0', 'annotation add L1 note 0 400', 'add resistor R9 --at 1200 1200']) runCommand(circuit, line);
  return circuit.toJSON();
}

describe('transform anchors', { skip: browserSkip() }, () => {
  let h;
  before(async () => { h = await start({ docs: { anchors: design() } }); });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });

  const at = (x, y) => h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.worldToClient(${x}, ${y}))`);
  const click = async (x, y) => {
    const p = await at(x, y);
    await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
    await h.tap(p.x, p.y);
  };
  const state = () => h.evaluate(`${h.module('editor-state.js')}.then((m) => {
    const c = m.editor.circuit;
    return {
      parts: Object.fromEntries([...c.components.values()].map((p) => [p.refdes, [p.transform.x, p.transform.y]])),
      label: [c.labels.get('L1').anchor.x, c.labels.get('L1').anchor.y],
      selected: [...m.editor.multi], labels: [...m.editor.selLabels],
    };
  })`);
  // Labels first: setLabelSelection([]) clears the parts too.
  const select = (refs, labels) => h.evaluate(`${h.module('main.js')}.then((m) => { m.setLabelSelection(${JSON.stringify(labels)}); if (${JSON.stringify(refs)}.length) m.setSelection(${JSON.stringify(refs)}); m.render(); return [[...m.editor?.multi || []]]; })`);

  test('move: with a label selected, a click on another part anchors the label\'s move; the part stays unpicked and unmoved', async () => {
    await h.open('anchors');
    await select([], ['L1']);
    await h.key('m');
    await click(400, 0);
    let now = await state();
    assert.deepEqual([now.selected, now.labels], [[], ['L1']], 'the selection stays the label');
    await click(400, 200);
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.labels.get('L1').anchor.y === 600)`);
    now = await state();
    assert.deepEqual(now.label, [0, 600]);
    assert.deepEqual(now.parts.R2, [400, 0]);
    await h.key('Escape');
  });

  test('copy: with a part selected, a click on another part is the copy\'s anchor: the selected part is copied', async () => {
    await select(['R1'], []);
    assert.deepEqual((await state()).selected, ['R1']);
    await h.key('c');
    await click(400, 0);
    await click(400, 400);
    // Placed, the tool holds the next copy on the cursor until Escape.
    await h.key('Escape');
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.components.size === 4)`);
    const now = await state();
    const copies = Object.entries(now.parts).filter(([ref]) => !['R1', 'R2', 'R9'].includes(ref));
    assert.deepEqual(copies.map(([, at]) => at), [[0, 400]], 'one copy of R1, offset as the anchor moved; R2 not copied');
    assert.deepEqual(now.parts.R2, [400, 0]);
    await h.key('Escape');
  });

  test('move: with nothing selected, a click on a part picks it and starts its move', async () => {
    await select([], []);
    await h.key('m');
    await click(400, 0);
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.multi.has('R2'))`);
    await h.key('Escape');
  });
});
