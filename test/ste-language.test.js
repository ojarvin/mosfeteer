import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

// The program's text follows ASD-STE100, as the guides do (guides.test.js):
// the comments, the messages, the tooltips, and the HTML. This test checks
// the words. A word in backticks, a flag (--every), a property (.every),
// and a name followed by "(", ":", or "=" are code, not text.
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const NOT_STE = ['since', 'may', 'might', 'should', 'would', 'could', 'while', 'whilst', 'thus', 'hence', 'once', 'every', 'caret', 'via', 'e.g.', 'i.e.', 'etc.'];
const WORD = new RegExp(`(?<![\\w.\\-$\`'"])(${NOT_STE.map((w) => w.replace(/\./g, '\\.')).join('|')})(?![\\w(\`:=]|\\s*[:=(?}])`, 'i');
const SKIP = /[\\/](fonts|examples)$/;

function sourceFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) { if (!SKIP.test(path)) sourceFiles(path, out); }
    else if (/\.(js|mjs|html|css)$/.test(name)) out.push(path);
  }
  return out;
}

/** The text of a line: its comment, or the quoted text in it that has a
 *  space (a sentence, not a key). Text in backticks inside it is code. */
function textOf(line, inBlock) {
  const t = line.trim();
  if (inBlock || /^(\/\*|\*|<!--)/.test(t)) return [t];
  const parts = [];
  const comment = line.search(/(^|[^:'"\\])\/\/ /);
  let code = line;
  if (comment >= 0) {
    const at = line.indexOf('//', comment);
    if (((line.slice(0, at).match(/['"`]/g) || []).length % 2) === 0) { parts.push(line.slice(at)); code = line.slice(0, at); }
  }
  for (const match of code.matchAll(/(["'])((?:\\.|(?!\1).)*? (?:\\.|(?!\1).)*?)\1/g)) parts.push(match[2]);
  return parts;
}

test('the comments, messages, and tooltips use ASD-STE100 words', () => {
  const found = [];
  for (const file of [...sourceFiles(join(ROOT, 'src')), join(ROOT, 'launch.mjs')]) {
    let inBlock = false;
    readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      if (line.length > 400) return;
      const t = line.trim();
      const block = inBlock;
      if (/^(\/\*|<!--)/.test(t) && !/\*\/|-->/.test(t)) inBlock = true;
      else if (inBlock && /\*\/|-->/.test(t)) inBlock = false;
      for (const text of textOf(line, block)) {
        const match = text.replace(/`[^`]*`/g, '').match(WORD);
        if (match) found.push(`${file.slice(ROOT.length)}:${i + 1}: "${match[1]}" in ${t.slice(0, 120)}`);
      }
    });
  }
  assert.deepEqual(found, [], found.join('\n'));
});
