import { qr, rowsToCols, type SparseCol } from '../num/qr.ts';
import { columnScales, levenberg, solve, type Model, type Outcome, type Soft } from './newton.ts';
import type { System } from './system.ts';

/** Minimum-norm solution of J p = b over all unknowns, with steps measured in scaled units. */
export function minNorm(sys: System, rows: readonly SparseCol[], b: Float64Array, scale: Float64Array): Float64Array {
  const m = rows.length, n = sys.n;
  const A: SparseCol[] = rows.map((r) => ({ idx: r.idx, val: r.val.map((v, q) => v / scale[r.idx[q]]) }));
  for (let j = 0; j < n; j++) A.push({ idx: [j], val: [1e-7] });
  const rhs = new Float64Array(m + n);
  rhs.set(b);
  const p = qr(m + n, rowsToCols(A, n), { tau: 0, tol: 0, rhs }).solve();
  for (let j = 0; j < n; j++) p[j] /= scale[j];
  return p;
}

/**
 * Follows the solution from where the sketch is to where the constraints want it, by the Newton
 * homotopy F(x) - (1 - s) F(x0) with s from 0 to 1. Each step predicts along the tangent and corrects;
 * a correction that is long compared with its prediction is taken as a jump to another branch, so the
 * step is halved instead. Falls back to the plain solver when the path turns back.
 */
export function track(sys: System, x: Float64Array): Outcome & { steps: number; followed: boolean } {
  const scale = columnScales(sys, x);
  const eqs = sys.eqs.map((_, i) => i), vars = sys.vars.map((_, i) => i);
  const F0 = sys.residual(x).slice();
  let peak = 0;
  for (const v of F0) peak = Math.max(peak, Math.abs(v));
  if (peak <= 1e-9) return { ok: true, norm: peak, iterations: 0, steps: 0, followed: true };
  const x0 = x.slice();
  const cur = x.slice();
  let s = 0, h = Math.min(1, 4 / peak + 0.1), steps = 0, iterations = 0;
  const shifted = new Shifted(sys, F0);
  while (s < 1 && steps < 400) {
    steps++;
    h = Math.min(h, 1 - s);
    shifted.s = s;
    const { rows, r } = shifted.linearize(cur);
    const b = new Float64Array(eqs.length);
    for (const e of eqs) b[e] = -F0[e] * h - r[e];
    const p = minNorm(sys, rows, b, scale);
    let pred = 0;
    const next = cur.slice();
    for (const v of vars) { next[v] += p[v]; pred += (p[v] * scale[v]) ** 2; }
    pred = Math.sqrt(pred);
    const guess = next.slice();
    shifted.s = s + h;
    const o = levenberg(shifted, next, eqs, vars, { scale, maxIter: 8, tol: 1e-10 });
    iterations += o.iterations;
    let corr = 0;
    for (const v of vars) corr += ((next[v] - guess[v]) * scale[v]) ** 2;
    corr = Math.sqrt(corr);
    if (o.norm <= 1e-8 && corr <= 0.35 * pred + 1e-9) {
      cur.set(next);
      s += h;
      h *= corr < 0.08 * pred ? 2.5 : 1.3;
    } else {
      h *= 0.4;
      if (h < 1e-4) break;
    }
  }
  if (s >= 1) {
    x.set(cur);
    const o = solve(sys, x, {});
    return { ...o, iterations: iterations + o.iterations, steps, followed: true };
  }
  x.set(x0);
  const o = solve(sys, x, {});
  return { ...o, iterations: iterations + o.iterations, steps, followed: false };
}

/** A view of a system whose residuals are offset by (1 - s) F0. */
class Shifted implements Model {
  private readonly sys: System;
  private readonly F0: Float64Array;
  s = 0;
  constructor(sys: System, F0: Float64Array) { this.sys = sys; this.F0 = F0; }
  get n(): number { return this.sys.n; }
  residual(x: Float64Array): Float64Array {
    const r = this.sys.residual(x).slice();
    for (let i = 0; i < r.length; i++) r[i] -= (1 - this.s) * this.F0[i];
    return r;
  }
  linearize(x: Float64Array): { r: Float64Array; rows: SparseCol[] } {
    const { r, rows } = this.sys.linearize(x);
    for (let i = 0; i < r.length; i++) r[i] -= (1 - this.s) * this.F0[i];
    return { r, rows };
  }
}

/**
 * Pulls unknowns toward targets while keeping every constraint, moving the rest as little as possible.
 * The pull is cut into short steps so that the sketch cannot jump to a mirrored solution.
 */
export function drag(sys: System, x: Float64Array, targets: readonly { v: number; value: number }[]): Outcome {
  const scale = columnScales(sys, x);
  const eqs = sys.eqs.map((_, i) => i), vars = sys.vars.map((_, i) => i);
  let far = 0;
  for (const q of targets) far = Math.max(far, Math.abs(q.value - x[q.v]));
  let lo = Infinity, hi = -Infinity;
  sys.vars.forEach((v, i) => { if (v.field === 'x' || v.field === 'y') { lo = Math.min(lo, x[i]); hi = Math.max(hi, x[i]); } });
  const step = Math.max(1, (hi - lo) / 30);
  const n = Math.max(1, Math.min(24, Math.ceil(far / step)));
  const from = targets.map((q) => x[q.v]);
  let last: Outcome = { ok: true, norm: 0, iterations: 0 };
  for (let i = 1; i <= n; i++) {
    const before = x.slice();
    const soft: Soft[] = targets.map((q, j) => ({ v: q.v, target: from[j] + (q.value - from[j]) * i / n, weight: 0.02 }));
    levenberg(sys, x, eqs, vars, { scale, soft, maxIter: 6, radius: step * 3 });
    last = solve(sys, x, {});
    let moved = 0;
    for (const v of vars) moved = Math.max(moved, Math.abs(x[v] - before[v]) * scale[v]);
    if (!last.ok || moved > step * 12) { x.set(before); return { ...last, ok: false }; }
  }
  return last;
}
