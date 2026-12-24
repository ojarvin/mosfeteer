import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../src/core/model.js';
import { runCommand } from '../src/core/commands.js';
import { removeTimingDiagram } from '../src/core/timing-diagram.js';
import { analyzeSwitchedCap, switchedCapNoiseFigures, switchedCapPhases } from '../src/core/analysis/switched-cap.js';
import { integer, rationalAt, substituteRational } from '../src/core/analysis/rational.js';
import { responseCurve, transferTex } from '../src/core/analysis/signal-flow.js';

/**
 * The stray-insensitive SC integrator: in φ1 S1 samples V_IN onto CS while
 * S3 grounds CS's other plate; in φ2 S2 grounds CS's input plate and S4
 * dumps its charge into U1's virtual ground, where CF integrates it.
 * `inverting`: CS's right plate goes to the virtual ground in φ1 and to
 * ground in φ2 instead -- the inverting integrator.
 */
function integrator({ inverting = false, extra = [], timing = true } = {}) {
  const circuit = new Circuit();
  const p1 = '"$\\varphi_1$"';
  const p2 = '"$\\varphi_2$"';
  const lines = [
    'add input VIN --at -1400 0', 'add output VOUT --at 600 0',
    `add switch_open S1 --at -1200 0 --value ${p1}`,
    'add capacitor CS --at -800 0',
    `add switch_open S2 --at -1000 400 --value ${p2}`,
    `add switch_open S3 --at -600 400 --value ${inverting ? p2 : p1}`,
    `add switch_open S4 --at -400 0 --value ${inverting ? p1 : p2}`,
    'add opamp U1 --at 0 0', 'add capacitor CF --at 0 -400',
    'add ground G1 --at -1000 800', 'add ground G2 --at -600 800', 'add ground G3 --at -400 400',
    'connect VIN.p S1.a', 'connect S1.b CS.a', 'connect CS.a S2.a', 'connect S2.b G1.gnd',
    'connect CS.b S3.a', 'connect S3.b G2.gnd', 'connect CS.b S4.a', 'connect S4.b U1.im',
    'connect U1.ip G3.gnd', 'connect CF.a U1.im', 'connect CF.b U1.o', 'connect U1.o VOUT.p',
    ...extra,
  ];
  for (const line of lines) runCommand(circuit, line);
  if (timing) runCommand(circuit, 'timing 1=10 2=01');
  return circuit;
}

test('the clock\'s states come from the timing diagram, each with the switches closed in it', () => {
  const phases = switchedCapPhases(integrator());
  assert.equal(phases.ok, true, phases.error);
  assert.equal(phases.source, 'timing');
  assert.deepEqual(phases.states.map((state) => [...state.closed].sort()), [['S1', 'S3'], ['S2', 'S4']]);
});

test('the stray-insensitive integrator: (CS/CF) z^-1 / (1 - z^-1) read at the end of φ1, without the delay at φ2', () => {
  const circuit = integrator();
  const atPhi1 = analyzeSwitchedCap(circuit, { readout: 0 });
  assert.equal(atPhi1.ok, true, atPhi1.error);
  assert.equal(atPhi1.variable, 'z');
  assert.equal(atPhi1.tex, '\\frac{\\frac{C_{S}}{C_{F}} z^{-1}}{1 - z^{-1}}');
  // By default it is read at the end of the last state (φ2): no delay.
  const atPhi2 = analyzeSwitchedCap(circuit);
  assert.equal(atPhi2.readout, 1);
  assert.equal(atPhi2.tex, '\\frac{\\frac{C_{S}}{C_{F}}}{1 - z^{-1}}');
  // In numbers: at z = -1 (half the sample rate), CS = 2, CF = 1:
  // 2 z^-1 / (1 - z^-1) = -2 / 2 = -1.
  const numbered = substituteRational(atPhi1.value, new Map([['CS', integer(2)], ['CF', integer(1)]]));
  const at = rationalAt(numbered, integer(-1));
  assert.equal(at.numerator, -1n);
  assert.equal(at.denominator, 1n);
});

test('the inverting integrator: -(CS/CF) / (1 - z^-1) read at the end of φ1', () => {
  const result = analyzeSwitchedCap(integrator({ inverting: true }), { readout: 0 });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.tex, '\\frac{-\\frac{C_{S}}{C_{F}}}{1 - z^{-1}}');
});

test('without a timing diagram, the beats give the phases', () => {
  const circuit = integrator();
  runCommand(circuit, 'beat phases --replace');
  removeTimingDiagram(circuit);
  const result = analyzeSwitchedCap(circuit, { readout: 0 });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.source, 'beats');
  assert.equal(result.tex, '\\frac{\\frac{C_{S}}{C_{F}} z^{-1}}{1 - z^{-1}}');
});

test('what it cannot analyze it refuses, saying why', () => {
  // No clock at all.
  const unclocked = analyzeSwitchedCap(integrator({ timing: false }));
  assert.equal(unclocked.code, 'no-phases');
  // A resistor is no part of an SC circuit.
  const resistor = analyzeSwitchedCap(integrator({ extra: ['add resistor R1 --at 400 800'] }));
  assert.equal(resistor.code, 'unsupported-part');
  assert.match(resistor.error, /R1/);
  // An op-amp with no feedback has no definite output.
  const open = integrator({ extra: ['rm CF'] });
  const openResult = analyzeSwitchedCap(open);
  assert.equal(openResult.ok, false);
  assert.match(openResult.error, /no definite solution|feedback/);
  // A state that names no output to read.
  assert.equal(analyzeSwitchedCap(integrator(), { readout: 'φ9' }).code, 'readout');
});

/** The integrator twice, about a fully differential op-amp: V_INP's half
 *  into U1's im (out at op), V_INM's into ip (out at om). */
function differentialIntegrator() {
  const circuit = new Circuit();
  const p1 = '"$\\varphi_1$"';
  const p2 = '"$\\varphi_2$"';
  const half = (s, y, input, into, out) => [
    `add input ${input} --at -1400 ${y}`,
    `add switch_open S1${s} --at -1200 ${y} --value ${p1}`, `add capacitor CS${s} --at -800 ${y}`,
    `add switch_open S2${s} --at -1000 ${y + 400} --value ${p2}`, `add switch_open S3${s} --at -600 ${y + 400} --value ${p1}`,
    `add switch_open S4${s} --at -400 ${y} --value ${p2}`, `add capacitor CF${s} --at 0 ${y - 400}`,
    `add ground G1${s} --at -1000 ${y + 800}`, `add ground G2${s} --at -600 ${y + 800}`,
    `connect ${input}.p S1${s}.a`, `connect S1${s}.b CS${s}.a`, `connect CS${s}.a S2${s}.a`, `connect S2${s}.b G1${s}.gnd`,
    `connect CS${s}.b S3${s}.a`, `connect S3${s}.b G2${s}.gnd`, `connect CS${s}.b S4${s}.a`, `connect S4${s}.b U1.${into}`,
    `connect CF${s}.a U1.${into}`, `connect CF${s}.b U1.${out}`,
  ];
  for (const line of [
    'add opamp_diff U1 --at 0 1200', 'add output VOUTP --at 600 1240', 'add output VOUTM --at 600 1160',
    ...half('P', 0, 'VINP', 'im', 'op'), ...half('M', 2400, 'VINM', 'ip', 'om'),
    'connect U1.op VOUTP.p', 'connect U1.om VOUTM.p',
  ]) runCommand(circuit, line);
  runCommand(circuit, 'timing 1=10 2=01');
  return circuit;
}

test('matched halves, their capacitors valued C_S and C_F: each output half the integrator, first order', () => {
  const circuit = differentialIntegrator();
  for (const half of ['P', 'M']) {
    runCommand(circuit, `value CS${half} C_S`);
    runCommand(circuit, `value CF${half} C_F`);
  }
  const plus = analyzeSwitchedCap(circuit, { input: 'VINP', output: 'VOUTP', readout: 0 });
  assert.equal(plus.ok, true, plus.error);
  assert.equal(plus.tex, '\\frac{\\frac{C_{S}}{2 \\, C_{F}} z^{-1}}{1 - z^{-1}}');
  const minus = analyzeSwitchedCap(circuit, { input: 'VINP', output: 'VOUTM', readout: 0 });
  assert.equal(minus.tex, '\\frac{-\\frac{C_{S}}{2 \\, C_{F}} z^{-1}}{1 - z^{-1}}');
});

test('a fully differential op-amp: its outputs symmetric about ground, each half the differential result', () => {
  const circuit = differentialIntegrator();
  const plus = analyzeSwitchedCap(circuit, { input: 'VINP', output: 'VOUTP', readout: 0 });
  assert.equal(plus.ok, true, plus.error);
  const minus = analyzeSwitchedCap(circuit, { input: 'VINP', output: 'VOUTM', readout: 0 });
  assert.equal(minus.ok, true, minus.error);
  // Both halves' capacitors equal (CS, CF): each output half of
  // (CS/CF) z^-1 / (1 - z^-1), the two opposite.
  const at = (result) => {
    const numbered = substituteRational(result.value, new Map([['CSP', integer(2)], ['CSM', integer(2)], ['CFP', integer(1)], ['CFM', integer(1)]]));
    const value = rationalAt(numbered, integer(-1));
    return Number(value.numerator) / Number(value.denominator);
  };
  assert.equal(at(plus), -0.5);
  assert.equal(at(minus), 0.5);
});

test('the switched-capacitor settings are saved with the design, and only sound ones', () => {
  const circuit = integrator();
  circuit.analysisValues.sc = { input: 'V_{IN}', output: 'V_{OUT}', readout: '$\\varphi_1$', values: { CS: 2, CF: 1, bad: -1, 'not a name': 3 } };
  const back = Circuit.fromJSON(circuit.toJSON()).analysisValues.sc;
  assert.deepEqual(back, { input: 'V_{IN}', output: 'V_{OUT}', readout: '$\\varphi_1$', values: { CS: 2, CF: 1 } });
  // The noise switch and the calculator's fields, as typed.
  circuit.analysisValues.sc = { input: '', output: '', readout: '', values: {}, noise: true, calc: { values: { CS: ' 1p ', 'bad name': '2', CF: '' }, celsius: 85, fs: '1M' } };
  assert.deepEqual(Circuit.fromJSON(circuit.toJSON()).analysisValues.sc, { input: '', output: '', readout: '', values: {}, noise: true, calc: { values: { CS: '1p' }, celsius: '85', fs: '1M' } });
  // Nothing set, nothing saved.
  assert.equal('analysisValues' in integrator().toJSON(), false);
});

test('a finite-gain op-amp (its small-signal model, gain A1): the integrator leaks, and tends to the ideal one', () => {
  const circuit = integrator();
  circuit.components.get('U1').analysis.model = 'finite-gain';
  const result = analyzeSwitchedCap(circuit);
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(result.gains, ['A1']);
  // By hand, read at the end of φ2 with the virtual ground at -v_o / A:
  // H = C_S / (C_F (1 + 1/A) + C_S / A - C_F (1 + 1/A) z^-1).
  const at = (values, z) => {
    const numbered = substituteRational(result.value, new Map(Object.entries(values).map(([name, value]) => [name, integer(value)])));
    const value = rationalAt(numbered, integer(z));
    return Number(value.numerator) / Number(value.denominator);
  };
  const byHand = ({ CS, CF, A1 }, z) => CS / (CF * (1 + 1 / A1) + CS / A1 - CF * (1 + 1 / A1) / z);
  for (const values of [{ CS: 2, CF: 1, A1: 10 }, { CS: 3, CF: 2, A1: 100 }]) {
    for (const z of [-1, 2, 5]) assert.ok(Math.abs(at(values, z) - byHand(values, z)) < 1e-12, `${JSON.stringify(values)} z=${z}`);
  }
  // Its pole moves inside the unit circle: the integrator leaks.
  const pole = (A1) => (1 + 1 / A1) / ((1 + 1 / A1) + 2 / A1); // CS = 2, CF = 1
  assert.ok(pole(10) < 1 && pole(1e6) > 0.99999);
  // The gain-bandwidth model needs settling in time: refused, saying so.
  circuit.components.get('U1').analysis.model = 'gbw';
  const gbw = analyzeSwitchedCap(circuit);
  assert.equal(gbw.code, 'opamp-model');
  assert.match(gbw.error, /U1/);
});

/** A noise entry in numbers, at z = `z` (white noise is the same at any). */
const noiseAt = (value, values, z = 1) => {
  const numbered = substituteRational(value, new Map(Object.entries(values).map(([name, number]) => [name, integer(number)])));
  const at = rationalAt(numbered, integer(z));
  return Number(at.numerator) / Number(at.denominator);
};

test('kT/C noise: the integrator samples kT/C_S in each phase, 2kT/C_S in all, input-referred', () => {
  for (const options of [{ readout: 0 }, {}, { inverting: true }]) {
    const result = analyzeSwitchedCap(integrator({ inverting: options.inverting }), { readout: options.readout, noise: true });
    assert.equal(result.noise.ok, true, result.noise.error);
    const rows = result.noise.contributors;
    assert.deepEqual(rows.map((row) => row.capacitors), [['CS'], ['CS']]);
    assert.deepEqual(rows.map((row) => row.switches), options.inverting ? [['S1', 'S4'], ['S2', 'S3']] : [['S1', 'S3'], ['S2', 'S4']]);
    assert.equal(noiseAt(rows[0].input, { CS: 4 }), 0.25);
    assert.equal(noiseAt(result.noise.total.input, { CS: 4 }), 0.5);
  }
});

test('kT/C noise only when asked: Derive alone does not work it out', () => {
  assert.equal(analyzeSwitchedCap(integrator()).noise, null);
});

test('kT/C noise with a finite-gain op-amp: the gain moves noise and signal alike, 2kT/C_S still', () => {
  const circuit = integrator();
  circuit.components.get('U1').analysis.model = 'finite-gain';
  const result = analyzeSwitchedCap(circuit, { readout: 0, noise: true });
  assert.equal(result.noise.ok, true, result.noise.error);
  assert.equal(noiseAt(result.noise.total.input, { CS: 4, A1: 7 }), 0.5);
  // Each row reduced: no (1 + A1)^2 over and under.
  for (const row of result.noise.contributors) assert.equal(transferTex(row.input, 'z', { symbolicLead: true }), '\\frac{1}{C_{S}}');
});

test('kT/C noise of matched differential halves: each half samples twice, every switch pair its own row', () => {
  const circuit = differentialIntegrator();
  for (const half of ['P', 'M']) {
    runCommand(circuit, `value CS${half} C_S`);
    runCommand(circuit, `value CF${half} C_F`);
  }
  const result = analyzeSwitchedCap(circuit, { input: 'VINP', output: 'VOUTP', readout: 0, noise: true });
  assert.equal(result.noise.ok, true, result.noise.error);
  assert.deepEqual(result.noise.contributors.map((row) => row.capacitors.join()), ['CSP', 'CSM', 'CSP', 'CSM']);
  // Referred to the one input V_INP (H = C_S / 2C_F): kT/C_S a sample each.
  assert.equal(noiseAt(result.noise.total.input, { C_S: 2 }), 2);
});

test('kT/C noise of unmatched halves reads in symbols, as the calculator gives it in numbers', () => {
  const circuit = differentialIntegrator();
  const started = Date.now();
  const result = analyzeSwitchedCap(circuit, { input: 'VINP', output: 'VOUTP', readout: 0, noise: true });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.noise.ok, true, result.noise.error);
  assert.ok(Date.now() - started < 5_000);
  // The same total at numbers as the numeric solve gives, at two values of z.
  const numbers = { CSP: 2, CSM: 3, CFP: 5, CFM: 7 };
  const numeric = analyzeSwitchedCap(circuit, { input: 'VINP', output: 'VOUTP', readout: 0, noise: true, numbers });
  for (const z of [2, 3]) assert.ok(Math.abs(noiseAt(result.noise.total.input, numbers, z) - noiseAt(numeric.noise.total.input, {}, z)) < 1e-12);
  // Past its budget it is refused, and the calculator still gives its numbers.
  const refused = analyzeSwitchedCap(circuit, { input: 'VINP', output: 'VOUTP', readout: 0, noise: true, noiseMaxOperations: 1000 });
  assert.equal(refused.noise.ok, false);
  assert.match(refused.noise.error, /too large to show in symbols/);
  const values = Object.fromEntries(result.symbols.map((name) => [name, 1e-12]));
  const figures = switchedCapNoiseFigures(circuit, { input: 'VINP', output: 'VOUTP', readout: 0, values, celsius: 27, fs: 1e6 });
  assert.equal(figures.ok, true, figures.error);
  assert.equal(figures.contributors.length, 4);
  assert.ok(figures.total.rms > 0 && Number.isFinite(figures.total.rms));
});

test('the noise calculator: sqrt(kT/C) a sample, the RMS over the band to f_s/2, its white density', () => {
  const kT = 1.380649e-23 * 300.15;
  const figures = switchedCapNoiseFigures(integrator(), { values: { CS: 1e-12, CF: 2e-12 }, celsius: 27, fs: 1e6 });
  assert.equal(figures.ok, true, figures.error);
  for (const row of figures.contributors) assert.ok(Math.abs(row.rms / Math.sqrt(kT / 1e-12) - 1) < 1e-9);
  assert.ok(Math.abs(figures.total.rms / Math.sqrt(2 * kT / 1e-12) - 1) < 1e-9);
  assert.ok(Math.abs(figures.total.density / (figures.total.rms / Math.sqrt(0.5e6)) - 1) < 1e-12);
  // Every symbol needs a number, and the sample rate one above 0.
  assert.equal(switchedCapNoiseFigures(integrator(), { values: { CS: 1e-12 }, fs: 1e6 }).code, 'values');
  assert.equal(switchedCapNoiseFigures(integrator(), { values: { CS: 1e-12, CF: 1e-12 }, fs: 0 }).code, 'noise');
});

import { STRAY, switchedCapStrays } from '../src/core/analysis/switched-cap.js';

test('plate parasitics: none reach the stray-insensitive integrator; the sensitive one\'s floating plate adds its stray to C_S', () => {
  // Every plate of the stray-insensitive integrator is held in every phase:
  // by the input, ground, the virtual ground, or the output.
  const quiet = switchedCapStrays(integrator(), {});
  assert.equal(quiet.ok, true, quiet.error);
  assert.equal(quiet.nodes.length, 4);
  assert.deepEqual(quiet.nodes.filter((node) => node.sensitive), []);
  // The parasitic-sensitive one: C_S's lower plate grounded, its upper one
  // switched from the input (φ1) to the virtual ground (φ2).
  const p1 = '"$\\varphi_1$"';
  const p2 = '"$\\varphi_2$"';
  const circuit = new Circuit();
  for (const line of ['add input VIN --at -1400 0', 'add output VOUT --at 600 0', `add switch_open S1 --at -1000 0 --value ${p1}`, 'add capacitor CS --at -600 400 --rot 90',
    `add switch_open S4 --at -400 0 --value ${p2}`, 'add opamp U1 --at 0 0', 'add capacitor CF --at 0 -400', 'add ground G1 --at -600 800', 'add ground G3 --at -400 400',
    'connect VIN.p S1.a', 'connect S1.b CS.a', 'connect CS.b G1.gnd', 'connect CS.a S4.a', 'connect S4.b U1.im', 'connect U1.ip G3.gnd', 'connect CF.a U1.im', 'connect CF.b U1.o', 'connect U1.o VOUT.p', 'timing 1=10 2=01']) runCommand(circuit, line);
  const loud = switchedCapStrays(circuit, {});
  assert.equal(loud.ok, true, loud.error);
  const sensitive = loud.nodes.filter((node) => node.sensitive);
  assert.equal(sensitive.length, 1);
  assert.deepEqual(sensitive[0].plates, ['CS.a']);
  assert.deepEqual(sensitive[0].parts, ['CS', 'S1', 'S4']);
  assert.equal(sensitive[0].tex, `\\frac{-\\frac{${STRAY} + C_{S}}{C_{F}}}{1 - z^{-1}}`);
  // The design's own result is unchanged: no stray among its capacitors.
  assert.deepEqual(analyzeSwitchedCap(circuit).capacitors, ['CS', 'CF']);
  // With a finite-gain op-amp the virtual ground moves with the output:
  // the stray-insensitive integrator's virtual-ground node shows, and the
  // plate switched onto it.
  const leaky = integrator();
  leaky.components.get('U1').analysis.model = 'finite-gain';
  const finite = switchedCapStrays(leaky, {});
  assert.equal(finite.ok, true, finite.error);
  assert.deepEqual(finite.nodes.filter((node) => node.sensitive).map((node) => node.parts), [['CS', 'S3', 'S4'], ['CF', 'S4', 'U1']]);
});

/** V_IN sampled onto C1..C4 in φ1..φ4, each to ground, and the four shared
 *  onto V_OUT in φ5: five slots a period. */
function fourPhaseAverage() {
  const circuit = new Circuit();
  const lines = ['add input VIN --at -1600 0', 'add output VOUT --at 800 0'];
  for (let k = 1; k <= 4; k++) {
    const y = (k - 1) * 800;
    lines.push(
      `add switch_open SA${k} --at -1200 ${y} --value "$\\varphi_${k}$"`, `add capacitor C${k} --at -800 ${y} --rot 90 --value C`,
      `add ground G${k} --at -800 ${y + 400}`, `add switch_open SB${k} --at -400 ${y} --value "$\\varphi_5$"`,
      `connect VIN.p SA${k}.a`, `connect SA${k}.b C${k}.a`, `connect C${k}.b G${k}.gnd`, `connect C${k}.a SB${k}.a`, `connect SB${k}.b VOUT.p`,
    );
  }
  for (const line of lines) runCommand(circuit, line);
  runCommand(circuit, 'timing φ1=10000 φ2=01000 φ3=00100 φ4=00010 φ5=00001');
  return circuit;
}

test('sampled once a period, the input is the same in every phase: four phases summed give it back whole', () => {
  const result = analyzeSwitchedCap(fourPhaseAverage());
  assert.equal(result.ok, true, result.error);
  assert.equal(result.sampling, 'period');
  assert.equal(result.tex, '1');
});

test('sampled every slot, each phase takes the input at its end: four phases summed average it, in w (one slot)', () => {
  const result = analyzeSwitchedCap(fourPhaseAverage(), { sampling: 'slot' });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.sampling, 'slot');
  assert.equal(result.variable, 'w');
  assert.equal(result.slots, 5);
  // The samples 1 to 4 slots before the readout's end.
  assert.equal(result.tex, '\\frac{1}{4} w^{-1} + \\frac{1}{4} w^{-2} + \\frac{1}{4} w^{-3} + \\frac{1}{4} w^{-4}');
  // On the clock's f/fs axis, a slot a fifth of a period: a notch at 1.25 fs, where the four cancel.
  const curve = responseCurve(result.value, 'w', { steps: 5, at: [1.25, 0.1] });
  const db = (f) => curve.points.find((point) => Math.abs(point.f - f) < 1e-12).db;
  assert.ok(db(1.25) < -100, `${db(1.25)}`);
  assert.ok(db(0.1) > -1, `${db(0.1)}`);
  assert.equal(curve.points.at(-1).f, 2.5);
});

test('the integrator sampled every slot: its sample a slot before the readout, two slots a period', () => {
  const result = analyzeSwitchedCap(integrator(), { sampling: 'slot' });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.tex, '\\frac{\\frac{C_{S}}{C_{F}} w^{-1}}{1 - w^{-2}}');
});

test('a phase that wraps round the period ends where its first run does', () => {
  const circuit = integrator({ timing: false });
  runCommand(circuit, 'timing φ1=1001 φ2=0110');
  const phases = switchedCapPhases(circuit);
  assert.equal(phases.ok, true, phases.error);
  assert.deepEqual(phases.states.map((state) => state.end), [1, 3]);
  assert.equal(phases.slots, 4);
});

test('an output that nothing sets when it is read is refused, not zero', () => {
  // A track switch without a hold capacitor: VOUT has no voltage of its own in φ2.
  const circuit = new Circuit();
  for (const line of [
    'add input VIN --at -800 0', 'add switch_open S1 --at -400 0 --value "$\\varphi_1$"', 'add output VOUT --at 400 0',
    'add capacitor C1 --at -600 400', 'add ground G1 --at -600 800', 'add switch_open S2 --at 0 400 --value "$\\varphi_2$"', 'add ground G2 --at 0 800',
    'connect VIN.p S1.a', 'connect S1.b VOUT.p', 'connect C1.b G1.gnd', 'connect C1.a S2.a', 'connect S2.b G2.gnd', 'timing 1=10 2=01',
  ]) runCommand(circuit, line);
  const held = analyzeSwitchedCap(circuit, { readout: 1 });
  assert.equal(held.code, 'undetermined');
  assert.match(held.error, /nothing sets the output/);
  const tracked = analyzeSwitchedCap(circuit, { readout: 0 });
  assert.equal(tracked.ok, true, tracked.error);
  assert.equal(tracked.tex, '1');
});

/** A circuit of `parts` ([type, refdes, { terminal: net }, phase]) with the clock `timing`. */
function drawing(parts, timing) {
  const circuit = new Circuit();
  const nets = new Map();
  parts.forEach(([type, refdes, terminals, phase], i) => {
    circuit.addComponent(type, { refdes, x: (i % 8) * 800, y: Math.floor(i / 8) * 800, ...(phase ? { value: `$\\varphi_${phase}$` } : {}) });
    for (const [term, name] of Object.entries(terminals)) nets.set(name, [...(nets.get(name) || []), `${refdes}.${term}`]);
  });
  for (const [name, refs] of nets) circuit._createNet(name).terminals = refs.map((ref) => circuit.resolveTerm(ref));
  runCommand(circuit, `timing ${timing}`);
  return circuit;
}
const PORTS = [['input', 'VIN', { p: 'VIN' }], ['output', 'VOUT', { p: 'VOUT' }], ['ground', 'G1', { gnd: 'VSS' }]];

test('a gap between the phases, no switch closed: C_S keeps its charge, and H(z) is that without the gap', () => {
  const circuit = integrator({ timing: false });
  runCommand(circuit, 'timing φ1=1000 φ2=0010');
  const tex = [0, 1, 2, 3].map((readout) => {
    const result = analyzeSwitchedCap(circuit, { readout, noise: true });
    assert.equal(result.ok, true, result.error);
    assert.equal(noiseAt(result.noise.total.input, { CS: 4 }), 0.5);
    return result.tex;
  });
  const [delayed, direct] = ['\\frac{\\frac{C_{S}}{C_{F}} z^{-1}}{1 - z^{-1}}', '\\frac{\\frac{C_{S}}{C_{F}}}{1 - z^{-1}}'];
  assert.deepEqual(tex, [delayed, delayed, direct, direct]);
  // An output on the capacitor that floats in the gap has no value there.
  const floating = drawing([...PORTS, ['capacitor', 'C1', { a: 'A', b: 'VOUT' }],
    ['switch_open', 'S1', { a: 'VIN', b: 'A' }, 1], ['switch_open', 'S2', { a: 'VOUT', b: 'VSS' }, 1], ['switch_open', 'S3', { a: 'A', b: 'VSS' }, 2]], 'φ1=1000 φ2=0010');
  assert.equal(analyzeSwitchedCap(floating, { readout: 2 }).tex, '-1');
  assert.match(analyzeSwitchedCap(floating, { readout: 1 }).error, /nothing sets the output/);
});

test('kT/C noise through a capacitive T in the feedback: its middle node moves with the output, 2kT/C_S still', () => {
  const parts = [...PORTS, ['opamp', 'U1', { ip: 'VSS', im: 'X', o: 'VOUT' }], ['capacitor', 'CS', { a: 'A', b: 'B' }],
    ['switch_open', 'S1', { a: 'VIN', b: 'A' }, 1], ['switch_open', 'S2', { a: 'A', b: 'VSS' }, 2], ['switch_open', 'S3', { a: 'B', b: 'VSS' }, 1], ['switch_open', 'S4', { a: 'B', b: 'X' }, 2],
    ['capacitor', 'CF', { a: 'X', b: 'T' }], ['capacitor', 'CG', { a: 'T', b: 'VOUT' }], ['capacitor', 'CT', { a: 'T', b: 'VSS' }]];
  // Alone, and beside a capacitor C_P straight from the input to the output.
  for (const beside of [[], [['capacitor', 'CP', { a: 'X', b: 'VOUT' }]]]) {
    const result = analyzeSwitchedCap(drawing([...parts, ...beside], 'φ1=10 φ2=01'), { noise: true });
    assert.equal(result.ok, true, result.error);
    assert.equal(result.noise.ok, true, result.noise.error);
    assert.equal(noiseAt(result.noise.total.input, { CS: 4, CF: 3, CG: 5, CT: 7, CP: 2 }), 0.5);
  }
});

test('capacitances that cancel as a whole go: a held sample over two capacitors in series reads 1', () => {
  const result = analyzeSwitchedCap(drawing([...PORTS, ['capacitor', 'C1', { a: 'D', b: 'VSS' }], ['capacitor', 'C2', { a: 'VOUT', b: 'VSS' }], ['capacitor', 'C3', { a: 'VOUT', b: 'D' }],
    ['switch_open', 'S1', { a: 'VIN', b: 'VOUT' }, 1], ['switch_open', 'S2', { a: 'D', b: 'VSS' }, 1], ['switch_open', 'S3', { a: 'E', b: 'VSS' }, 2]], 'φ1=10 φ2=01'));
  assert.equal(result.tex, '1');
});
