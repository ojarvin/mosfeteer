/** A sum placed on a wire in a browser: its ghost lies along the wire, w
 *  toward what drives the signal, and the drop splices w and e in series,
 *  n and s left free. */

import { describe, before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../../src/core/model.js';
import { runCommand } from '../../src/core/commands.js';
import { start, browserSkip } from './harness.js';

function design() {
  const circuit = new Circuit();
  // The signal runs right to left: U drives, V reads. The wire leaves each
  // port outward and crosses back along y = -80.
  for (const line of ['add input U --at 800 0', 'add output V --at 0 0', 'connect U.p V.p']) runCommand(circuit, line);
  return circuit.toJSON();
}

describe('signal splice', { skip: browserSkip() }, () => {
  let h;
  before(async () => { h = await start({ docs: { flow: design() } }); });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });

  const at = (x, y) => h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.worldToClient(${x}, ${y}))`);
  const ed = (expression) => h.evaluate(`${h.module('editor-state.js')}.then((m) => { const c = m.editor.circuit; return ${expression}; })`);

  test('a sum dropped on a wire turns its w toward the driver and goes in series by w and e', async () => {
    await h.open('flow');
    await h.settle();
    await h.key('i');
    for (const ch of 'signal_sum') await h.key(ch);
    await h.key('Enter');
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.pendingPlace?.type === 'signal_sum')`);
    const p = await at(400, -80);
    await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.cursor.x === 400 && m.editor.cursor.y === -80)`);
    await h.tap(p.x, p.y);
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.components.has('SUM1'))`);
    await h.key('Escape');
    assert.equal(await ed(`c.components.get('SUM1').transform.rotation`), 180);
    const on = (term) => ed(`c.netOfTerminal({ comp: 'SUM1', term: '${term}' })?.terminals.map((t) => t.comp).sort() || null`);
    assert.deepEqual(await on('w'), ['SUM1', 'U']);
    assert.deepEqual(await on('e'), ['SUM1', 'V']);
    assert.equal(await on('n'), null);
    assert.equal(await on('s'), null);
  });
});
