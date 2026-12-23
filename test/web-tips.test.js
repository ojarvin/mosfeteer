import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { TIP_COOLDOWN_MS, TIP_MAX_SHOWS, TIPS, TIPS_PER_SESSION, TipBook, loadTipState } from '../src/web/tips.js';

const LATER = TIP_COOLDOWN_MS + 1;

test('a tip waits until its situation has come up a few times', () => {
  const book = new TipBook();
  assert.equal(book.note('wire-start', 0), null);
  assert.equal(book.note('wire-start', 0)?.id, 'wire-alt');
});

test('using the feature retires its tip for good', () => {
  const book = new TipBook();
  book.note('wire-start', 0);
  book.note('terminal-snap', 0);
  assert.equal(book.note('wire-start', 0), null);
  assert.deepEqual(new TipBook(book.toJSON()).state.retired, ['wire-alt']);
});

test('tips stay scarce: a cooldown, a session cap, and a lifetime cap', () => {
  const book = new TipBook();
  book.note('wire-start', 0);
  assert.equal(book.note('wire-start', 0)?.id, 'wire-alt');
  // Another tip is due at once, but waits for the cooldown.
  for (let i = 0; i < 2; i += 1) book.note('place-repeat', 1000);
  assert.equal(book.note('place-repeat', 2000), null);
  assert.equal(book.note('place-repeat', LATER)?.id, 'place-symmetry');
  // The same tip is not repeated in a session.
  assert.equal(book.note('wire-start', 2 * LATER), null);
  // And after the per-session cap, nothing more is offered.
  assert.equal(book.note('move-start', 3 * LATER), null);
  assert.equal(book.note('move-start', 3 * LATER), null);
  assert.equal(book.note('move-start', 3 * LATER)?.id, 'radial');
  assert.equal(book.sessionShown.length, TIPS_PER_SESSION);
  for (let i = 0; i < 6; i += 1) assert.equal(book.note('wire-commit', (4 + i) * LATER), null);

  // Across sessions a tip is shown at most TIP_MAX_SHOWS times.
  let state = book.toJSON();
  for (let session = 1; session < 4; session += 1) {
    const next = new TipBook(state);
    next.note('wire-start', 0);
    state = next.toJSON();
  }
  assert.equal(state.shown['wire-alt'], TIP_MAX_SHOWS);
});

test('a quiet note counts the event and shows no tip as shown', () => {
  const book = new TipBook();
  for (let i = 0; i < 4; i += 1) assert.equal(book.note('wire-start', 0, { quiet: true }), null);
  assert.deepEqual(book.toJSON().shown, {});
  assert.deepEqual(book.sessionShown, []);
  book.note('pin-drag', 0, { quiet: true });
  assert.ok(book.state.retired.includes('pin-drag'), 'a feature used still retires its tip');
  assert.equal(book.note('wire-start', 0)?.id, 'wire-alt', 'the tip is due as soon as tips can show');
});

test('turning tips off silences them, and stored junk is ignored', () => {
  const book = new TipBook({ off: true });
  book.note('wire-start', 0);
  assert.equal(book.note('wire-start', 0), null);
  assert.deepEqual(loadTipState({ off: 'yes', retired: ['nope', 'knife'], shown: { knife: -1 }, seen: { bogus: 3 } }),
    { off: false, retired: ['knife'], shown: {}, seen: {} });
  assert.equal(new TipBook().note('unknown-event', 0), null);
});

test('every tip is short and names a trigger and a retiring action the editor reports', () => {
  // Where the editor reports its events: one noteTip('event') call each.
  const web = new URL('../src/web/', import.meta.url);
  const main = readdirSync(web).filter((name) => name.endsWith('.js')).map((name) => readFileSync(new URL(name, web), 'utf8')).join('\n');
  for (const tip of TIPS) {
    assert.ok(tip.text.length <= 110, `${tip.id} is one short line`);
    for (const event of [tip.trigger, tip.retiredBy]) {
      assert.match(main, new RegExp(`noteTip\\('${event}'\\)`), `${event} is reported`);
    }
  }
});

test('a finger gets the tips of the fingers, and the mouse gets its own', () => {
  const book = new TipBook();
  assert.equal(book.note('touch-undo', 0, { touch: true }), null);
  assert.equal(book.note('touch-undo', 0, { touch: true })?.id, 'touch-undo');
  for (let i = 0; i < 4; i += 1) assert.equal(new TipBook({ seen: { 'wire-start': 5 } }).note('wire-start', 0, { touch: true }), null);
  assert.equal(new TipBook({ seen: { 'touch-undo': 5 } }).note('touch-undo', 0), null);
  // The same event has a tip for each.
  assert.equal(new TipBook({ seen: { 'place-repeat': 5 } }).note('place-repeat', 0, { touch: true })?.id, 'touch-ring');
  assert.equal(new TipBook({ seen: { 'place-repeat': 5 } }).note('place-repeat', 0)?.id, 'place-symmetry');
});

test('the third clicked wire offers the stroke; a stroke answers it', () => {
  const book = new TipBook();
  book.note('wire-commit', 0);
  book.note('wire-commit', 0);
  assert.equal(book.note('wire-commit', 0)?.id, 'wire-stroke');
  const answered = new TipBook();
  answered.note('wire-stroke', 0);
  for (let i = 0; i < 3; i += 1) assert.notEqual(answered.note('wire-commit', 0)?.id, 'wire-stroke');
});

test('the third hand-set color or width offers paste style; a style paste answers it', () => {
  const book = new TipBook();
  book.note('style-set', 0);
  book.note('style-set', 0);
  assert.equal(book.note('style-set', 0)?.id, 'paste-style');
  const answered = new TipBook();
  answered.note('style-paste', 0);
  for (let i = 0; i < 3; i += 1) assert.notEqual(answered.note('style-set', 0)?.id, 'paste-style');
});

test('the tips of the newer features show the first time their situation comes up', () => {
  for (const [event, id] of [['mirrored-pair', 'symmetry-axis'], ['cell-selected', 'arrange-like'], ['arrange', 'arrange-suggestions'], ['arrange-built-in', 'built-in-drawings']]) {
    assert.equal(new TipBook().note(event, 0)?.id, id, `${id} on the first ${event}`);
  }
  // Holding the axis answers its tip before it is shown.
  const book = new TipBook();
  book.note('symmetry-axis', 0);
  assert.equal(book.note('mirrored-pair', 0), null);
});
