import test from 'node:test';
import assert from 'node:assert/strict';
import { LABEL_SUMMARY_CHARS, LOG_DRAWER_CLOSED, contextKeyHints, netSummary, labelSummary, logDrawerTransition, statusFields, zoomPercent } from '../src/web/status-bar.js';

const run = (events, start = LOG_DRAWER_CLOSED) => events.reduce((state, event) => logDrawerTransition(state, event), start);

test('the log drawer opens by click and closes by click, Escape, or an outside click', () => {
  const open = run([{ type: 'toggle' }]);
  assert.deepEqual(open, { open: true, pinned: false, reason: 'click' });
  assert.equal(run([{ type: 'toggle' }], open).open, false);
  assert.equal(run([{ type: 'dismiss' }], open).open, false);
  // A click-opened drawer ignores the pointer leaving; it was asked for.
  assert.equal(run([{ type: 'leave' }], open).open, true);
});

test('hover and error peeks are transient; a pointer inside keeps a peek open', () => {
  assert.equal(run([{ type: 'hover' }, { type: 'leave' }]).open, false);
  const peek = run([{ type: 'error' }]);
  assert.equal(peek.reason, 'peek');
  assert.equal(run([{ type: 'peek-timeout', inside: false }], peek).open, false);
  const held = run([{ type: 'peek-timeout', inside: true }], peek);
  assert.deepEqual(held, { open: true, pinned: false, reason: 'hover' });
  assert.equal(run([{ type: 'leave' }], held).open, false);
  // Clicking a peek turns it into an explicit open rather than closing it.
  assert.equal(run([{ type: 'toggle' }], peek).reason, 'click');
  // A second error never steals an open drawer's reason.
  assert.equal(run([{ type: 'error' }], run([{ type: 'toggle' }])).reason, 'click');
});

test('the command line opens the drawer and closes it when done, unless pinned', () => {
  const command = run([{ type: 'command' }]);
  assert.equal(command.reason, 'command');
  assert.equal(run([{ type: 'command-done' }], command).open, false);
  const pinned = run([{ type: 'pin' }], command);
  assert.equal(pinned.pinned, true);
  for (const type of ['command-done', 'dismiss', 'leave']) assert.equal(run([{ type }], pinned).open, true);
  // Unpinning leaves it open; the next dismissal closes it.
  const unpinned = run([{ type: 'pin' }], pinned);
  assert.deepEqual([unpinned.open, unpinned.pinned], [true, false]);
  assert.equal(run([{ type: 'dismiss' }], unpinned).open, false);
  assert.equal(logDrawerTransition(command, { type: 'unknown' }), command);
});

test('zoom reads as a percentage of the print scale; fields hide empty selection', () => {
  assert.equal(zoomPercent({ w: 1000 }, 700, 0.7), 100);
  assert.equal(zoomPercent({ w: 500 }, 700, 0.7), 200);
  assert.equal(zoomPercent(null, 700, 0.7), 100);
  assert.deepEqual(statusFields({ mode: 'WIRE', selection: '', cursor: { x: 40, y: -80 }, hints: ['a', '', 'b'] }),
    { mode: 'WIRE', selection: '', cursor: '40, -80', hint: 'a  ·  b' });
  assert.equal(statusFields({}).mode, 'NORMAL');
});

const keysOf = (ctx) => contextKeyHints(ctx).map(([keys]) => keys);

test('the key strip offers at most three keys for what is selected or pointed at', () => {
  assert.deepEqual(keysOf({ empty: true }), ['i', 'double-click', '?']);
  assert.deepEqual(keysOf({}), ['i', 'w', '?']);
  // One part: its value (q), its type (z), a turn.
  assert.deepEqual(keysOf({ selection: { parts: ['nmos'] } }), ['q', 'z', 'r']);
  // A switch leads with its phase.
  assert.deepEqual(keysOf({ selection: { parts: ['switch_open'] } }), ['s', 'q', 'z']);
  assert.deepEqual(keysOf({ selection: { parts: ['nmos', 'pmos'] } }), ['m', 'Shift+Q', 'Shift+T']);
  assert.deepEqual(keysOf({ selection: { labels: 1 } }), ['q', 'Shift+←/→', 'arrows']);
  assert.deepEqual(keysOf({ selection: { nets: 1 } }), ['Shift+T', 'l', 'dd']);
});

test('the key strip follows the pointer when nothing is selected', () => {
  assert.deepEqual(keysOf({ hover: { pin: { connected: false } } }), ['drag', 'g / v', 'w']);
  assert.deepEqual(keysOf({ hover: { pin: { connected: true } } }), ['drag', 'w']);
  assert.deepEqual(keysOf({ hover: { part: 'resistor' } }), ['q', 'z', 'right-drag']);
  // A selection outranks the pointer.
  assert.deepEqual(keysOf({ selection: { labels: 1 }, hover: { part: 'resistor' } }), ['q', 'Shift+←/→', 'arrows']);
});

test('an armed tool shows how to use and leave it', () => {
  for (const tool of ['move', 'copy', 'delete']) {
    const hints = keysOf({ tool, selection: { parts: ['nmos'] } });
    assert.equal(hints.length, 3, tool);
    assert.equal(hints.at(-1), 'Esc', tool);
  }
});

test('a selected label is summed up in a few plain words, never its whole source', () => {
  const equation = '\\text{Input-referred thermal noise: }\\;S_{v,in,th} \\approx 4kT \\frac{\\gamma}{g_{m3}}\\left(1 + \\frac{g_{m8}}{g_{m3}}\\right)';
  const chip = labelSummary({ kind: 'annotation', text: equation });
  assert.equal(chip, 'annotation “Input-referred thermal noise: S…”');
  assert.ok(chip.length <= 'annotation “”'.length + LABEL_SUMMARY_CHARS);
  assert.doesNotMatch(chip, /\\/, 'no TeX left');
  assert.equal(labelSummary({ kind: 'net', text: 'V_{OUT}', more: 2 }), 'net “VOUT” +2');
  assert.equal(labelSummary({ kind: 'annotation', text: 'Assumptions:' }), 'annotation “Assumptions:”');
});

test('the status bar names a net by its plain name and its pins, with no coordinates', () => {
  const terminals = [{ comp: 'CL', term: 'b' }, { comp: 'GROUND2', term: 'gnd' }];
  assert.equal(netSummary({ id: 'N9', name: 'V_{SS}', terminals }), 'VSS: CL.b, GROUND2.gnd');
  // A command's result gives netId; an unnamed net reads by its ID.
  assert.equal(netSummary({ netId: 'N3', terminals }), 'Net N3: CL.b, GROUND2.gnd');
});
