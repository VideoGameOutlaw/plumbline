import { qr, rowsToCols, type SparseCol } from '../num/qr.ts';
import { minNorm } from '../solve/continuation.ts';
import { columnScales, levenberg } from '../solve/newton.ts';
import type { System } from '../solve/system.ts';

export interface Motion { x: Float64Array; v: Float64Array; a: Float64Array; /** least over largest pivot of the scaled Jacobian */ health: number }

function scaled(rows: readonly SparseCol[], scale: Float64Array): SparseCol[] {
  return rows.map((r) => ({ idx: r.idx, val: r.val.map((v, q) => v / scale[r.idx[q]]) }));
}

/** How far a configuration is from a singular one: 0 at a dead centre. Rows that are always redundant do not count. */
export function health(sys: System, x: Float64Array, scale: Float64Array): number {
  const rows = scaled(sys.linearize(x).rows, scale).map((r) => {
    const n = Math.hypot(...r.val);
    return n > 0 ? { idx: r.idx, val: r.val.map((v) => v / n) } : r;
  });
  const f = qr(rows.length, rowsToCols(rows, sys.n), { tau: 1, tol: 1e-12 });
  const want = Math.min(rows.length, sys.n);
  const d = f.diag;
  if (d.length < want) return 0;
  return d[d.length - 1] / d[0];
}

/** Velocities from J v = -F_t, accelerations from J a = -(second-order terms), both exact. */
export function derivatives(sys: System, x: Float64Array): { v: Float64Array; a: Float64Array } {
  const scale = columnScales(sys, x);
  const { rows } = sys.linearize(x);
  const n = sys.n, zero = new Float64Array(n + 1), dt = new Float64Array(n + 1);
  dt[n] = 1;
  const Ft = sys.jet(x, dt, zero).d1;
  const v = new Float64Array(n + 1);
  v.set(minNorm(sys, rows, Ft.map((q) => -q), scale));
  v[n] = 1;
  const gamma = sys.jet(x, v, zero).d2;
  const a = new Float64Array(n + 1);
  a.set(minNorm(sys, rows, gamma.map((q) => -2 * q), scale));
  return { v, a };
}

/**
 * Carries a solved configuration from its own time to t by predictor-corrector steps.
 * A step whose correction is out of proportion to its prediction is halved, so that the
 * mechanism stays on its assembly branch. Returns false when it cannot pass.
 */
export function advance(sys: System, x: Float64Array, t: number, opt: { maxStep?: number } = {}): boolean {
  const n = sys.n, scale = columnScales(sys, x);
  const eqs = sys.eqs.map((_, i) => i), vars = sys.vars.map((_, i) => i);
  let size = 1;
  for (const s of scale) size = Math.max(size, s);
  let h = t - x[n];
  if (opt.maxStep !== undefined && Math.abs(h) > opt.maxStep) h = Math.sign(h) * opt.maxStep;
  for (let guard = 0; guard < 600; guard++) {
    const left = t - x[n];
    if (Math.abs(left) < 1e-12) { x[n] = t; return true; }
    if (Math.abs(h) > Math.abs(left)) h = left;
    const { v, a } = derivatives(sys, x);
    let move = 0, bend = 0;
    for (const j of vars) {
      move = Math.max(move, Math.abs(v[j] * scale[j] * h));
      bend = Math.max(bend, Math.abs(a[j] * scale[j] * h * h / 2));
    }
    if ((move > size * 1.5 || bend > size) && Math.abs(h) > 1e-7) { h /= 2; continue; }
    const y = x.slice();
    for (const j of vars) y[j] += v[j] * h + a[j] * h * h / 2;
    y[n] = x[n] + h;
    const guess = y.slice();
    const o = levenberg(sys, y, eqs, vars, { scale, maxIter: 12 });
    let corr = 0;
    for (const j of vars) corr = Math.max(corr, Math.abs(y[j] - guess[j]) * scale[j]);
    if (o.ok && corr <= 0.3 * (move + bend) + 1e-6 * size) { x.set(y); h *= 1.6; } else {
      h /= 2;
      if (Math.abs(h) < 1e-7) return false;
    }
  }
  return false;
}

export function state(sys: System, x: Float64Array): Motion {
  return { x, ...derivatives(sys, x), health: health(sys, x, columnScales(sys, x)) };
}
