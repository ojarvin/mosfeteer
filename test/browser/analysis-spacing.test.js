/** The analysis window's sections, in every mode, sit one gap apart: no
 *  empty holder doubling a gap, no section with margins of its own, and
 *  the cards inside Options spaced as the column spaces them. */

import { describe, before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { start, browserSkip } from './harness.js';
import { scIntegrator, amplifier, modulator } from './fixtures.js';

// The vertical gaps between each column's visible, stacked children:
// the window's scroll column, each mode's section, and Options opened.
const GAPS = `(() => {
  const visible = (e) => e.getClientRects().length > 0;
  const gaps = [];
  const column = (box, name) => {
    const kids = [...box.children].filter(visible);
    for (let i = 1; i < kids.length; i += 1) {
      const a = kids[i - 1].getBoundingClientRect();
      const b = kids[i].getBoundingClientRect();
      if (b.top < a.bottom - 1) continue; // side by side
      gaps.push({ where: name + ': ' + (kids[i - 1].className || kids[i - 1].tagName) + ' / ' + (kids[i].className || kids[i].tagName), gap: Math.round(b.top - a.bottom) });
    }
  };
  const scroll = document.querySelector('#analysis-dialog .analysis-scroll');
  column(scroll, 'window');
  for (const section of scroll.querySelectorAll('.signal-flow-section')) if (visible(section)) column(section, section.id);
  const options = document.getElementById('analysis-options');
  if (visible(options)) column(options, 'options');
  return gaps;
})()`;

describe('analysis window spacing', { skip: browserSkip() }, () => {
  let h;
  before(async () => { h = await start({ docs: { sc: scIntegrator(), amp: amplifier(), mod: modulator() } }); });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });

  const check = async (label) => {
    const gaps = await h.evaluate(GAPS);
    assert.ok(gaps.length > 2, `${label}: sections measured`);
    // The mode bar sits closer above the intro (8); every other gap is 12.
    const uneven = gaps.filter(({ where, gap }) => gap !== 12 && !(/analysis-mode/.test(where) && gap === 8));
    assert.deepEqual(uneven, [], `${label}: uneven gaps`);
  };

  test('every mode, before and after Derive, its sections one gap apart', async () => {
    for (const [doc, modes] of [['amp', ['circuit', 'signal-flow']], ['mod', ['signal-flow']], ['sc', ['switched-cap']]]) {
      await h.open(doc);
      if (await h.evaluate(`document.getElementById('analysis-dialog').hidden`)) await h.key('S');
      await h.until(`!document.getElementById('analysis-dialog').hidden`);
      for (const mode of modes) {
        await h.evaluate(`document.querySelector('.analysis-mode [data-mode="${mode}"]').click()`);
        await h.until(`document.querySelector('.analysis-mode [data-mode="${mode}"]').getAttribute('aria-pressed') === 'true'`);
        await h.evaluate(`(() => { const o = document.getElementById('analysis-options'); if (o) o.open = true; const n = document.getElementById('sc-noise-on'); if (n && !n.checked && n.offsetParent) n.click(); })()`);
        await check(`${doc} ${mode}`);
        await h.evaluate(`[...document.querySelectorAll('#analysis-dialog .dialog-actions .primary-action')].find((b) => b.offsetParent)?.click()`);
        const result = { circuit: '#analysis-result:not([hidden])', 'signal-flow': '.signal-flow-results:not(:empty)', 'switched-cap': '.sc-calc-result table' }[mode];
        await h.until(`!!document.querySelector(${JSON.stringify(result)})`, 20000);
        await check(`${doc} ${mode} derived`);
        assert.deepEqual(await h.evaluate(`[...document.querySelectorAll('#analysis-dialog .analysis-tab-panel')].filter((p) => p.scrollWidth > p.clientWidth).map((p) => p.id)`), [], `${doc} ${mode}: no bar under the equations`);
        assert.doesNotMatch(await h.evaluate(`document.getElementById('status-message').textContent`), /\\/, `${doc} ${mode}: no TeX in the status bar`);
      }
    }
  });

  test('an equation group\'s fold arrow is on the left edge of its content, not in from it', async () => {
    await h.open('amp');
    if (await h.evaluate(`document.getElementById('analysis-dialog').hidden`)) await h.key('S');
    await h.evaluate(`document.querySelector('.analysis-mode [data-mode="circuit"]').click()`);
    await h.evaluate(`[...document.querySelectorAll('#analysis-dialog .dialog-actions .primary-action')].find((b) => b.offsetParent)?.click()`);
    await h.until(`!!document.querySelector('#analysis-result:not([hidden]) .analysis-equation-group[open] > summary + *')`, 20000);
    if (process.env.SHOT) await h.screenshot(process.env.SHOT);
    const edges = await h.evaluate(`(() => {
      const group = document.querySelector('.analysis-equation-group[open]');
      const summary = group.querySelector(':scope > summary');
      const arrow = summary.getBoundingClientRect().left + parseFloat(getComputedStyle(summary).paddingLeft);
      const content = Math.min(...[...group.children].filter((e) => e !== summary && e.getClientRects().length).map((e) => e.getBoundingClientRect().left));
      return { arrow, content };
    })()`);
    assert.ok(Math.abs(edges.arrow - edges.content) <= 1, JSON.stringify(edges));
  });

  test('a spectrum that cannot be shown gives its reason in place of the plot', async () => {
    await h.open('mod');
    if (await h.evaluate(`document.getElementById('analysis-dialog').hidden`)) await h.key('S');
    await h.evaluate(`document.querySelector('.analysis-mode [data-mode="signal-flow"]').click()`);
    await h.evaluate(`document.querySelector('.signal-flow-derive').click()`);
    await h.until(`!!document.querySelector('.signal-flow-results:not(:empty)')`, 20000);
    await h.evaluate(`document.querySelector('.plots-window')?.offsetParent || [...document.querySelectorAll('#analysis-dialog button')].find((b) => b.offsetParent && b.textContent.trim() === 'Plots').click()`);
    await h.until(`!!document.querySelector('.plots-window .signal-flow-view')?.offsetParent`);
    const view = (name) => h.evaluate(`[...document.querySelectorAll('.plots-window .signal-flow-view button')].find((b) => b.textContent === '${name}').click()`);
    await view('Spectrum');
    await h.until(`/ran away/.test(document.querySelector('.time-status').textContent)`, 20000);
    assert.equal(await h.evaluate(`!!document.querySelector('.time-plot').offsetParent`), false);
    await view('Time');
    await h.until(`!!document.querySelector('.time-plot').offsetParent`, 20000);
  });
});
