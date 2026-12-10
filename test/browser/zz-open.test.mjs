import { test } from 'node:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { start } from './harness.js';
const dir = '/home/okko/Documents/Mosfeteer diagrams/';
const big = JSON.parse(readFileSync(dir + 'monticelli-opamp-buffer.json', 'utf8'));
const sf = JSON.parse(readFileSync(dir + 'sf-ciff4-bp-dt.json', 'utf8'));
test('open', async () => {
  const h = await start({ docs: { big, sf }, width: 1600, height: 1000 });
  try {
    await h.open('sf');
    await h.settle();
    for (let i = 0; i < 3; i++) {
      await h.send('Profiler.enable'); await h.send('Profiler.setSamplingInterval', { interval: 100 }); await h.send('Profiler.start');
      const t = Date.now();
      await h.open(i % 2 ? 'sf' : 'big');
      await h.settle();
      const ms = Date.now() - t;
      const { profile } = await h.send('Profiler.stop');
      writeFileSync('/tmp/claude-1000/s/095817692162/scratchpad/open' + i + '.cpuprofile', JSON.stringify(profile));
      console.log('open', i % 2 ? 'sf' : 'big', ms, 'ms');
    }
  } finally { await h.stop(); }
});
