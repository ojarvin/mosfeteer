/** The editor as an app on a tablet: the desk of the Atlas by touch, a finger
 *  whose release the browser loses, the keyboard on the screen, and the edges
 *  of the screen. */

import { describe, before, after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { start, browserSkip } from './harness.js';
import { amplifier } from './fixtures.js';

describe('touch, as an app', { skip: browserSkip() }, () => {
  let h;
  before(async () => {
    h = await start({ docs: { amp: amplifier(), other: amplifier() }, width: 1180, height: 820 });
    await h.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });

  const ed = (expression) => h.evaluate(`${h.module('editor-state.js')}.then((m) => { const e = m.editor; const c = e.circuit; return ${expression}; })`);
  const at = (x, y) => h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.worldToClient(${x}, ${y}))`);
  const touch = (type, ...points) => h.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(({ x, y }, id) => ({ x, y, id })) });
  const tap = async (p) => { await touch('touchStart', p); await touch('touchEnd'); await h.settle(); };
  const slowTap = async (p) => { await tap(p); await h.passTime(1000); };
  const doubleTap = async (p) => { await tap(p); await tap(p); };
  /** Select the object at `p`, then open its menu with More on the touch bar. */
  const menuOf = async (p) => { await slowTap(p); await slowTap(await middle('#touch-menu')); };
  const middle = (selector) => h.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const menuItem = async (text) => {
    const point = await itemPoint(text);
    assert.ok(point, `the menu has ${text}: ${await h.evaluate(`[...document.querySelectorAll('#component-context-menu button')].map((b) => b.textContent).filter(Boolean).join(', ')`)}`);
    return point;
  };
  const itemPoint = (text) => h.evaluate(`(() => { const b = [...document.querySelectorAll('#component-context-menu button')].find((el) => el.textContent.startsWith(${JSON.stringify(text)})); if (!b) return null; b.scrollIntoView({ block: 'nearest' }); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const quiet = () => h.evaluate(`document.documentElement.hasAttribute('data-chrome-quiet') || document.documentElement.hasAttribute('data-view-moving')`);
  const desk = () => h.evaluate(`${h.module('atlas.js')}.then((m) => m.atlasSnapshot())`);
  const openDesk = async () => {
    await h.evaluate(`document.getElementById('btn-atlas').click()`);
    await h.until(`${h.module('atlas.js')}.then((m) => { const s = m.atlasSnapshot(); return !!s && !s.busy && s.tiles.length === 2; })`, 10000);
  };
  const tile = async (name) => {
    const { screen } = (await desk()).tiles.find((t) => t.name === name);
    const left = await h.evaluate(`document.getElementById('atlas').getBoundingClientRect().x`);
    return { x: left + screen.x + screen.w / 2, y: screen.y + screen.h / 2 };
  };
  /** A point of the drawing with nothing under it. */
  let paper;

  beforeEach(async () => {
    await h.passTime(1000);
    await h.open('amp');
    for (let i = 0; i < 3; i += 1) await h.key('Escape');
    for (const prepare of [true, false]) {
      await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.fitView())`);
      await h.settle();
      paper = await at(240, 120);
      if (prepare) await slowTap(paper);
    }
  });

  test('on the desk of the Atlas, a tap picks, a hold opens the ring, two fingers zoom, and a double tap opens', async () => {
    await openDesk();
    await slowTap(await tile('other'));
    assert.deepEqual((await desk()).tiles.filter((t) => t.selected).map((t) => t.name), ['other']);

    await touch('touchStart', await tile('other'));
    await h.runTimers(500);
    await h.settle();
    await touch('touchEnd');
    assert.ok((await h.evaluate(`[...document.querySelectorAll('.radial-label')].map((el) => el.textContent)`)).includes('Rename'), 'it stays for a tap');
    await h.key('Escape');
    assert.equal(await h.evaluate(`!!document.querySelector('.radial-menu')`), false);
    await h.passTime(1000);

    const before = (await desk()).view;
    const p = { x: 600, y: 400 };
    await touch('touchStart', p);
    await touch('touchStart', p, { x: 660, y: 400 });
    for (let k = 1; k <= 5; k += 1) await touch('touchMove', p, { x: 660 - 6 * k, y: 400 });
    await touch('touchEnd');
    await h.settle();
    assert.ok((await desk()).view.w > before.w * 1.2, 'the fingers go together: smaller');
    // The button at the corner shows all designs again, and picks nothing.
    await h.passTime(1000);
    const picked = (await desk()).tiles.filter((t) => t.selected).length;
    await slowTap(await h.evaluate(`(() => { const r = document.getElementById('atlas-fit').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`));
    await h.settle();
    const fitted = (await desk()).view.w;
    assert.ok(fitted < before.w * 1.2, 'all designs fill the window again');
    await h.key('f');
    await h.passTime(500);
    await h.settle();
    assert.ok(Math.abs((await desk()).view.w - fitted) < 1, 'the button does what f does');
    assert.equal((await desk()).tiles.filter((t) => t.selected).length, picked);
    assert.equal(await quiet(), false);
    await h.passTime(1000);

    await doubleTap(await tile('other'));
    await h.until(`document.getElementById('atlas').hidden && document.getElementById('circuit-name').value === 'other'`, 10000);
    // The editor takes the touches: nothing of the desk stays.
    await h.until(`!document.body.className.includes('chrome')`, 5000);
    await slowTap(await at(0, -320));
    assert.deepEqual(await ed('[...e.multi]'), ['RD']);
  });

  test('a finger whose release the browser loses leaves the editor usable', async () => {
    await h.evaluate(`window.__lose = (types) => { window.__lost?.(); const stop = (ev) => { ev.stopImmediatePropagation(); }; for (const t of types) window.addEventListener(t, stop, true); window.__lost = () => { for (const t of types) window.removeEventListener(t, stop, true); }; }`);
    const rd = await at(0, -320);
    // The pointer event is lost, and the touch event comes: the tap counts.
    await h.evaluate(`window.__lose(['pointerup'])`);
    await slowTap(rd);
    assert.deepEqual(await ed('[...e.multi]'), ['RD']);
    // Both are lost: the next press finds that the finger is gone.
    await slowTap(paper);
    await h.evaluate(`window.__lose(['pointerup', 'pointercancel', 'touchend', 'touchcancel'])`);
    await tap(paper);
    await h.evaluate(`window.__lost()`);
    await h.passTime(1000);
    for (let i = 0; i < 2; i += 1) {
      await slowTap(rd);
      assert.deepEqual(await ed('[...e.multi]'), ['RD']);
      assert.equal(await quiet(), false);
      assert.equal(await ed('e.drag'), null);
      await slowTap(paper);
    }
  });

  test('two fingers zoom, and one finger does not, in each order of a tablet\'s events', async () => {
    const result = await h.evaluate(`${h.module('touch-surface.js')}.then(({ touchSurface }) => {
      // The timers run by hand: no task is between the events of one landing.
      const tasks = [];
      const real = window.setTimeout;
      window.setTimeout = (run, ms) => { if (!ms) tasks.push(run); return 0; };
      const rest = () => { while (tasks.length) tasks.shift()(); };
      const results = {};
      for (const order of ['pointer first', 'touch first', 'pointers together', 'touches together']) {
        const el = document.createElement('div');
        document.body.append(el);
        let told = [];
        const say = (name) => () => { told.push(name); };
        const input = touchSurface(el, { idle: () => true, down: () => false, dragKind: () => 'press', ghost: () => false, hold: () => null, tap: say('tap'), doubleTap: say('tap'), press: say('press'), move() {}, release: say('release'), cancel: say('cancel'), pinchStart: say('pinch'), pinch() {}, pinchEnd: say('apart'), panStart: say('pan'), pan() {}, panEnd() {} });
        const glass = [];
        const pointer = (type, f) => el.dispatchEvent(new PointerEvent(type, { pointerId: f.id, pointerType: 'touch', button: type === 'pointermove' ? -1 : 0, clientX: f.x, clientY: f.y, bubbles: true, cancelable: true }));
        const touches = (type, changed) => { const all = glass.map((f) => new Touch({ identifier: f.id, target: el, clientX: f.x, clientY: f.y })); el.dispatchEvent(new TouchEvent(type, { touches: all, targetTouches: all, changedTouches: changed.map((f) => new Touch({ identifier: f.id, target: el, clientX: f.x, clientY: f.y })), bubbles: true, cancelable: true })); };
        const land = (...fingers) => {
          const start = (f) => { glass.push(f); touches('touchstart', [f]); };
          if (order === 'pointer first') for (const f of fingers) { pointer('pointerdown', f); start(f); }
          else if (order === 'touch first') for (const f of fingers) { start(f); pointer('pointerdown', f); }
          else if (order === 'pointers together') { for (const f of fingers) pointer('pointerdown', f); fingers.forEach(start); }
          else { fingers.forEach(start); for (const f of fingers) pointer('pointerdown', f); }
        };
        const lift = (f, { lost = false } = {}) => { glass.splice(glass.indexOf(f), 1); if (!lost) { pointer('pointerup', f); touches('touchend', [f]); } rest(); };
        let id = 1;
        const finger = (x) => ({ id: id++, x, y: 200 });
        const steps = [];
        const two = () => { told = []; const a = finger(200); const b = finger(300); land(a, b); steps.push(told.at(-1)); lift(a); lift(b); };
        const one = (options) => { told = []; const f = finger(500); land(f); f.x += 40; pointer('pointermove', f); steps.push(told.at(-1) + ' ' + input.count()); lift(f, options); };
        two(); one(); two(); one({ lost: true }); one(); two(); one();
        results[order] = steps;
        el.remove();
      }
      window.setTimeout = real;
      return results;
    })`);
    const steps = ['pinch', 'press 1', 'pinch', 'press 1', 'press 1', 'pinch', 'press 1'];
    assert.deepEqual(result, { 'pointer first': steps, 'touch first': steps, 'pointers together': steps, 'touches together': steps });
  });

  test('the toolbars are back between the taps of a wire', async () => {
    const rd = await at(0, -320);
    await h.key('w');
    await touch('touchStart', rd);
    await touch('touchMove', { x: rd.x + 60, y: rd.y + 60 });
    await h.settle();
    assert.equal(await quiet(), true, 'a finger draws');
    await touch('touchEnd');
    await h.settle();
    assert.equal(await ed('!!(e.wire?.source || e.wire?.points?.length)'), true, 'the wire goes on');
    await h.until(`!document.documentElement.hasAttribute('data-chrome-quiet')`);
    for (let i = 0; i < 3; i += 1) await h.key('Escape');
  });

  test('the toolbars are back when the glass is empty, also after a finger whose events were lost', async () => {
    const rd = await at(0, -320);
    await h.key('w');
    await tap(rd);
    assert.equal(await ed('!!e.wire?.source'), true, 'a wire is on its way');
    // A pointer that no touch is linked to (the touch lands far from it),
    // and whose `pointerup` is lost.
    await h.evaluate(`(() => {
      const el = document.getElementById('canvas');
      const far = new Touch({ identifier: 9, target: el, clientX: ${paper.x} + 200, clientY: ${paper.y} });
      el.dispatchEvent(new TouchEvent('touchstart', { touches: [far], targetTouches: [far], changedTouches: [far], bubbles: true, cancelable: true }));
      window.__far = far;
      const pointer = (type, x) => el.dispatchEvent(new PointerEvent(type, { pointerId: 81, pointerType: 'touch', isPrimary: true, button: type === 'pointermove' ? -1 : 0, buttons: 1, clientX: x, clientY: ${paper.y}, bubbles: true, cancelable: true }));
      pointer('pointerdown', ${paper.x});
      for (let k = 1; k <= 4; k += 1) pointer('pointermove', ${paper.x} + 10 * k);
    })()`);
    await h.settle();
    assert.equal(await quiet(), true, 'a finger draws');
    // The page hears that no touch is on the glass.
    await h.evaluate(`document.getElementById('canvas').dispatchEvent(new TouchEvent('touchend', { touches: [], targetTouches: [], changedTouches: [window.__far], bubbles: true, cancelable: true }))`);
    await h.until(`!document.documentElement.hasAttribute('data-chrome-quiet')`);
    for (let i = 0; i < 3; i += 1) await h.key('Escape');
  });

  test('two fingers that land before the page has a rest still zoom', async () => {
    const before = await ed('e.view.w');
    const p = await at(240, 120);
    // One task: no timer runs between the fingers.
    await h.evaluate(`(() => {
      const el = document.getElementById('canvas');
      const pointer = (type, id, x) => el.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 71, button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: ${p.y}, bubbles: true, cancelable: true }));
      const glass = (type, xs, changed) => { const touch = (x) => new Touch({ identifier: x < ${p.x} + 30 ? 1 : 2, target: el, clientX: x, clientY: ${p.y} }); el.dispatchEvent(new TouchEvent(type, { touches: xs.map(touch), changedTouches: [touch(changed)], bubbles: true, cancelable: true })); };
      window.__two = { pointer, glass };
      pointer('pointerdown', 71, ${p.x}); glass('touchstart', [${p.x}], ${p.x});
      pointer('pointerdown', 72, ${p.x} + 60); glass('touchstart', [${p.x}, ${p.x} + 60], ${p.x} + 60);
    })()`);
    await h.runTimers(20);
    await h.evaluate(`(() => { const { pointer, glass } = window.__two; for (let k = 1; k <= 6; k += 1) { pointer('pointermove', 71, ${p.x} - 5 * k); pointer('pointermove', 72, ${p.x} + 60 + 5 * k); } })()`);
    await h.settle();
    const now = await ed('e.view.w');
    await h.evaluate(`(() => { const { pointer, glass } = window.__two; pointer('pointerup', 71, ${p.x} - 30); glass('touchend', [${p.x} + 90], ${p.x} - 30); pointer('pointerup', 72, ${p.x} + 90); glass('touchend', [], ${p.x} + 90); delete window.__two; })()`);
    await h.passTime(1000);
    assert.ok(Math.abs(now / before - 0.5) < 0.02, `twice as large, ${now / before}`);
  });

  test('each text field that a tap opens gets the focus inside the tap', async () => {
    // A tablet shows its keyboard for no other focus.
    await h.evaluate(`(() => { window.__focused = []; const focus = HTMLElement.prototype.focus; HTMLElement.prototype.focus = function (...args) { if (this.matches('input, textarea')) window.__focused.push(window.event?.type || 'none'); return focus.apply(this, args); }; })()`);
    const typing = `document.activeElement?.matches('input, textarea')`;
    const check = async (what) => {
      await h.runTimers(50);
      await h.settle();
      assert.equal(await h.evaluate(typing), true, `${what}: a field has the focus`);
      assert.match((await h.evaluate('window.__focused.splice(0)'))[0], /^(click|dblclick|pointerup)$/, what);
      await h.key('Escape');
      await h.key('Escape');
      await h.passTime(1000);
    };
    const label = await ed(`(() => { const b = c.labelOf('RD').bbox(); return { x: b.x + b.w / 2, y: b.y + b.h / 2 }; })()`);
    await doubleTap(await at(label.x, label.y));
    await check('a double tap on a text');
    await menuOf(await at(label.x, label.y));
    await tap(await menuItem('Edit text…'));
    await check('Edit text');
    const m1 = await ed(`(() => { const b = c.components.get('M1').bboxWorld(); return { x: b.x + b.w / 2, y: b.y + b.h / 2 }; })()`);
    await menuOf(await at(m1.x, m1.y));
    await tap(await menuItem('Rename…'));
    await check('Rename');
    await menuOf(await at(m1.x, m1.y));
    await tap(await menuItem('Add to notes'));
    await check('Add to notes');
    await h.evaluate(`document.getElementById('btn-window-notes').click()`);
    for (const [submenu, item] of [['Sizing', 'Add W/L…']]) {
      await menuOf(await at(m1.x, m1.y));
      await tap(await menuItem(submenu));
      const point = await menuItem(item);
      await tap(point);
      await check(item);
    }
    await h.evaluate(`window.__run('add switch_open S1 --at -400 -400')`);
    await h.key('f');
    await h.settle();
    const s1 = await ed(`(() => { const b = c.components.get('S1').bboxWorld(); return { x: b.x + b.w / 2, y: b.y + b.h / 2 }; })()`);
    await menuOf(await at(s1.x, s1.y));
    await tap(await menuItem('Phase'));
    await tap(await menuItem('New phase…'));
    await check('New phase');
    await tap(await middle('.mode-toolbar [data-icon="text"]'));
    await check('Text');
    await openDesk();
    await touch('touchStart', await tile('other'));
    await h.runTimers(500);
    await touch('touchEnd');
    await h.settle();
    // The ring's first item is at the top, and Rename is the one before it.
    await tap(await middle('.radial-item:nth-last-child(1)'));
    await check('Rename a design');
    await h.evaluate(`document.getElementById('atlas-close').click()`);
    await h.until(`document.getElementById('atlas').hidden && !document.body.className.includes('chrome')`, 10000);
  });

  test('with the side panel hidden, a rename from the menu opens its field by the menu', async () => {
    await h.evaluate(`${h.module('side-panel.js')}.then((m) => m.setSidePanelVisible(false))`);
    await h.settle();
    const rename = async (point, item, name) => {
      await menuOf(point);
      await tap(await menuItem(item));
      const field = await h.evaluate(`(() => { const f = document.activeElement; const r = f.getBoundingClientRect(); return { input: f.matches('.label-prompt input'), left: r.left, right: innerWidth - r.right, top: r.top, width: r.width }; })()`);
      assert.ok(field.input && field.width > 40 && field.left >= 0 && field.right >= 0 && field.top >= 0, JSON.stringify(field));
      await h.evaluate(`(() => { document.activeElement.value = '${name}'; document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); })()`);
      await h.settle();
      assert.equal(await h.evaluate(`document.querySelectorAll('.label-prompt').length`), 0);
      await h.passTime(1000);
    };
    await rename(await at(0, -320), 'Rename…', 'RX');
    assert.equal(await ed(`c.components.has('RX')`), true);
    const wire = await ed(`(() => { const net = [...c.nets.values()].find((n) => n.terminals.some((t) => t.comp === 'VOUT')); return { id: net.id, x: c.components.get('VOUT').transform.x - 120, y: c.components.get('VOUT').transform.y }; })()`);
    await rename(await at(wire.x, wire.y), 'Rename net…', 'VX');
    assert.equal(await ed(`c.nets.get('${wire.id}').name`), 'VX');
    await h.evaluate(`${h.module('side-panel.js')}.then((m) => m.setSidePanelVisible(true))`);
  });

  test('a field and its label move above a docked keyboard', async () => {
    const low = await ed(`c.labelOf('VIN') ? 'VIN' : 'M1'`);
    await h.evaluate(`Promise.all([${h.module('label-editor.js')}, ${h.module('editor-state.js')}]).then(([m, { editor }]) => m.inlineEditLabel(editor.circuit.labelOf('${low}')))`);
    await h.settle();
    // The field's box, and the place of the label's text under it.
    const box = () => h.evaluate(`(() => { const el = document.querySelector('.label-inline-editor'); const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, label: el.anchorY }; })()`);
    const shown = (height) => h.evaluate(`(() => { ${height ? `Object.defineProperty(visualViewport, 'height', { configurable: true, value: ${height} })` : 'delete visualViewport.height'}; visualViewport.dispatchEvent(new Event('resize')); })()`);
    const free = await box();
    await shown(Math.floor(free.top)); // the keyboard starts at the field
    await h.until(`(() => { const el = document.querySelector('.label-inline-editor'); const r = el.getBoundingClientRect(); return r.bottom <= ${free.top} && el.anchorY > r.top && el.anchorY < r.bottom; })()`, 3000);
    const raised = await box();
    assert.ok(raised.bottom <= free.top, 'above the keyboard');
    assert.ok(raised.label > raised.top && raised.label < raised.bottom, 'on its label');
    await shown(null);
    await h.settle();
    const after = await box();
    assert.ok(after.label > after.top && after.label < after.bottom, 'still on its label');
    await h.key('Escape');
  });

  test('the toolbar goes to the top edge of the screen, and the dock floats above the bottom edge', async () => {
    const frame = () => h.evaluate(`(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return { top: r('.toolbar').top, button: r('#btn-document-menu').top, dock: innerHeight - r('.mode-group.mode-toolbar').bottom }; })()`);
    const plain = await frame();
    await h.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 24, bottom: 20 } });
    await h.settle();
    const app = await frame();
    assert.equal(app.top, 0);
    assert.equal(app.button, plain.button + 24, 'under the clock');
    assert.ok(app.dock > 0, `the dock is ${app.dock} px above the bottom edge`);
    // A swipe at the end of a list does not leave the editor (the browser's Back).
    assert.equal(await h.evaluate(`getComputedStyle(document.documentElement).overscrollBehavior`), 'none');
    // The test browser has no standalone mode: the rule for it is in the styles.
    const rules = await h.evaluate(`[...[...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]).find((rule) => rule.conditionText === '(display-mode: standalone)').cssRules].map((rule) => rule.cssText)`);
    assert.deepEqual(rules.slice(0, 2), ['.screen-top-band { display: block; }', 'html { touch-action: pan-x pan-y; }']);
    // A dialog has no backdrop, which takes the place of the band, and the page is dim.
    await h.evaluate(`(() => { const style = document.createElement('style'); style.id = 'as-app'; style.textContent = ${JSON.stringify(rules.join('\n'))}; document.head.append(style); document.getElementById('export-dialog').showModal(); })()`);
    const dialog = await h.evaluate(`(() => { const el = document.getElementById('export-dialog'); return { backdrop: getComputedStyle(el, '::backdrop').display, shadow: getComputedStyle(el).boxShadow }; })()`);
    assert.equal(dialog.backdrop, 'none');
    assert.match(dialog.shadow, /rgba\(0, 0, 0, 0\.32\) 0px 0px 0px 2360px$/);
    await h.evaluate(`document.getElementById('export-dialog').close(); document.getElementById('as-app').remove()`);
    await h.send('Emulation.setSafeAreaInsetsOverride', { insets: {} });
  });
});
