import test from 'node:test';
import assert from 'node:assert/strict';
import { stripScript, stripStyles } from '../scripts/strip_source.mjs';

test('comments, indentation, and empty lines go; the line breaks stay', () => {
  assert.equal(stripScript('/** What it does. */\nfunction f(a) {\n  // why\n  return a; // here\n\n}\n'), 'function f(a) {\nreturn a;\n}');
  assert.equal(stripScript('let a/* x */= 1;\nreturn/* a\nb */a'), 'let a = 1;\nreturn\na');
});

test('strings, templates, and regular expressions keep each character', () => {
  for (const source of [
    `const a = 'http://x  /* y */';`,
    'const b = `  a // b\n   ${f({ c: `  //  ${d} ` })}  /* e */`;',
    'const c = /[/*]  \\/\\/ "/g;',
    `x.replace(/'/g, "\\"//");`,
    `if (ok) /  "/.test(s);`,
    `return /  '/.exec(s);`,
    `const d = a / b; const e = "  //";`,
    `const f = (a + b) / 2; const g = '  / ';`,
    `const h = list[0] / 2; const i = "  /";`,
    `n++ / 2; const j = "  /";`,
    `const k = p.of / 2, l = "  /";`,
  ]) assert.equal(stripScript(source), source);
});

test('a stylesheet keeps its strings', () => {
  assert.equal(stripStyles('/* a */\n.b {\n  content: "/* c */  d";\n}\n\n'), '.b {\ncontent: "/* c */  d";\n}\n');
});
