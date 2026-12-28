/** Tips in a browser: a tip shows the first time its situation comes up, and
 *  the use of what it names answers it. */

import { describe, before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { start, browserSkip } from './harness.js';
import { amplifier } from './fixtures.js';

describe('tips', { skip: browserSkip() }, () => {
  let h;
  before(async () => { h = await start({ docs: { amp: amplifier() }, width: 1400, height: 900 }); });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });

  test('a mirrored pair offers the symmetry axis; the use of the axis answers the tip', async () => {
    await h.open('amp');
    const tips = h.module('onboarding.js');
    await h.evaluate(`${tips}.then((m) => m.noteTip('mirrored-pair'))`);
    await h.until(`!document.getElementById('tip-card').hidden`);
    assert.match(await h.evaluate(`document.getElementById('tip-card').textContent`), /Press k to set a symmetry axis/);
    await h.key('k');
    await h.until(`document.getElementById('tip-card').hidden`);
    assert.ok(await h.evaluate(`${tips}.then((m) => m.tipStates().find((t) => t.id === 'symmetry-axis').retired)`));
  });

  test('a finger gets its own tips, and a press goes through the card to the drawing', async () => {
    const g = await start({ docs: { amp: amplifier() }, width: 1180, height: 820 });
    try {
      await g.open('amp');
      const touch = (type, ...touchPoints) => g.send('Input.dispatchTouchEvent', { type, touchPoints });
      await touch('touchStart', { x: 600, y: 500 });
      await touch('touchEnd');
      await g.until(`document.documentElement.hasAttribute('data-touch')`);
      await g.evaluate(`${g.module('onboarding.js')}.then((m) => { m.noteTip('touch-undo'); m.noteTip('touch-undo'); })`);
      const card = await g.evaluate(`(() => { const el = document.getElementById('tip-card'); const r = el.getBoundingClientRect(); const at = (x, y) => document.elementFromPoint(x, y); const b = document.getElementById('tip-card-close').getBoundingClientRect(); return { shown: !el.hidden, text: el.textContent, through: !el.contains(at(r.x + r.width / 2, r.y + 12)), button: at(b.x + b.width / 2, b.y + b.height / 2)?.id }; })()`);
      assert.equal(card.shown, true);
      assert.match(card.text, /Tap the drawing with two fingers to undo/);
      assert.deepEqual([card.through, card.button], [true, 'tip-card-close']);
      assert.deepEqual(g.exceptions(), []);
    } finally {
      await g.stop();
    }
  });
});
