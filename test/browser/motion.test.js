/** Motion that decorates without making anyone wait, with animations on:
 *  a key or a press during a view's move lands it at once, and the
 *  current a design opens with gives way to the first press. */

import { describe, before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { start, browserSkip } from './harness.js';
import { amplifier } from './fixtures.js';

describe('motion that never waits', { skip: browserSkip() }, () => {
  let h;
  before(async () => {
    h = await start({ docs: { amp: amplifier(), other: amplifier() }, width: 1400, height: 900 });
    // The harness reduces motion; these run with it on.
    await h.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });

  const view = () => h.evaluate(`${h.module('editor-state.js')}.then((m) => ({ ...m.editor.view }))`);
  const fitted = () => h.evaluate(`${h.module('canvas-view.js')}.then((m) => ({ ...m.fitTarget() }))`);
  const near = (a, b) => ['x', 'y', 'w', 'h'].every((k) => Math.abs(a[k] - b[k]) < 1e-6);

  test('a key pressed while f fits lands the view at the fit at once', async () => {
    await h.open('amp');
    // Far out, then f, then a key on the very next task.
    await h.evaluate(`Promise.all([${h.module('canvas-view.js')}, ${h.module('editor-state.js')}, ${h.module('main.js')}]).then(([v, s, m]) => { Object.assign(s.editor.view, { x: -6000, y: -6000, w: 12000, h: 8000 }); m.render(); })`);
    await h.key('f');
    await h.key('Shift');
    assert.ok(near(await view(), await fitted()), 'landed at the fit');
  });

  test('a press during a view move lands it before it acts', async () => {
    await h.evaluate(`Promise.all([${h.module('editor-state.js')}, ${h.module('main.js')}]).then(([s, m]) => { Object.assign(s.editor.view, { x: -6000, y: -6000, w: 12000, h: 8000 }); m.render(); })`);
    await h.key('f');
    const at = await h.evaluate(`(() => { const r = document.getElementById('canvas').getBoundingClientRect(); return { x: r.left + 40, y: r.bottom - 40 }; })()`);
    await h.mouse('mousePressed', at.x, at.y);
    await h.mouse('mouseReleased', at.x, at.y);
    assert.ok(near(await view(), await fitted()), 'landed at the fit');
  });

  test('the current a design opens with gives way to the first press', async () => {
    await h.open('other');
    await h.until(`!!document.querySelector('#canvas .power-on')`, 3000);
    const at = await h.evaluate(`(() => { const r = document.getElementById('canvas').getBoundingClientRect(); return { x: r.left + 40, y: r.bottom - 40 }; })()`);
    await h.mouse('mousePressed', at.x, at.y);
    await h.mouse('mouseReleased', at.x, at.y);
    // Faded out, not run to its end: gone well before its end.
    await h.until(`!document.querySelector('#canvas .power-on')`, 600);
  });
  test('a pan drops the glass blur from press to release, however still it is held, and the blur fades back in with the dimmed chrome', async () => {
    await h.open('amp');
    const glass = () => h.evaluate(`({ moving: document.documentElement.hasAttribute('data-view-moving'), filter: getComputedStyle(document.querySelector('.mode-toolbar')).backdropFilter, blur: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--glass-blur')) })`);
    assert.equal((await glass()).moving, false);
    const at = await h.evaluate(`(() => { const r = document.getElementById('canvas').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await h.mouse('mouseMoved', at.x, at.y, { button: 'none', buttons: 0 });
    await h.mouse('mousePressed', at.x, at.y, { button: 'middle', buttons: 4 });
    await h.mouse('mouseMoved', at.x + 60, at.y + 20, { button: 'middle', buttons: 4 });
    const panning = await glass();
    assert.equal(panning.moving, true);
    assert.equal(panning.filter, 'none');
    // The chrome steps back while it pans, as it does while a part moves.
    assert.equal(await h.evaluate(`document.documentElement.hasAttribute('data-chrome-quiet')`), true, 'dimmed while panning');
    // Held still, it is still a pan: the blur stays off until the release.
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.equal((await glass()).moving, true, 'held: still moving');
    // Sampled from before the release: a busy machine can take as long as
    // the fade to answer the questions in between.
    await h.evaluate(`(() => { const values = window.__blurs = []; const step = () => { values.push(parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--glass-blur'))); if (window.__blurs) requestAnimationFrame(step); }; step(); })()`);
    await h.mouse('mouseReleased', at.x + 60, at.y + 20, { button: 'middle', buttons: 0 });
    // At rest the mark goes; the blur then rises through values between,
    // a fade rather than a switch, to its full 8 px.
    // At the release, with the dimmed chrome: no rest to wait out.
    assert.equal((await glass()).moving, false, 'released: at once');
    assert.equal(await h.evaluate(`document.documentElement.hasAttribute('data-chrome-quiet')`), false, 'back after the release');
    await h.until('window.__blurs.at(-1) === 8', 3000);
    const seen = await h.evaluate('(() => { const values = window.__blurs; window.__blurs = null; return values; })()');
    assert.ok(seen.some((v) => v > 0.5 && v < 7.5), `in between: ${seen.map((v) => v.toFixed(1)).join(' ')}`);
    assert.equal(seen.at(-1), 8);
    for (let i = 1; i < seen.length; i++) assert.ok(seen[i] >= seen[i - 1] - 1e-6, 'it only rises');
  });
  test('a wheel zoom leaves the glass blur as it is: nothing to pop back', async () => {
    await h.open('amp');
    const at = await h.evaluate(`(() => { const r = document.getElementById('canvas').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    for (let i = 0; i < 4; i++) await h.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: at.x, y: at.y, deltaX: 0, deltaY: -120 });
    assert.equal(await h.evaluate(`document.documentElement.hasAttribute('data-view-moving')`), false);
    assert.notEqual(await h.evaluate(`getComputedStyle(document.querySelector('.mode-toolbar')).backdropFilter`), 'none');
  });

  test('on the way to the Atlas the open design is on the desk in each frame before it flies', async () => {
    await h.open('amp');
    // Each frame that shows the desk with the design still at the glass:
    // how many dark points a small copy of the desk has.
    await h.evaluate(`${h.module('atlas.js')}.then((m) => {
      const atlas = document.getElementById('atlas');
      const small = Object.assign(document.createElement('canvas'), { width: 140, height: 90 });
      const paint = small.getContext('2d', { willReadFrequently: true });
      const frames = window.__inkFrames = [];
      const step = () => {
        const flight = m.atlasSnapshot()?.flight;
        if (flight && flight.depth < 1) { window.__flew = true; return; }
        if (flight && Number(getComputedStyle(atlas).opacity) > 0) {
          paint.clearRect(0, 0, 140, 90);
          paint.drawImage(atlas.querySelector('canvas'), 0, 0, 140, 90);
          const { data } = paint.getImageData(0, 0, 140, 90);
          let ink = 0;
          for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 100 && data[i] < 150) ink += 1;
          frames.push(ink);
        }
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
      document.getElementById('app-mark').click();
    })`);
    await h.until('window.__flew === true', 15000);
    const frames = await h.evaluate('window.__inkFrames');
    assert.ok(frames.length > 0 && frames.every((ink) => ink > 0), `ink in each frame: ${frames.join(' ')}`);
    await h.until(`${h.module('atlas.js')}.then((m) => !m.atlasSnapshot()?.busy)`, 10000);
    await h.click('#atlas-close');
    await h.until(`document.getElementById('atlas').hidden`, 10000);
  });

  test('the busy dots move during the work, stop after it, and stay still with reduced motion', async () => {
    const counts = () => h.evaluate(`${h.module('busy-indicator.js')}.then((m) => {
      const busy = m.busyIndicator();
      document.body.append(busy.el);
      const count = () => busy.el.getAnimations({ subtree: true }).length;
      busy.set('a', true);
      busy.set('b', true);
      const during = count();
      busy.set('a', false);
      const still = count();
      busy.set('b', false);
      const after = [count(), busy.el.hidden];
      busy.el.remove();
      return { during, still, after };
    })`);
    assert.deepEqual(await counts(), { during: 14, still: 14, after: [0, true] });
    await h.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    assert.deepEqual(await counts(), { during: 0, still: 0, after: [0, true] });
    await h.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  });
});
