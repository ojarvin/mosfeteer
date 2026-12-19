import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { touchHint, touchMessage, withoutShortcut } from '../src/web/touch-text.js';

test('a hint keeps what a finger can do, in taps, and loses the parts that name a key', () => {
  for (const [hint, shown] of [
    ['ALIGN: click an edge or point of another object · Esc picks again', 'ALIGN: tap an edge or point of another object'],
    ['ARROW: click intermediate points; Enter ends at the cursor', 'ARROW: tap intermediate points; tap Finish to end at the cursor'],
    ['RENAME: type the new name · Enter renames the file · Esc keeps the old name', 'RENAME: type the new name · Return renames the file'],
    ['BEATS: pick a beat first — Alt+→ steps into them', 'BEATS: pick a beat first'],
    ['LINK: no part links to a design yet · right-click a part → Link to design', 'LINK: no part links to a design yet · double-tap a part → Link to design'],
    ['this net has no label to edit; l places one to name it', 'this net has no label to edit'],
    ['a line keeps at least two points — Escape, then Delete removes the whole line', 'a line keeps at least two points'],
    ['Drag to move · Double-click to open · / to search · F to see all · ? for all keys', 'Drag to move · Double-tap to open'],
    ['Space: select parts to add wire stubs to their unconnected terminals', ''],
    ['nothing selected to delete', 'nothing selected to delete'],
  ]) assert.equal(touchHint(hint), shown);
});

test('a message keeps its sentences, its names, and its units', () => {
  assert.equal(touchMessage('Added 3 documents to the document list. Press Shift+Backspace to see them in the Atlas.'), 'Added 3 documents to the document list.');
  assert.equal(touchMessage('Imported "a". Save (Ctrl/Cmd+S) to keep it.'), 'Imported "a". Save to keep it.');
  assert.equal(touchMessage('Enter a document name. Names cannot start with ".".'), 'Enter a document name. Names cannot start with ".".');
  assert.equal(touchMessage('There are no beats to present. Press + to add a beat.'), 'There are no beats to present. Tap + to add a beat.');
  assert.equal(touchMessage('M1 (nmos) on R1.a, 3 dB (V/V)'), 'M1 (nmos) on R1.a, 3 dB (V/V)');
  assert.equal(withoutShortcut('Find (/ or Ctrl/Cmd+F)'), 'Find');
  assert.equal(withoutShortcut('Rotate (r)'), 'Rotate');
  assert.equal(withoutShortcut('Loop gain (dB)'), 'Loop gain (dB)');
});

test('no hint of the editor names a key or a click to a finger', () => {
  const dir = new URL('../src/web/', import.meta.url);
  const left = [];
  let count = 0;
  for (const name of readdirSync(dir).filter((file) => file.endsWith('.js'))) {
    for (const [, call] of readFileSync(new URL(name, dir), 'utf8').matchAll(/hintLine\((.*)\);/g)) {
      for (const [, quoted, template] of call.matchAll(/'((?:[^'\\]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g)) {
        count += 1;
        const shown = touchHint((quoted ?? template).replace(/\$\{[^}]*\}/g, 'M1'));
        if (/\b(?:[Cc]lick|Esc|Escape|Enter|Alt|Shift|Ctrl|Backspace|Tab)\b/.test(shown)) left.push(shown);
      }
    }
  }
  assert.ok(count > 60);
  assert.deepEqual(left, []);
});

test('no hint in a window names a key or a click to a finger', () => {
  const dir = new URL('../src/web/', import.meta.url);
  const left = [];
  let count = 0;
  for (const name of readdirSync(dir).filter((file) => file.endsWith('.js'))) {
    const source = readFileSync(new URL(name, dir), 'utf8');
    for (const [, wrapped, text] of source.matchAll(/class: '[^'\n]*(?:hint|empty)[^'\n]*'[^\n]*?text: (inputText\()?'((?:[^'\\\n]|\\.)*)'/g)) {
      count += 1;
      const shown = wrapped ? touchMessage(text) : text;
      if (/\b(?:[Cc]lick|Esc|Enter|Alt|Shift|Ctrl|[Ww]heel|[Aa]rrow keys|[Rr]ight-drag)\b/.test(shown)) left.push(`${name}: ${shown}`);
    }
  }
  assert.ok(count > 30);
  assert.deepEqual(left, []);
  assert.match(touchMessage('Right-drag to zoom to a box. Use the wheel to zoom. Double-click to see all.'), /^Pinch to zoom\. Double-tap to see all\.$/);
});
