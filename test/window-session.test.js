import test from 'node:test';
import assert from 'node:assert/strict';
import { createWindowSession, DRAFT_DELAY_MS, draftWaits, LEGACY_DRAFT_KEY, ORPHAN_DRAFT_MS, unpackDraft, WINDOW_STALE_MS } from '../src/web/window-session.js';

class MemoryStorage {
  constructor() { this.map = new Map(); }
  get length() { return this.map.size; }
  key(i) { return [...this.map.keys()][i] ?? null; }
  getItem(key) { return this.map.has(key) ? this.map.get(key) : null; }
  setItem(key, value) { this.map.set(key, String(value)); }
  removeItem(key) { this.map.delete(key); }
}

function harness() {
  let clock = 1_000_000;
  let next = 0;
  const local = new MemoryStorage();
  return {
    local,
    now: () => clock,
    advance(ms) { clock += ms; },
    open(session = new MemoryStorage()) {
      return { session, window: createWindowSession({ local, session, now: () => clock, randomId: () => `w${next += 1}` }) };
    },
  };
}

test('two windows keep separate drafts, and a reload restores its own', () => {
  const h = harness();
  const a = h.open();
  const b = h.open();
  assert.notEqual(a.window.id, b.window.id);
  a.window.writeDraft({ name: 'amp' });
  h.advance(10);
  b.window.writeDraft({ name: 'mixer' });

  // Unloading fires visibilitychange after pagehide; that must not reopen it.
  a.window.close();
  a.window.touch({ hidden: true });
  const reloaded = h.open(a.session);
  assert.equal(reloaded.window.id, a.window.id);
  assert.equal(JSON.parse(reloaded.window.draft).name, 'amp');
});

test('a duplicated tab gets a new id and a copy of the draft', () => {
  const h = harness();
  const a = h.open();
  a.window.writeDraft({ name: 'amp' });
  const copiedSession = new MemoryStorage();
  copiedSession.setItem('mosfeteer:window-id', a.session.getItem('mosfeteer:window-id'));
  const dup = h.open(copiedSession);
  assert.notEqual(dup.window.id, a.window.id);
  assert.equal(JSON.parse(dup.window.draft).name, 'amp');
  assert.equal(JSON.parse(a.window.readDraft()).name, 'amp');
});

test('a new window adopts the newest draft of a closed window, never an open one', () => {
  const h = harness();
  const a = h.open();
  const b = h.open();
  a.window.writeDraft({ name: 'old' });
  h.advance(10);
  b.window.writeDraft({ name: 'newest' });
  a.window.close();

  const fresh = h.open();
  assert.equal(JSON.parse(fresh.window.draft).name, 'old');
  assert.equal(h.local.getItem(`mosfeteer:draft:${a.window.id}`), null);

  const another = h.open();
  assert.equal(another.window.draft, null);
  assert.equal(JSON.parse(b.window.readDraft()).name, 'newest');
});

test('a crashed window counts as closed once it goes stale', () => {
  const h = harness();
  const a = h.open();
  a.window.writeDraft({ name: 'amp' });
  assert.equal(h.open().window.draft, null);
  h.advance(WINDOW_STALE_MS + 1);
  assert.equal(JSON.parse(h.open().window.draft).name, 'amp');
});

/** A stand-in for the browser's LockManager; `end(id)` ends a window's page. */
function browserLocks() {
  const held = new Set();
  return {
    request: async (name, action) => { held.add(name); return action(); },
    query: async () => ({ held: [...held].map((name) => ({ name })) }),
    end: (id) => { for (const name of held) if (name.endsWith(id)) held.delete(name); },
  };
}

test('the unsaved draft of a window that a phone ended comes back at once', async () => {
  const locks = browserLocks();
  const h = harness();
  const open = (id) => createWindowSession({ local: h.local, session: new MemoryStorage(), locks, now: h.now, randomId: () => id });
  const phone = open('phone');
  phone.writeDraft({ name: 'amp' });
  const other = open('other');
  other.writeDraft({ name: 'mixer', clean: true });
  h.advance(5000);
  // Both windows are open: a new window starts blank.
  assert.equal(await open('second').adoptEnded(), null);
  locks.end('phone');
  locks.end('other');
  const fresh = open('fresh');
  assert.equal(fresh.draft, null);
  assert.equal(JSON.parse(await fresh.adoptEnded()).name, 'amp');
  assert.equal(JSON.parse(fresh.readDraft()).name, 'amp');
  assert.equal(await open('third').adoptEnded(), null, 'one window takes it');
});

test('a new window adopts unsaved changes before a newer draft without any', async () => {
  const locks = browserLocks();
  const h = harness();
  const open = (id) => createWindowSession({ local: h.local, session: new MemoryStorage(), locks, now: h.now, randomId: () => id });
  const [a, b] = [open('a'), open('b')];
  a.writeDraft({ name: 'unsaved' });
  h.advance(10);
  b.writeDraft({ name: 'saved', clean: true });
  a.close();
  b.close();
  assert.equal(JSON.parse(open('c').draft).name, 'unsaved');
});

test('a tab that the browser ended and opened again leaves no second draft behind', async () => {
  const locks = browserLocks();
  const h = harness();
  const session = new MemoryStorage();
  let next = 0;
  const open = () => createWindowSession({ local: h.local, session, locks, now: h.now, randomId: () => `w${next += 1}` });
  const first = open();
  first.writeDraft({ name: 'amp' });
  // A tab duplicated from an open one: both keep a draft.
  const copy = open();
  assert.equal(await copy.adoptEnded(), null);
  assert.equal(JSON.parse(first.readDraft()).name, 'amp');
  locks.end(copy.id);
  const again = open();
  assert.equal(JSON.parse(again.draft).name, 'amp');
  await again.adoptEnded();
  assert.equal(copy.readDraft(), null);
  assert.equal(JSON.parse(again.readDraft()).name, 'amp');
});

test('the single legacy draft migrates into the first window', () => {
  const h = harness();
  h.local.setItem(LEGACY_DRAFT_KEY, JSON.stringify({ name: 'legacy' }));
  const a = h.open();
  assert.equal(JSON.parse(a.window.draft).name, 'legacy');
  assert.equal(h.local.getItem(LEGACY_DRAFT_KEY), null);
});

test('long-abandoned drafts are pruned at startup', () => {
  const h = harness();
  const a = h.open();
  a.window.writeDraft({ name: 'ancient' });
  a.window.close();
  const b = h.open();
  b.window.clearDraft();
  h.advance(ORPHAN_DRAFT_MS + 1);
  // Put an abandoned draft back under a closed window's key.
  h.local.setItem('mosfeteer:draft:gone', JSON.stringify({ name: 'x', savedAt: 0 }));
  h.local.setItem('mosfeteer:window:gone', JSON.stringify({ closed: true, seenAt: 0 }));
  h.open(b.session);
  assert.equal(h.local.getItem('mosfeteer:draft:gone'), null);
  assert.equal(h.local.getItem('mosfeteer:window:gone'), null);
});

test('only one window follows the CLI active document', () => {
  const h = harness();
  const a = h.open().window;
  h.advance(10);
  const b = h.open().window;
  a.touch({ path: '/w/amp.json' });
  b.touch({ path: '/w/mixer.json' });
  // The newest window leads until another is focused.
  assert.equal(b.leadsActiveSync(), true);
  assert.equal(a.leadsActiveSync(), false);
  h.advance(10);
  a.touch({ focused: true });
  assert.equal(a.leadsActiveSync(), true);
  assert.equal(b.leadsActiveSync(), false);
  // A hidden window yields to a visible one.
  a.touch({ hidden: true });
  assert.equal(b.leadsActiveSync(), true);
  assert.equal(a.leadsActiveSync(), false);
  // Nobody switches to a document another window already shows.
  assert.equal(b.otherWindowShows('/w/amp.json'), true);
  assert.equal(b.otherWindowShows('/w/mixer.json'), false);
  a.close();
  assert.equal(b.otherWindowShows('/w/amp.json'), false);
  a.reopen();
  assert.equal(b.otherWindowShows('/w/amp.json'), true);
});

test('storage failures never throw at startup', () => {
  const broken = { get length() { throw new Error('denied'); }, getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); }, key() { throw new Error('denied'); } };
  const w = createWindowSession({ local: broken, session: broken });
  assert.equal(w.draft, null);
  assert.throws(() => w.writeDraft({}), /storage/);
  w.touch({ path: '/x', focused: true });
  assert.equal(w.leadsActiveSync(), true);
});

test("a closed window's clean draft is dropped at startup; one with unsaved changes stays", () => {
  const h = harness();
  const a = h.open();
  const b = h.open();
  const c = h.open();
  a.window.writeDraft({ name: 'clean', clean: true });
  b.window.writeDraft({ name: 'edited' });
  h.advance(10);
  c.window.writeDraft({ name: 'newest', clean: true });
  a.window.close();
  b.window.close();
  c.window.close();
  // The new window adopts the newest; of the rest only the unsaved one stays.
  const d = h.open();
  assert.equal(JSON.parse(d.window.draft).name, 'newest');
  assert.equal(h.local.getItem(`mosfeteer:draft:${a.window.id}`), null);
  assert.equal(JSON.parse(h.local.getItem(`mosfeteer:draft:${b.window.id}`)).name, 'edited');
});

test("a full storage gives up closed windows' drafts before this window's", () => {
  const h = harness();
  const a = h.open();
  const b = h.open();
  a.window.writeDraft({ name: 'old' });
  a.window.close();
  // Room for one draft.
  const setItem = h.local.setItem.bind(h.local);
  h.local.setItem = (key, value) => {
    const drafts = [...h.local.map.keys()].filter((k) => k.startsWith('mosfeteer:draft:') && k !== key).length;
    if (key.startsWith('mosfeteer:draft:') && drafts >= 1) throw new Error('QuotaExceededError');
    setItem(key, value);
  };
  b.window.writeDraft({ name: 'current' });
  assert.equal(h.local.getItem(`mosfeteer:draft:${a.window.id}`), null);
  assert.equal(JSON.parse(b.window.readDraft()).name, 'current');
});

test('a draft waits for the changes to pause, for a drag to end, and never for long', () => {
  // Keys typed closer than the delay: it waits.
  assert.equal(draftWaits({ now: 1000, asked: 900, last: 950 }), true);
  // The keys paused: it is written.
  assert.equal(draftWaits({ now: 1000, asked: 900, last: 1000 - DRAFT_DELAY_MS }), false);
  // Typing that never pauses: written after two seconds all the same.
  assert.equal(draftWaits({ now: 3000, asked: 999, last: 2990 }), false);
  assert.equal(draftWaits({ now: 2990, asked: 999, last: 2980 }), true);
  // A drag holds it whatever the pause, for five seconds at most.
  assert.equal(draftWaits({ now: 4000, asked: 0, last: 0, dragging: true }), true);
  assert.equal(draftWaits({ now: 5000, asked: 0, last: 0, dragging: true }), false);
});

test('a design with pictures leaves room for its draft', () => {
  const h = harness();
  const set = h.local.setItem.bind(h.local);
  h.local.setItem = (key, value) => {
    if (value.length > 5_000_000) throw new Error('full');
    set(key, value);
  };
  const picture = (fill) => `data:image/png;base64,${fill.repeat(1_000_000)}`;
  const saved = {
    version: 1, notes: '![](picture:1)', pictures: { 1: picture('A') }, labels: [{ kind: 'box', image: { src: picture('B'), aspect: 1 } }],
    history: { base: 'b', anchor: { time: 't', text: 'C'.repeat(2_000_000) }, entries: [] },
  };
  const draft = { name: 'amp', path: '/amp.json', state: { ...saved, notes: 'edited' }, savedSnapshot: JSON.stringify(saved) };
  const a = h.open();
  a.window.writeDraft(draft);
  assert.ok(a.window.readDraft().length < 4_100_000);
  const { savedAt, ...restored } = unpackDraft(a.window.readDraft());
  assert.ok(savedAt);
  assert.deepEqual(restored, draft);

  // Larger still: the packed drawing of the save history, which the file has, goes.
  const more = { ...saved, pictures: { 1: picture('A'), 2: picture('D'), 3: picture('E') } };
  a.window.writeDraft({ ...draft, state: { ...more, notes: 'edited' }, savedSnapshot: JSON.stringify(more) });
  const less = unpackDraft(a.window.readDraft());
  assert.deepEqual(less.state, { ...more, notes: 'edited', history: { base: 'b', entries: [] } });
  assert.deepEqual(JSON.parse(less.savedSnapshot), { ...more, history: { base: 'b', entries: [] } });
});
