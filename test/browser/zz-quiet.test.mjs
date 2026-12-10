import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { start } from './harness.js';
const big = JSON.parse(readFileSync('/home/okko/Documents/Mosfeteer diagrams/monticelli-opamp-buffer.json', 'utf8'));
test('quiet', async () => {
  const h = await start({ docs: { big }, width: 1600, height: 1000 });
  try {
    await h.open('big');
    await h.settle();
    console.log(await h.evaluate(`(async () => {
      const frame = () => new Promise((d) => requestAnimationFrame(() => setTimeout(d, 0)));
      const force = () => { const a = performance.now(); document.body.getBoundingClientRect(); return +(performance.now() - a).toFixed(1); };
      const r = [];
      for (let i = 0; i < 6; i++) { await frame(); document.documentElement.toggleAttribute('data-chrome-quiet'); r.push(force()); }
      return JSON.stringify(r);
    })()`));
  } finally { await h.stop(); }
});
