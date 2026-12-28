import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ANALYSIS_OPTION_DEFAULTS,
  analysisNoiseRequest,
  analysisOptionDefaults,
  annotationAssumptions,
  normalizeAnalysisOptions,
  readAnalysisFormState,
} from '../src/core/analysis/options.js';

test('defaults select the concise textbook presentation', () => {
  assert.deepEqual(analysisOptionDefaults(), {
    neglectBodyEffect: true,
    neglectChannelLengthModulation: false,
    millerApproximation: true,
    parasitics: false,
    highIntrinsicGain: true,
    dominantPole: true,
    timeConstants: false,
    nameSubexpressions: true,
    transferFunctions: ['Av'],
    noiseThermal: false,
    noiseFlicker: false,
    noiseOutput: false,
    noiseSources: null,
  });
  assert.notEqual(analysisOptionDefaults(), ANALYSIS_OPTION_DEFAULTS);
});

/** The defaults with the options of a case. */
const optionsWith = (changes) => ({ ...analysisOptionDefaults(), ...changes });

test('normalization keeps the canonical options and device regions, flat or in a form', () => {
  for (const [name, given, changes] of [
    ['unknown names and other settings of a device are left out', {
      neglectBodyEffect: false, highIntrinsicGain: false, ignoreBodyEffect: true, millerApproximation: false, cascodeReduction: true, dcOnly: true, context: 'obsolete',
      devices: { M1: { model: 'triode', highIntrinsicGain: false } },
      deviceRegions: { M2: { region: 'triode' }, M3: { region: 'saturation' } },
    }, { neglectBodyEffect: false, highIntrinsicGain: false, millerApproximation: false, deviceRegions: { M2: { region: 'triode' } } }],
    ['channel-length omission supersedes high intrinsic gain', { highIntrinsicGain: true, neglectChannelLengthModulation: true },
      { highIntrinsicGain: false, neglectChannelLengthModulation: true }],
    ['a form holds them under options', { options: { neglectBodyEffect: false, deviceRegions: { M1: { region: 'triode' } }, millerApproximation: true } },
      { neglectBodyEffect: false, deviceRegions: { M1: { region: 'triode' } } }],
  ]) assert.deepEqual(normalizeAnalysisOptions(given), optionsWith(changes), name);
});

test('a saved form reads back normalized, its canonical fields only', () => {
  const saved = {
    input: ' N1 ',
    output: 'N2',
    acGrounds: 'VBN, VCASCN, VBN',
    deviceRegions: new Map([['M1', { region: 'triode', ignored: 'metadata' }], ['M2', { region: 'saturation' }]]),
    options: { neglectBodyEffect: false, dominantPole: true, ignoreRo: true },
    approximationOptions: { ignoreRo: true },
  };
  const before = structuredClone(saved);
  const state = readAnalysisFormState(saved);
  assert.deepEqual(saved, before);
  assert.deepEqual(state, {
    input: 'N1',
    output: 'N2',
    acGrounds: 'VBN VCASCN',
    deviceRegions: { M1: { region: 'triode' } },
    options: optionsWith({ neglectBodyEffect: false }),
    annotationExcluded: [],
    collapsedGroups: [],
  });
});

test('transfer functions keep a known subset in report order, empty included', () => {
  assert.deepEqual(normalizeAnalysisOptions({ transferFunctions: ['Ai', 'bogus', 'Zm'] }).transferFunctions, ['Zm', 'Ai']);
  assert.deepEqual(normalizeAnalysisOptions({ options: { transferFunctions: [] } }).transferFunctions, []);
  assert.deepEqual(normalizeAnalysisOptions({ transferFunctions: 'Gm' }).transferFunctions, ['Av']);
  const state = readAnalysisFormState({ options: { transferFunctions: ['Gm', 'Av'] } });
  assert.deepEqual(state.options.transferFunctions, ['Av', 'Gm']);
  assert.deepEqual(readAnalysisFormState({}).options.transferFunctions, ['Av']);
});

test('noise options persist their source list and build the engine request', () => {
  const options = normalizeAnalysisOptions({ noiseThermal: true, noiseSources: ['M1', ' RD ', 'M1'] });
  assert.equal(options.noiseThermal, true);
  assert.equal(options.noiseFlicker, false);
  // Only the input-referred densities unless the output ones are asked for.
  assert.equal(options.noiseOutput, false);
  assert.deepEqual(options.noiseSources, ['M1', 'RD']);
  assert.deepEqual(analysisNoiseRequest(options), { thermal: true, flicker: false, output: false, sources: ['M1', 'RD'] });
  assert.equal(analysisNoiseRequest({ ...options, noiseOutput: true }).output, true);
  assert.equal(analysisNoiseRequest(analysisOptionDefaults()), undefined);
  const state = readAnalysisFormState({ options: { noiseFlicker: true, noiseSources: ['M2'] } });
  assert.equal(state.options.noiseFlicker, true);
  assert.deepEqual(state.options.noiseSources, ['M2']);
  assert.equal(readAnalysisFormState({ options: { noiseSources: null } }).options.noiseSources, null);
});

test('result-panel choices persist as clean string lists', () => {
  const state = readAnalysisFormState({ annotationExcluded: ['DC voltage gain', ' ', 'DC voltage gain'], collapsedGroups: 'noise' });
  assert.deepEqual(state.annotationExcluded, ['DC voltage gain']);
  assert.deepEqual(state.collapsedGroups, []);
});

test('an annotated analysis lists the approximations it made, as TeX', () => {
  assert.deepEqual(annotationAssumptions({
    analysisOptions: { highIntrinsicGain: true, neglectChannelLengthModulation: true, neglectBodyEffect: true, dominantPoleApplied: true },
  }), ['g_{m}r_{o} \\gg 1', 'r_{o} = \\infty', 'g_{mb} = 0', '\\text{Dominant-pole approximation}']);
  assert.deepEqual(annotationAssumptions({ analysisOptions: {} }), []);
  assert.deepEqual(annotationAssumptions({ analysisOptions: {}, assumptions: ['Miller approximation (M1)', 'other'] }), ['\\text{Miller approximation (M1)}']);
});
