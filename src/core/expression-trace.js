/**
 * A trace drawn from an expression in x (or t): the calculator's
 * arithmetic (calculator.js, with its waveforms `square`, `tri`, `saw`,
 * `step`, `ramp`) evaluated from `from` to `to` at `points` evenly spaced
 * values, or with `every` only at from, from + every, ... -- a sampled
 * signal, to draw as stems or held as stairs. For illustrating a waveform
 * rather than plotting one measured.
 *
 * `expr: { text, from, to, points?, every? }` is kept on the trace
 * (model.js) so its settings can change it again; its points are the
 * trace's as any other's.
 */

import { compileExpression } from './calculator.js';

export const EXPRESSION_POINTS = 400;
/** The most points an expression gives (a data plot's trace keeps 20000). */
export const MAX_EXPRESSION_POINTS = 20000;
/** How a trace is drawn: joined, held until the next point, or as stems from zero. */
export const TRACE_DRAWS = ['line', 'stairs', 'stems'];

/** `expr` checked: `{ text, from, to, points, every? }`, or null when it cannot be one. */
export function normalizeExpr(expr) {
  if (!expr || typeof expr !== 'object' || typeof expr.text !== 'string' || !expr.text.trim()) return null;
  const from = Number(expr.from);
  const to = Number(expr.to);
  if (!Number.isFinite(from) || !Number.isFinite(to) || !(to > from)) return null;
  const points = Math.round(Number(expr.points ?? EXPRESSION_POINTS));
  const every = Number(expr.every);
  return {
    text: expr.text.trim().slice(0, 400), from, to,
    points: Number.isFinite(points) && points >= 2 ? Math.min(points, MAX_EXPRESSION_POINTS) : EXPRESSION_POINTS,
    ...(Number.isFinite(every) && every > 0 && (to - from) / every <= MAX_EXPRESSION_POINTS ? { every } : {}),
  };
}

/**
 * The points `[[x, y]]` of an expression trace (normalizeExpr's shape).
 * A value that is not a finite number is a gap. Throws when the text does
 * not read, or gives no two numbers.
 */
export function expressionPoints(expr) {
  const checked = normalizeExpr(expr);
  if (!checked) throw new Error(typeof expr?.text === 'string' && expr.text.trim() ? 'the range is FROM TO, from under to' : 'nothing to calculate');
  const { text, from, to, points, every } = checked;
  const compiled = compileExpression(text);
  const value = (names) => {
    try { return compiled(names); } catch (error) {
      // A name the calculator does not know: the expression is in x.
      throw new Error(/has no value/.test(error.message) ? `${error.message.replace(/ \(give.*$/, '')}: write it in x (or t), such as sin(2pi x)` : error.message);
    }
  };
  const xs = every
    ? Array.from({ length: Math.floor((to - from) / every + 1e-9) + 1 }, (_, k) => from + k * every)
    : Array.from({ length: points }, (_, k) => from + ((to - from) * k) / (points - 1));
  const out = xs.map((x) => {
    const y = value({ x, t: x });
    return [Number(x.toPrecision(12)), Number.isFinite(y) ? y : null];
  });
  if (out.filter(([, y]) => y !== null).length < 2) throw new Error(`${text} gives no two numbers from ${from} to ${to}`);
  return out.filter(([, y]) => y !== null);
}
