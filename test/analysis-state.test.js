import test from 'node:test';
import assert from 'node:assert/strict';
import { analysisFormDefaults, analysisFormStorageKey, analysisNetOrder, restoredAnalysisInput, analysisNetOptionText, sharedNetNames, formatAnalysisDeviceRegions, pruneAnalysisDeviceRegions, pruneAnalysisNetValues } from '../src/web/analysis-state.js';

const nets = [
  { id: 'N1', name: 'VIN', terminals: [{ comp: 'P1', term: 'p' }], analysis: { role: 'input' } },
  { id: 'N2', name: 'VOUT', terminals: [{ comp: 'P2', term: 'p' }], analysis: { role: 'output' } },
  { id: 'N3', name: 'VBN', terminals: [{ comp: 'P3', term: 'p' }], analysis: { role: 'dc-bias', acGround: true } },
];

test('analysis form preferences are scoped to each named document', () => {
  assert.equal(analysisFormStorageKey('ss-nmos'), 'mosfeteer:analysis-form:ss-nmos');
  assert.equal(analysisFormStorageKey('another-schematic'), 'mosfeteer:analysis-form:another-schematic');
  assert.notEqual(analysisFormStorageKey('ss-nmos'), analysisFormStorageKey('another-schematic'));
  assert.match(analysisFormStorageKey('new design'), /new%20design$/);
});

test('analysis form drops net and device references that are absent from the current schematic', () => {
  assert.equal(pruneAnalysisNetValues('OLD, VIN, P1.p, N3, missing', nets), 'VIN P1.p N3');
  assert.deepEqual(pruneAnalysisDeviceRegions({ M1: { region: 'current-source' }, P2: { region: 'triode' }, OLD: { region: 'triode' } }, ['M1', 'P2']), {
    P2: { region: 'triode' },
  });
  assert.deepEqual(pruneAnalysisDeviceRegions('M1=current-source, P2=triode, OLD=triode', ['M1', 'P2']), {
    P2: { region: 'triode' },
  });
  assert.equal(formatAnalysisDeviceRegions({ P2: { region: 'triode' }, M1: { region: 'triode' } }), 'M1=triode P2=triode');
});

test('explicit input/output net roles become analysis defaults', () => {
  const defaults = analysisFormDefaults(nets, { targetNetId: 'N1' });
  assert.deepEqual(defaults, { target: 'N2', input: 'N1', targetMarked: true, inputMarked: true, markedInputs: ['N1'] });
});

test('analysis defaults retain a selected target when no output role is marked', () => {
  const unmarked = nets.map((net) => ({ ...net, analysis: { ...net.analysis, role: net.id === 'N1' ? 'input' : null } }));
  const defaults = analysisFormDefaults(unmarked, { targetNetId: 'N3' });
  assert.equal(defaults.target, 'N3');
  assert.equal(defaults.input, 'N1');
  assert.equal(defaults.targetMarked, false);
  assert.equal(defaults.inputMarked, true);
});

test('analysis defaults prefer output ports and the non-inverting input port over list order', () => {
  const ports = [
    { id: 'N1', name: 'MILLER_SERIES', analysis: {} },
    { id: 'N2', name: 'VINN', analysis: {} },
    { id: 'N3', name: 'VINP', analysis: {} },
    { id: 'N4', name: 'VOUT', analysis: {} },
  ];
  const defaults = analysisFormDefaults(ports, { componentInputNetIds: ['N2', 'N3'], componentOutputNetIds: ['N4'] });
  assert.equal(defaults.target, 'N4');
  assert.equal(defaults.input, 'N3');
  assert.equal(analysisFormDefaults(ports.slice(0, 1).concat({ id: 'N9', name: 'Vout', analysis: {} })).target, 'N9');
});

test('the input defaults to a signal port: a bias or reference port (VBN, VREF, VCM) comes last', () => {
  const nets = [
    { id: 'N1', name: 'VBN' },
    { id: 'N2', name: 'VIN' },
    { id: 'N3', name: 'VOUT' },
    { id: 'N4', name: 'V_{REF}' },
  ];
  const ports = { componentInputNetIds: ['N1', 'N2', 'N4'], componentOutputNetIds: ['N3'] };
  assert.equal(analysisFormDefaults(nets, ports).input, 'N2');
  // A signal port without an input name still wins over the bias.
  assert.equal(analysisFormDefaults([{ id: 'N1', name: 'VB1' }, { id: 'N2', name: 'SIG' }, { id: 'N3', name: 'VOUT' }], ports).input, 'N2');
  // With only bias ports, one of them is the input.
  assert.equal(analysisFormDefaults([{ id: 'N1', name: 'VBN' }, { id: 'N3', name: 'VOUT' }], { componentInputNetIds: ['N1'], componentOutputNetIds: ['N3'] }).input, 'N1');
});

test('the net selects list the named nets by name, then the unnamed nets by ID', () => {
  const nets = [{ id: 'N10' }, { id: 'N4', name: 'VOUT' }, { id: 'N3' }, { id: 'N2', name: 'V_{CM}' }, { id: 'N1', name: 'VBN' }];
  assert.deepEqual(analysisNetOrder(nets).map((net) => net.id), ['N1', 'N2', 'N4', 'N3', 'N10']);
});

test('analysis node options show net names without label markup', () => {
  assert.equal(analysisNetOptionText({ id: 'N15', name: 'V_{IN}' }), 'VIN');
  assert.equal(analysisNetOptionText({ id: 'N6', name: 'V_{OUT}^{+}' }), 'VOUT+');
  assert.equal(analysisNetOptionText({ id: 'N3', name: 'N3' }), 'N3');
  assert.equal(analysisNetOptionText({ id: 'N4', name: '' }), 'unnamed net N4');
  // The id only where the name does not tell two nets apart.
  const nets = [{ id: 'N1', name: 'V_{SS}' }, { id: 'N5', name: 'V_{SS}' }, { id: 'N2', name: 'V_{IN}' }];
  assert.deepEqual([...sharedNetNames(nets)], ['V_{SS}']);
  assert.equal(analysisNetOptionText(nets[1], { shared: true }), 'VSS (N5)');
});

test('of several marked inputs, the saved choice stays; with none saved, the non-inverting side', () => {
  const pair = [
    { id: 'N2', name: 'V_{INN}', analysis: { role: 'input' } },
    { id: 'N3', name: 'V_{INP}', analysis: { role: 'input' } },
    { id: 'N16', name: 'V_{OUT}', analysis: { role: 'output' } },
    { id: 'N19', name: 'V_{O1}', analysis: {} },
  ];
  const defaults = analysisFormDefaults(pair);
  assert.equal(defaults.input, 'N3');
  assert.equal(restoredAnalysisInput(defaults, 'N2'), 'N2');
  assert.equal(restoredAnalysisInput(defaults, 'N3'), 'N3');
  assert.equal(restoredAnalysisInput(defaults, ''), 'N3');
  // A saved net no input role marks gives way to the marked one.
  assert.equal(restoredAnalysisInput(defaults, 'N19'), 'N3');
  // With no role marked, the saved choice is the user's.
  const plain = analysisFormDefaults(pair.map((net) => ({ ...net, analysis: {} })));
  assert.equal(restoredAnalysisInput(plain, 'N19'), 'N19');
});
