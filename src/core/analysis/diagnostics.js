/** The stages an analysis reports, in the order it runs them. */
const STAGES = Object.freeze(['context', 'conversion', 'solve']);

const CODE_ORDER = Object.freeze([
  'missing-port',
  'ambiguous-port',
  'unconnected-port',
  'same-port',
  'reference-port',
  'unconnected-bulk',
  'legacy-mos-current-source',
  'unknown-mos-model',
  'unsupported-component',
  'missing-analysis-roots',
  'missing-reference',
  'singular-system',
  'mna-error',
  'analysis-error',
]);

/** The codes that graph.js and solve.js give, as the report names them. */
const REPORT_CODES = {
  'missing-roots': 'missing-analysis-roots',
  singular: 'singular-system',
  inconsistent: 'singular-system',
};

const SEVERITY_ORDER = Object.freeze({ error: 0, warning: 1, info: 2 });

/** What a stage's result says went wrong: its `diagnostics`, and itself
 *  when it failed. A failure with a code of its own is the one diagnostic. */
function sourceItems(source, stage) {
  if (!source) return [];
  const items = source.code ? [source] : [
    ...(source.diagnostics?.errors || source.diagnostics || []),
    ...(source.ok === false ? [source] : []),
  ];
  return items.map((item) => ({ ...item, severity: item.severity || 'error', stage: item.stage || stage }));
}

function stageItems(source) {
  if (!STAGES.some((stage) => source[stage])) return sourceItems(source, 'analysis');
  return [
    ...STAGES.flatMap((stage) => sourceItems(source[stage], stage)),
    ...(source.diagnostics || source.error ? sourceItems(source, 'analysis') : []),
  ];
}

function displayMessage(item, code) {
  const device = item.component || 'MOS device';
  switch (code) {
    case 'missing-port': return 'net is required.';
    case 'ambiguous-port': return 'port matches multiple physical nets; choose one.';
    case 'unconnected-port': return 'Selected port is not connected to a net.';
    case 'same-port': return 'Input and output must be different physical nets.';
    case 'unconnected-bulk': return `${device} has an unconnected bulk terminal.`;
    case 'legacy-mos-current-source': return `${device} uses the removed current-source override; remove it and use the exact MOS model.`;
    case 'unknown-mos-model': return `${device} has an unknown small-signal model override.`;
    case 'unsupported-component': return `${item.component || item.type} has no small-signal model.`;
    case 'missing-analysis-roots': return 'An input or output analysis node is required.';
    case 'missing-reference': return 'Analysis needs an AC reference.';
    case 'singular-system': return 'The small-signal equations are singular.';
    case 'analysis-error': return 'Small-signal analysis cannot be completed.';
    default: return item.message || item.error;
  }
}

const SHOWN_FIELDS = ['component', 'type', 'node', 'candidates', 'migration'];

function normalizeEntry(item, index) {
  const code = REPORT_CODES[item.code] || item.code || 'analysis-error';
  const message = displayMessage(item, code);
  const detail = [item.message || item.error, item.migration && `Migration: ${item.migration}`].filter(Boolean).join(' ');
  return {
    code,
    severity: item.severity,
    message,
    detail: detail || message,
    ...(item.stage !== 'analysis' ? { stage: item.stage } : {}),
    ...Object.fromEntries(SHOWN_FIELDS.filter((name) => item[name] !== undefined).map((name) => [name, item[name]])),
    _key: [code, item.component, [...(item.candidates || [])].sort()].join('|'),
    _index: index,
  };
}

function orderOf(code) {
  const index = CODE_ORDER.indexOf(code);
  return index < 0 ? CODE_ORDER.length : index;
}

function sortDiagnostics(a, b) {
  return (SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
    || (orderOf(a.code) - orderOf(b.code))
    || a.code.localeCompare(b.code)
    || String(a.component || '').localeCompare(String(b.component || ''))
    || a._index - b._index;
}

/**
 * Turn the results of the analysis stages into stable, deduplicated
 * diagnostics, their short display messages, and a log that names the stage
 * of each.
 */
export function presentDiagnostics(source) {
  const normalized = stageItems(source).map(normalizeEntry);
  const unique = new Map();
  for (const item of normalized) {
    if (!unique.has(item._key)) unique.set(item._key, item);
  }
  const diagnostics = [...unique.values()].sort(sortDiagnostics)
    .map(({ _key, _index, ...item }) => item);
  const errors = diagnostics.filter((item) => item.severity === 'error');
  const warnings = diagnostics.filter((item) => item.severity === 'warning');
  const log = diagnostics.map((item) => {
    const prefix = [item.severity.toUpperCase(), item.code, item.stage].filter(Boolean).join(' ');
    return `${prefix}: ${item.detail || item.message}`;
  });
  return {
    ok: errors.length === 0,
    diagnostics,
    errors,
    warnings,
    messages: diagnostics.map((item) => item.message),
    message: errors.concat(warnings).map((item) => item.message).join(' '),
    log,
    logText: log.join('\n'),
  };
}
