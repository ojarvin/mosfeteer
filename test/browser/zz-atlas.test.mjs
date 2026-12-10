import { test } from 'node:test';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { start } from './harness.js';
const dir = '/home/okko/Documents/Mosfeteer diagrams/';
const docs = {};
for (const f of readdirSync(dir).filter((f) => f.endsWith('.json')).slice(0, 12)) docs[f.replace(/\.json$/, '').replace(/[^\w-]/g, '_')] = JSON.parse(readFileSync(dir + f, 'utf8'));
test('atlas', async () => {
  const h = await start({ docs, width: 1600, height: 1000 });
  try {
    await h.open(Object.keys(docs)[0]);
    await h.settle();
    await h.send('Profiler.enable'); await h.send('Profiler.setSamplingInterval', { interval: 200 }); await h.send('Profiler.start');
    const t = Date.now();
    await h.evaluate(`${h.module('atlas.js')}.then((m) => (m.openAtlas || m.showAtlas)?.())`);
    await h.until(`!document.getElementById('atlas')?.hidden`, 20000);
    await h.settle();
    const opened = Date.now() - t;
    await h.passTime(3000);
    await h.settle();
    const { profile } = await h.send('Profiler.stop');
    writeFileSync('/tmp/claude-1000/s/095817692162/scratchpad/atlas.cpuprofile', JSON.stringify(profile));
    console.log('atlas open', opened, 'ms; total', Date.now() - t);
  } finally { await h.stop(); }
});
