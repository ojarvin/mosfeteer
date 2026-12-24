import test from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../src/core/model.js';
import { runCommand } from '../src/core/commands.js';
import { loadDocument } from '../src/core/document.js';
import {
  SAVE_POINTS_KEPT, applyPatch, checkpointHistory, diffLines, historyEntries, historyEntryState, historyText,
  normalizeHistory, pinHistoryEntry, removeHistoryEntry, settledHistory, textHash, unpinHistoryEntry,
} from '../src/core/save-history.js';

function design() {
  const circuit = new Circuit();
  for (const line of ['add nmos M1 --at 0 240', 'add pmos M2 --at 0 0', 'connect M1.d M2.d --name V_{out}']) runCommand(circuit, line);
  return circuit.toJSON();
}

/** Write `state` over `disk` as a writer does, with or without a save point. */
function write(disk, state, options = {}) {
  const next = JSON.parse(JSON.stringify(state));
  next.history = settledHistory(next, { previous: disk, ...options });
  if (!next.history) delete next.history;
  return JSON.parse(JSON.stringify(next));
}

/** `state` with part `refdes` moved right a cell. */
function moved(state, refdes = 'M1') {
  const circuit = loadDocument(state);
  const part = circuit.components.get(refdes);
  runCommand(circuit, `move ${refdes} ${part.transform.x + 40} ${part.transform.y}`);
  return circuit.toJSON();
}

const entries = (state) => historyEntries(state.history, historyText(state));

test('a line patch turns one text into the other, whatever they are', () => {
  for (let trial = 0; trial < 500; trial++) {
    const lines = () => Array.from({ length: Math.floor(Math.random() * 30) }, () => 'abc'[Math.floor(Math.random() * 3)]);
    const a = lines();
    const b = trial % 2 ? lines() : a.map((line) => (Math.random() < 0.2 ? 'z' : line)).filter(() => Math.random() < 0.9);
    assert.deepEqual(applyPatch(a, diffLines(a, b)), b);
  }
  assert.deepEqual(diffLines(['a', 'b'], ['a', 'b']), []);
  assert.deepEqual(diffLines(['a', 'b', 'c', 'd'], ['a', 'x', 'c', 'd']), [1, -1, ['x']]);
});

test('a change past the edit limit is one replacement of the changed lines', () => {
  const a = ['head', ...Array.from({ length: 2000 }, (_, i) => `a${i}`), 'tail'];
  const b = ['head', ...Array.from({ length: 1900 }, (_, i) => `b${i}`), 'tail'];
  const patch = diffLines(a, b);
  assert.deepEqual(patch, [1, -2000, b.slice(1, -1)]);
  assert.deepEqual(applyPatch(a, patch), b);
  // A moved block of the same lines is no replacement: each line is still there.
  const moved = ['head', ...a.slice(1001, -1), ...a.slice(1, 1001), 'tail'];
  assert.deepEqual(applyPatch(a, diffLines(a, moved)), moved);
});

test('a design whose large data plot is removed keeps its save points and checkpoints', () => {
  // A plot can keep 160000 points, four lines each in a save point's text.
  const csv = `x,a\n${Array.from({ length: 40000 }, (_, i) => `${i},${i % 7}`).join('\n')}`;
  const circuit = loadDocument(design());
  let disk = write(null, circuit.toJSON(), { savePoint: true });
  disk.history = checkpointHistory(disk.history, historyText(disk), { name: 'first' }).history;
  const plot = runCommand(circuit, 'annotation dataplot a.csv', { readDataFile: () => csv }).text.split(' ').pop();
  disk = write(disk, { ...circuit.toJSON(), history: disk.history }, { savePoint: true });
  runCommand(circuit, `annotation rm ${plot}`);
  runCommand(circuit, 'add resistor R1 --at 800 0');
  disk = write(disk, { ...circuit.toJSON(), history: disk.history }, { savePoint: true });
  assert.deepEqual(entries(disk).map((entry) => entry.name), [undefined, undefined, 'first']);
});

test('what a save point keeps leaves out history, windows, names, and tags, but keeps measured math', () => {
  const plain = design();
  const state = { ...plain, tags: ['ota'], names: ['amp'], windows: { calculator: { history: [{ input: '1', result: '1' }] } }, history: { base: 'x', entries: [] } };
  state.labels[0] = { ...state.labels[0], mathBox: { w: 1, h: 2 } };
  const text = historyText(state);
  for (const key of ['"history"', '"windows"', '"names"', '"tags"']) assert.ok(!text.includes(key), key);
  assert.ok(text.includes('"mathBox"'), 'a save point draws its math where nothing measures it');
});

test('a math label measured again is no new save point', () => {
  const state = design();
  state.labels[0] = { ...state.labels[0], math: true, mathBox: { w: 160, h: 80 } };
  let disk = write(null, state, { savePoint: true });
  const remeasured = JSON.parse(JSON.stringify(disk));
  remeasured.labels[0].mathBox = { w: 240, h: 80 };
  disk = write(disk, remeasured, { savePoint: true });
  assert.equal(entries(disk).length, 1);
  assert.equal(entries(disk)[0].pinned, undefined);
});

test('each save adds a save point; an unchanged drawing adds none', () => {
  let disk = write(null, design(), { savePoint: true });
  assert.equal(entries(disk).length, 1);
  assert.equal(entries(disk)[0].text, historyText(disk));
  disk = write(disk, { ...disk, tags: ['changed'] }, { savePoint: true });
  assert.equal(entries(disk).length, 1, 'tags are not the drawing');
  const first = disk;
  disk = write(disk, moved(disk), { savePoint: true });
  const list = entries(disk);
  assert.equal(list.length, 2);
  assert.equal(list[1].text, historyText(first));
  assert.deepEqual(historyEntryState(list[1]).components, first.components);
});

test('a restored save point written back is that entry, the file\'s: saving it adds none', () => {
  let disk = write(null, design(), { savePoint: true });
  const first = disk;
  disk = write(disk, moved(disk), { savePoint: true });
  const restored = { ...historyEntryState(entries(disk)[1]), history: disk.history };
  disk = write(disk, restored);
  assert.equal(entries(disk).length, 2);
  assert.equal(historyText(disk), historyText(first));
  disk = write(disk, disk, { savePoint: true });
  assert.equal(entries(disk).length, 2, 'the history holds the drawing already');
});

test('only the newest save points are kept; pinned checkpoints stay', () => {
  const drawn = design();
  let disk = write(null, drawn, { savePoint: true });
  const firstId = entries(disk)[0].id;
  disk = { ...disk, history: pinHistoryEntry(disk.history, historyText(disk), firstId, { name: 'start', comment: 'as drawn' }) };
  for (let i = 0; i < SAVE_POINTS_KEPT + 3; i++) disk = write(disk, moved(disk, i % 2 ? 'M1' : 'M2'), { savePoint: true });
  const list = entries(disk);
  assert.equal(list.filter((entry) => !entry.pinned).length, SAVE_POINTS_KEPT);
  const pinned = list.find((entry) => entry.pinned);
  assert.equal(pinned.id, firstId);
  assert.equal(pinned.name, 'start');
  assert.equal(pinned.comment, 'as drawn');
  assert.equal(pinned.text, historyText(drawn));
  assert.equal(list.at(-1).id, firstId, 'oldest last');
});

test('a write that is not a save carries the history over to the new drawing', () => {
  let disk = write(null, design(), { savePoint: true });
  disk = write(disk, moved(disk), { savePoint: true });
  const before = entries(disk).map((entry) => entry.text);
  // A scripted command rewrites the file: no save point, history intact.
  disk = write(disk, moved(disk, 'M2'));
  const after = entries(disk);
  assert.deepEqual(after.map((entry) => entry.text), before);
  assert.notEqual(after[0].text, historyText(disk));
});

test('a writer whose history is stale gets the file\'s; one that fits nothing is kept as it came', () => {
  const start = write(null, design(), { savePoint: true });
  const saved = write(start, moved(start), { savePoint: true });
  // A client that still holds the first history saves over the second file.
  const stale = { ...moved(saved, 'M2'), history: start.history };
  const next = write(saved, stale, { savePoint: true });
  assert.equal(entries(next).length, 3);
  // A history from before anchors, edited outside the editor: nothing
  // fits, nothing is applied or lost.
  const { anchor, ...bare } = saved.history;
  const outside = { ...saved, components: saved.components.slice(1), history: bare };
  const kept = write(null, outside);
  assert.deepEqual(kept.history, bare);
  assert.equal(entries(kept), null);
});

test('a file edited outside the editor reads against its anchor: the drawing before the edit is the newest entry', () => {
  let disk = write(null, design(), { savePoint: true });
  disk = write(disk, moved(disk), { savePoint: true });
  const before = entries(disk);
  // Another program changes the drawing and the notes, leaving the history.
  const edited = JSON.parse(JSON.stringify({ ...disk, components: disk.components.slice(1), notes: 'Edited by hand.' }));
  const read = entries(edited);
  assert.deepEqual(read.map((entry) => entry.id), before.map((entry) => entry.id), 'the last save is the drawing before the edit: no entry added');
  assert.equal(read[0].outside, true);
  assert.equal(read[0].text, historyText(disk));
  assert.deepEqual(read.map((entry) => entry.text), before.map((entry) => entry.text));
  assert.equal(historyEntries(edited.history, historyText(edited), { recover: false }), null);
  // The next write stores the chain against the edited drawing.
  const next = write(edited, edited);
  assert.deepEqual(entries(next).map((entry) => entry.text), before.map((entry) => entry.text));
  assert.equal(entries(next)[0].outside, undefined);
  assert.equal(next.history.base, textHash(historyText(edited)));
  // A Save keeps the edited drawing as a save point over it.
  const saved = write(edited, edited, { savePoint: true });
  assert.equal(entries(saved).length, 3);
  assert.equal(entries(saved)[0].text, historyText(edited));
});

test('a drawing written by a script, then edited outside, is an entry of its own with the anchor\'s time', () => {
  let disk = write(null, design(), { savePoint: true });
  disk = write(disk, moved(disk), { now: new Date('2026-01-02T03:04:05Z') });
  const edited = { ...disk, notes: 'Edited by hand.' };
  const read = entries(edited);
  assert.equal(read.length, 2);
  assert.equal(read[0].outside, true);
  assert.equal(read[0].time, '2026-01-02T03:04:05.000Z');
  assert.equal(read[0].text, historyText(disk));
  // Its id stays put, so the history window can act on it.
  assert.equal(entries(edited)[0].id, read[0].id);
  const pinned = pinHistoryEntry(edited.history, historyText(edited), read[0].id, { name: 'before the agent' });
  assert.equal(historyEntries(pinned, historyText(edited))[0].name, 'before the agent');
});

test('an anchor that does not hold its base text is not used', () => {
  const disk = write(null, design(), { savePoint: true });
  const other = write(null, moved(design()), { savePoint: true });
  const edited = { ...disk, notes: 'Edited by hand.', history: { ...disk.history, anchor: other.history.anchor } };
  assert.equal(entries(edited), null);
  assert.equal(entries({ ...edited, history: { ...disk.history, anchor: { time: '', text: 'AAAA' } } }), null);
});

test('a design saved under a new name keeps its history read against the file it came from', () => {
  const disk = write(null, design(), { savePoint: true });
  const edited = moved(disk);
  const copy = write(null, edited, { savePoint: true, baseText: historyText(disk) });
  const list = entries(copy);
  assert.equal(list.length, 2);
  assert.equal(list[1].text, historyText(disk));
});

test('pin, unpin, remove, and checkpoint edit the entries in place', () => {
  let disk = write(null, design(), { savePoint: true });
  disk = write(disk, moved(disk), { savePoint: true });
  disk = write(disk, moved(disk, 'M2'), { savePoint: true });
  const base = historyText(disk);
  const [newest, middle, oldest] = entries(disk);
  const removed = removeHistoryEntry(disk.history, base, middle.id);
  const left = historyEntries(removed, base);
  assert.deepEqual(left.map((entry) => entry.id), [newest.id, oldest.id]);
  assert.equal(left[1].text, oldest.text, 'the neighbors are stored against each other');
  const pinned = pinHistoryEntry(disk.history, base, oldest.id, { name: ' first ' });
  assert.equal(historyEntries(pinned, base)[2].name, 'first');
  const unpinned = unpinHistoryEntry(pinned, base, oldest.id);
  assert.equal(historyEntries(unpinned, base)[2].pinned, undefined);
  const { anchor, ...bare } = disk.history;
  assert.equal(removeHistoryEntry(bare, 'not the file', middle.id), null);

  // A checkpoint of the file pins its newest entry when that is the drawing...
  const same = checkpointHistory(disk.history, base, { name: 'works' });
  assert.equal(same.id, newest.id);
  assert.equal(historyEntries(same.history, base).length, 3);
  // ...or adds one for it (the file was changed by a script since).
  const scripted = write(disk, moved(disk));
  const added = checkpointHistory(scripted.history, historyText(scripted), { name: 'after script' });
  const list = historyEntries(added.history, historyText(scripted));
  assert.equal(list.length, 4);
  assert.equal(list[0].name, 'after script');
  assert.equal(list[0].text, historyText(scripted));
});

test('removing every entry leaves an empty history, which a later write keeps empty', () => {
  let disk = write(null, design(), { savePoint: true });
  const id = entries(disk)[0].id;
  disk = { ...disk, history: removeHistoryEntry(disk.history, historyText(disk), id) };
  assert.deepEqual(disk.history.entries, []);
  const next = write(disk, moved(disk));
  assert.deepEqual(next.history.entries, []);
  assert.equal(write(null, design()).history, undefined, 'no history at all is not written');
});

test('a stored history is checked, and a damaged entry ends what can be read', () => {
  assert.equal(normalizeHistory(null), null);
  assert.equal(normalizeHistory({ base: 1, entries: [] }), null);
  let disk = write(null, design(), { savePoint: true });
  disk = write(disk, moved(disk), { savePoint: true });
  const damaged = JSON.parse(JSON.stringify(disk.history));
  damaged.entries[1].hash = textHash('something else');
  assert.equal(historyEntries(damaged, historyText(disk)).length, 1);
  const bad = JSON.parse(JSON.stringify(disk.history));
  bad.entries[1].patch = ['not a patch op', 0];
  assert.equal(normalizeHistory(bad).entries.length, 1);
});

test('the history is saved with the circuit and survives a reload unchanged', () => {
  const disk = write(null, design(), { savePoint: true });
  const circuit = loadDocument(disk);
  assert.deepEqual(circuit.toJSON().history, disk.history);
});

test('history command: list, checkpoint, pin, unpin, remove, and restore, with usage errors', () => {
  const first = write(null, design(), { savePoint: true, now: new Date('2026-10-01T10:00:00Z') });
  const second = write(first, moved(first), { savePoint: true, now: new Date('2026-10-02T10:00:00Z') });
  // A script moved M2 since the last save: the history follows the drawing.
  const circuit = loadDocument(write(second, moved(second, 'M2')));
  circuit.tags = ['ota'];
  const text = () => historyText(circuit.toJSON());
  const list = runCommand(circuit, 'history');
  assert.equal(list.mutated, false);
  assert.equal(list.json.length, 2);
  assert.match(list.text, /^\w{8}  2026-10-02T10:00:00.000Z\n\w{8}  2026-10-01T10:00:00.000Z$/);
  const [newest, oldest] = list.json;

  const checkpoint = runCommand(circuit, 'history checkpoint "M2 moved" --comment "before the cascode"');
  assert.equal(checkpoint.mutated, true);
  assert.deepEqual({ ...checkpoint.json, id: undefined, time: undefined }, { id: undefined, time: undefined, pinned: true, name: 'M2 moved', comment: 'before the cascode' });
  let all = historyEntries(circuit.history, text());
  assert.equal(all.length, 3);
  assert.equal(all[0].text, text(), 'the checkpoint is the drawing as it is');

  // Pin by id, rename by name; the comment stays unless given.
  runCommand(circuit, `history pin ${oldest.id} first`);
  runCommand(circuit, 'history pin "M2 moved" second try');
  all = historyEntries(circuit.history, text());
  assert.deepEqual(all.map((entry) => [entry.name, entry.comment]), [['second try', 'before the cascode'], [undefined, undefined], ['first', undefined]]);
  runCommand(circuit, 'history unpin first');
  assert.equal(historyEntries(circuit.history, text())[2].pinned, undefined);
  runCommand(circuit, `history remove ${newest.id}`);
  assert.equal(historyEntries(circuit.history, text()).length, 2);

  // Restore: the drawing comes back, the one replaced is in the history (as
  // the checkpoint it already was), and the tags stay.
  const replaced = text();
  const restored = runCommand(circuit, `history restore ${oldest.id}`);
  assert.equal(restored.mutated, true);
  assert.equal(text(), historyText(first));
  assert.deepEqual(circuit.tags, ['ota']);
  const after = historyEntries(circuit.history, text());
  assert.ok(after.some((entry) => entry.text === replaced));
  assert.equal(after.length, 2);

  assert.throws(() => runCommand(circuit, 'history restore nope'), /no history entry "nope"/);
  assert.throws(() => runCommand(circuit, `history unpin ${oldest.id}`), /is no checkpoint/);
  assert.throws(() => runCommand(circuit, 'history bogus x'), /no history entry|usage: history/);
  assert.throws(() => runCommand(circuit, 'history pin'), /usage: history/);
  // A history that fits no drawing is refused, never guessed at.
  circuit.history = { base: 'x', entries: [] };
  assert.throws(() => runCommand(circuit, 'history'), /does not agree with this drawing/);
  // No history: nothing listed.
  circuit.history = null;
  assert.equal(runCommand(circuit, 'history list').text, '(no save points)');
});
