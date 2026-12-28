/** The grouper (group.js) keeps each value: every row of the corpus, grouped,
 *  equals the row as solved at random positive values of its symbols and s. */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../src/core/model.js';
import { runCommand } from '../src/core/commands.js';
import { analyzeSmallSignalV2 } from '../src/core/analysis/engine.js';
import { adaptCombinedReport } from '../src/core/analysis/report-adapter.js';
import { groupForDisplay } from '../src/core/analysis/group.js';
import { buildSmallSignalGolden, smallSignalGoldenCorpus } from './fixtures/small-signal-golden.js';

/** A value in floating point; a symbol's number comes from `at`. */
function evaluate(node, at) {
  switch (node?.kind) {
    case 'number': return Number(node.numerator) / Number(node.denominator);
    case 'symbol': return at(node.name);
    case 'add': return node.terms.reduce((sum, term) => sum + evaluate(term, at), 0);
    case 'multiply': return node.factors.reduce((product, factor) => product * evaluate(factor, at), 1);
    case 'power': return evaluate(node.base, at) ** node.exponent;
    case 'rational': return evaluate(node.numerator, at) / evaluate(node.denominator, at);
    default: return NaN;
  }
}

/** Deterministic values in [0.5, 3), one per name and seed. */
function valuesFor(seed) {
  const cache = new Map();
  return (name) => {
    if (!cache.has(name)) {
      let h = seed * 2654435761;
      for (const ch of name) h = Math.imul(h ^ ch.charCodeAt(0), 2246822519) >>> 0;
      cache.set(name, 0.5 + (h % 10000) / 4000);
    }
    return cache.get(name);
  };
}

function twoStage() {
  const circuit = new Circuit();
  for (const line of ['add nmos M1 --at 0 0', 'add resistor R1 --at 0 -200 --rot 90', 'add nmos M2 --at 600 0', 'add resistor R2 --at 600 -200 --rot 90',
    'add resistor RM --at 280 -400', 'add capacitor CM --at 440 -400', 'add capacitor CL --at 800 160 --rot 90', 'add supply VDD --at 300 -480', 'add ground GND --at 300 320',
    'add input VIN --at -280 0', 'add output VOUT --at 960 -80',
    'connect VIN.p M1.g', 'connect M1.d R1.b M2.g RM.a --name V_{X}', 'connect RM.b CM.a', 'connect M2.d R2.b CM.b CL.a VOUT.p', 'connect M1.s M2.s CL.b GND.gnd', 'connect R1.a R2.a VDD.p']) runCommand(circuit, line);
  return circuit;
}

/** Every value a report shows: its rows' expressions and its stages'. */
function shownValues(report) {
  const gui = adaptCombinedReport(report);
  const values = gui.equationEntries.flatMap(({ result }) => result.expressions || (result.expression ? [result.expression] : []));
  for (const stage of report.stages || []) values.push(stage.impedance, stage.gain, ...(stage.branches || []), ...(stage.splitPoles || []));
  for (const root of [...(report.poles || []), ...(report.zeros || [])]) if (root.root?.kind) values.push(root.root);
  return values.filter((value) => value && typeof value === 'object');
}

test('each grouped value equals the value as solved', () => {
  const reports = [];
  for (const fixture of smallSignalGoldenCorpus) {
    reports.push(analyzeSmallSignalV2(buildSmallSignalGolden(fixture.id), { input: 'VIN.p', output: 'VOUT.p' }));
  }
  reports.push(analyzeSmallSignalV2(twoStage(), { input: 'VIN', output: 'VOUT' }));
  reports.push(analyzeSmallSignalV2(twoStage(), { input: 'VIN', output: 'VOUT', highIntrinsicGain: false }));
  let grouped = 0;
  for (const report of reports.filter((r) => r.ok)) {
    for (const value of shownValues(report)) {
      const shown = groupForDisplay(value).value;
      if (shown === value) continue;
      grouped += 1;
      for (const seed of [1, 2, 3]) {
        const at = valuesFor(seed);
        const before = evaluate(value, at);
        const after = evaluate(shown, at);
        assert.ok(Number.isFinite(before), 'the solved value evaluates');
        assert.ok(Math.abs(after - before) <= 1e-9 * Math.max(1, Math.abs(before)), `grouped ${after} against solved ${before}`);
      }
    }
  }
  assert.ok(grouped > 30, `expected many grouped values, got ${grouped}`);
});
