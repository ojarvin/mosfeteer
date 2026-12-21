/** The PDF of pictures (the app on a phone's Home Screen): each page holds
 *  its own part of the report, nothing is lost or shown twice, and each
 *  part fits its page. */

import { describe, before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { start, browserSkip } from './harness.js';
import { amplifier } from './fixtures.js';

describe('PDF of pictures', { skip: browserSkip() }, () => {
  let h;
  before(async () => { h = await start({ docs: { amp: amplifier() } }); });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });

  test('a long report with math: the pages divide its text, and each page fits', async () => {
    await h.open('amp');
    const para = 'The edge case $I_{BIAS} R_1 = V_{OV}$ (with $\\Delta V_{TH3} = 0$) gives $R_1 = V_{OV}/I_{BIAS} = 2/g_{m1}$. '
      + 'A larger $R_1$ raises $V_{DS1}$ and $V_{DS2}$ by the same amount. This is about $2V_{OV}$ plus the margin, and $V_{OV} \\propto \\sqrt{I_{BIAS}}$.';
    const blocks = Array.from({ length: 40 }, (_, i) => (i % 4 === 2 ? '$$V_{OUT,min} = \\frac{2 I_{D}}{\\mu C_{ox} W/L}$$'
      : i % 5 === 3 ? '1. Choose $I_{BIAS}$ and the size.\n2. Add the shift $\\Delta V_{TH3}$.\n3. Divide by the current.' : para));
    const notes = ['# Bias', '', ...blocks.flatMap((block) => [block, ''])].join('\n');
    const result = await h.evaluate(`Promise.all([${h.module('picture-pdf.js')}, import('../core/report.js'), import('../core/page-guide.js'), ${h.module('drawing-export.js')}, ${h.module('editor-state.js')}]).then(async ([pdf, report, guide, fonts, { editor }]) => {
      editor.circuit.notes = ${JSON.stringify(notes)};
      const fontCss = (await fonts.embeddedMathFontFace()) + (await fonts.embeddedReportFontFaces());
      const { html } = report.buildReport(editor.circuit, { name: 'amp', fontCss });
      const page = report.reportPage(guide.normalizePageGuide('a4'));
      const svgs = await pdf.reportPages(html, page);
      const text = (node) => node.textContent.replace(/[\\s\\u2010]/g, '');
      const bodies = svgs.map((svg) => new DOMParser().parseFromString(svg, 'image/svg+xml').getElementsByTagNameNS('http://www.w3.org/1999/xhtml', 'body')[0]);
      // Each page, laid out alone at the width of the text.
      const heights = [];
      for (const [index, svg] of svgs.entries()) {
        const frame = document.createElement('iframe');
        Object.assign(frame.style, { position: 'fixed', left: '-10000px', width: page.textWidthPt * 4 / 3 + 'px', height: '600px' });
        const styles = svg.match(/<style[^]*?<\\/style>/)[0];
        await new Promise((resolve) => {
          frame.addEventListener('load', resolve, { once: true });
          frame.srcdoc = '<!doctype html><html lang="en"><head>' + styles + '</head>' + new XMLSerializer().serializeToString(bodies[index]) + '</html>';
          document.body.append(frame);
        });
        await Promise.all([...frame.contentDocument.fonts].map((face) => face.load().catch(() => {})));
        heights.push(frame.contentDocument.body.getBoundingClientRect().height);
        frame.remove();
      }
      return {
        whole: text(new DOMParser().parseFromString(html, 'text/html').body),
        pages: bodies.map(text),
        heights,
        room: page.textHeightPt * 4 / 3,
        sizes: svgs.map((svg) => svg.length),
      };
    })`);
    assert.ok(result.pages.length >= 3, `${result.pages.length} pages`);
    // Nothing is lost, and nothing is on two pages.
    assert.equal(result.pages.join(''), result.whole);
    result.heights.forEach((height, index) => assert.ok(height <= result.room + 1, `page ${index + 1}: ${height} > ${result.room}`));
  });

  test('a table caption stays with its table, in a browser that reads no break style', async () => {
    await h.open('amp');
    const bad = await h.evaluate(`Promise.all([${h.module('picture-pdf.js')}, import('../core/report.js'), import('../core/page-guide.js'), ${h.module('drawing-export.js')}, ${h.module('editor-state.js')}]).then(async ([pdf, report, guide, fonts, { editor }]) => {
      const fontCss = (await fonts.embeddedMathFontFace()) + (await fonts.embeddedReportFontFaces());
      const table = ['| Corner | Gain |', '| --- | --: |', '| TT | 0.5 |', '| FF | 0.4 |', '| SS | 0.3 |', '| R0 | 0.0 |', '| R1 | 0.1 |', '| R2 | 0.2 |', '| R3 | 0.3 |', 'Table: Gain at the corners.'].join('\\n');
      const found = [];
      // The table moves down the page, a line at a time, past the end of the first page.
      for (let lines = 34; lines <= 40; lines += 1) {
        editor.circuit.notes = '# Bias\\n\\n' + Array.from({ length: lines }, () => 'A short paragraph of the notes that fills one line or two of the page.\\n').join('\\n') + '\\n' + table + '\\n\\nAfter.';
        // The page styles, but with no rule that keeps the caption with its table.
        const { html } = report.buildReport(editor.circuit, { name: 'amp', fontCss });
        const svgs = await pdf.reportPages(html.replace(/(page-)?break-after: avoid;/g, ''), report.reportPage(guide.normalizePageGuide('a4')));
        svgs.forEach((svg, page) => {
          const body = new DOMParser().parseFromString(svg, 'image/svg+xml').getElementsByTagNameNS('http://www.w3.org/1999/xhtml', 'body')[0];
          const last = body.lastElementChild;
          if (last?.matches('figure') && last.querySelector('figcaption') && !last.querySelector('table')) found.push([lines, page]);
        });
      }
      return found;
    })`);
    assert.deepEqual(bad, []);
  });

  test('a caption of many lines is never cut, with its table or without', async () => {
    await h.open('amp');
    const bad = await h.evaluate(`Promise.all([${h.module('picture-pdf.js')}, import('../core/report.js'), import('../core/page-guide.js'), ${h.module('drawing-export.js')}, ${h.module('editor-state.js')}]).then(async ([pdf, report, guide, fonts, { editor }]) => {
      const fontCss = (await fonts.embeddedMathFontFace()) + (await fonts.embeddedReportFontFaces());
      const caption = 'Table: ' + Array.from({ length: 5 }, () => 'The gain at each corner of the process, with the supply and the temperature that the corner sets.').join(' ');
      const table = ['| Corner | Gain |', '| --- | --: |', '| TT | 0.5 |', '| FF | 0.4 |', caption].join('\\n');
      const found = [];
      for (let lines = 30; lines <= 42; lines += 1) {
        editor.circuit.notes = '# Bias\\n\\n' + Array.from({ length: lines }, () => 'A short paragraph of the notes that fills one line or two of the page.\\n').join('\\n') + '\\n' + table + '\\n\\nAfter.';
        const { html } = report.buildReport(editor.circuit, { name: 'amp', fontCss });
        // With the styles, and with none that keep a block whole.
        for (const text of [html, html.replace(/(page-)?break-(after|inside): avoid;/g, '')]) {
          const svgs = await pdf.reportPages(text, report.reportPage(guide.normalizePageGuide('a4')));
          svgs.forEach((svg, page) => {
            const body = new DOMParser().parseFromString(svg, 'image/svg+xml').getElementsByTagNameNS('http://www.w3.org/1999/xhtml', 'body')[0];
            const first = body.querySelector('figcaption');
            const last = body.lastElementChild;
            // A page that holds a caption holds all of it and the table.
            const whole = [...body.querySelectorAll('figcaption')].every((c) => c.textContent.includes('process, with the supply') && (c.textContent.match(/The gain at each corner/g) || []).length === 5 && c.parentElement.querySelector('table'));
            if (first && !whole) found.push([lines, page]);
            if (last?.matches('figure') && !last.querySelector('table') && last.querySelector('figcaption')) found.push([lines, page, 'last']);
          });
        }
      }
      return found;
    })`);
    assert.deepEqual(bad, []);
  });
});
