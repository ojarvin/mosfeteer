import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync, deflateSync } from 'node:zlib';
import { imagePdf } from '../src/core/image-pdf.js';
import { pageBreaks } from '../src/core/page-breaks.js';

test('a PDF of pictures: each object is where its table says', () => {
  const rgb = Uint8Array.from([255, 0, 0, 0, 255, 0]);
  const page = { width: 2, height: 1, data: deflateSync(rgb), widthPt: 100, heightPt: 50 };
  const bytes = imagePdf([page, page]);
  const text = Buffer.from(bytes).toString('latin1');
  const xref = Number(text.match(/startxref\n(\d+)/)[1]);
  assert.equal(text.slice(xref, xref + 4), 'xref');
  const offsets = [...text.slice(xref).matchAll(/^(\d{10}) 00000 n/gm)].map((match) => Number(match[1]));
  assert.equal(offsets.length, 8);
  offsets.forEach((offset, index) => assert.ok(text.slice(offset).startsWith(`${index + 1} 0 obj`)));
  const start = text.indexOf('stream\n', text.indexOf('/Subtype /Image')) + 7;
  assert.deepEqual([...inflateSync(Buffer.from(bytes.slice(start, start + page.data.length)))], [...rgb]);
  assert.throws(() => imagePdf([]), /at least one page/);
});

test('a page ends between lines, and what belongs together stays together', () => {
  const lines = Array.from({ length: 10 }, (_, i) => ({ top: i * 20, bottom: i * 20 + 18 }));
  const tops = (options) => pageBreaks({ end: 198, height: 70, lines, ...options }).map(({ top }) => top);
  assert.deepEqual(tops(), [0, 60, 120, 180]);
  // A heading stays with the line after it.
  assert.deepEqual(tops({ groups: [{ top: 40, bottom: 75 }] }), [0, 40, 100, 160]);
  // A group taller than a page is cut between its lines.
  assert.deepEqual(tops({ groups: [{ top: 0, bottom: 198 }] }), [0, 60, 120, 180]);
  // A picture taller than a page is cut at the page.
  const tall = pageBreaks({ end: 200, height: 70, lines: [{ top: 0, bottom: 200 }] });
  assert.deepEqual(tall, [{ top: 0, bottom: 70 }, { top: 70, bottom: 140 }, { top: 140, bottom: 200 }]);
  assert.deepEqual(pageBreaks({ end: 0, height: 70, lines: [] }), [{ top: 0, bottom: 0 }]);
  // No page is taller than the paper, and the pages leave nothing out.
  let seed = 3;
  const random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  for (let round = 0; round < 300; round += 1) {
    const some = [];
    let y = 0;
    while (y < 900) { y += random() * 30; const h = 5 + random() * 90; some.push({ top: y, bottom: y + h }); y += h; }
    const groups = some.filter(() => random() < 0.2).map((s) => ({ top: s.top, bottom: s.bottom + random() * 200 }));
    const pages = pageBreaks({ end: y, height: 150, lines: some, groups });
    pages.forEach(({ top, bottom }, i) => {
      assert.ok(bottom - top <= 150.001 && bottom > top);
      const next = pages[i + 1]?.top ?? y;
      assert.ok(next >= bottom && !some.some((s) => s.top < next - 0.02 && s.bottom > bottom + 0.02), 'only white space is between pages');
    });
  }
});
