import { qr, rowsToCols, type SparseCol } from '../num/qr.ts';
import { components, dulmageMendelsohn } from './graphs.ts';
import type { System } from './system.ts';

const TOL = 1e-9;

export interface Outcome { ok: boolean; norm: number; iterations: number }

/** What the iteration needs of a system. */
export interface Model {
  readonly n: number;
  residual(x: Float64Array): Float64Array;
  linearize(x: Float64Array): { r: Float64Array; rows: SparseCol[] };
}

export interface Soft { v: number; target: number; weight: number }

/** Length that one radian, or one unit of a curve parameter, is worth when steps are compared. */
export function columnScales(sys: System, x: Float64Array): Float64Array {
  let lo = Infinity, hi = -Infinity, lo2 = Infinity, hi2 = -Infinity;
  sys.vars.forEach((v, i) => {
    if (v.field === 'x') { lo = Math.min(lo, x[i]); hi = Math.max(hi, x[i]); }
    if (v.field === 'y') { lo2 = Math.min(lo2, x[i]); hi2 = Math.max(hi2, x[i]); }
  });
  const size = Math.max(10, Math.hypot(hi > lo ? hi - lo : 0, hi2 > lo2 ? hi2 - lo2 : 0) / 4);
  return Float64Array.from(sys.vars, (v) => (v.field === 'angle' || v.field === 'u' ? size : 1));
}

function worst(r: ArrayLike<number>, eqs: readonly number[]): number {
  let w = 0;
  for (const e of eqs) w = Math.max(w, Math.abs(r[e]));
  return w;
}

/**
 * Levenberg-Marquardt on a subset of equations and unknowns. The damped step is found from the
 * QR factors of [J; sqrt(mu) I], so it tends to the minimum-norm Newton step as mu vanishes.
 * Soft targets pull unknowns without having to be met.
 */
export function levenberg(
  sys: Model, x: Float64Array, eqs: readonly number[], vars: readonly number[],
  opt: { scale: Float64Array; maxIter?: number; tol?: number; soft?: readonly Soft[]; radius?: number },
): Outcome {
  const tol = opt.tol ?? TOL, maxIter = opt.maxIter ?? 60, soft = opt.soft ?? [];
  const local = new Int32Array(sys.n).fill(-1);
  vars.forEach((v, i) => { local[v] = i; });
  const n = vars.length, m = eqs.length, k = soft.length;
  let mu = 1e-8, grow = 2, iterations = 0;
  const cost = (r: ArrayLike<number>, at: Float64Array): number => {
    let s = 0;
    for (const e of eqs) s += r[e] * r[e];
    for (const q of soft) { const d = q.weight * (at[q.v] - q.target); s += d * d; }
    return s;
  };
  let { r, rows } = sys.linearize(x);
  let f = cost(r, x);
  while (iterations < maxIter) {
    if (k === 0 && worst(r, eqs) <= tol) break;
    iterations++;
    const A: SparseCol[] = [];
    const rhs = new Float64Array(m + k + n);
    eqs.forEach((e, i) => {
      const row: SparseCol = { idx: [], val: [] };
      const src = rows[e];
      for (let q = 0; q < src.idx.length; q++) {
        const j = local[src.idx[q]];
        if (j >= 0) { row.idx.push(j); row.val.push(src.val[q] / opt.scale[src.idx[q]]); }
      }
      A.push(row);
      rhs[i] = -r[e];
    });
    soft.forEach((q, i) => {
      A.push({ idx: [local[q.v]], val: [q.weight / opt.scale[q.v]] });
      rhs[m + i] = q.weight * (q.target - x[q.v]);
    });
    let accepted = false, small = false;
    for (let tries = 0; tries < 12 && !accepted; tries++) {
      const root = Math.sqrt(mu);
      const full = A.slice();
      for (let j = 0; j < n; j++) full.push({ idx: [j], val: [root] });
      const p = qr(m + k + n, rowsToCols(full, n), { tau: 0, tol: 0, rhs }).solve();
      let len = 0;
      for (let j = 0; j < n; j++) len += p[j] * p[j];
      len = Math.sqrt(len);
      const cut = opt.radius !== undefined && len > opt.radius ? opt.radius / len : 1;
      const y = x.slice();
      for (let j = 0; j < n; j++) y[vars[j]] += cut * p[j] / opt.scale[vars[j]];
      const r2 = sys.residual(y);
      const f2 = cost(r2, y);
      small = len < 1e-13;
      if (f2 < f || (f2 <= f * (1 + 1e-12) && small)) {
        accepted = true;
        x.set(y);
        mu = Math.max(1e-15, mu * 0.1);
        grow = 2;
        ({ r, rows } = sys.linearize(x));
        const gain = f - f2;
        f = f2;
        if (gain <= 1e-14 * f) small = true;
      } else {
        mu *= grow * 4;
        grow *= 2;
        if (small) break;
      }
    }
    if (!accepted || small) break;
  }
  const norm = worst(r, eqs);
  return { ok: norm <= Math.max(tol, 1e-9) * 10, norm, iterations };
}

/**
 * Solves the whole system in place. Connected components are independent; inside one, square blocks
 * of the Dulmage-Mendelsohn form are solved in order and the under-determined rest takes the
 * minimum-norm step. A component that fails in pieces is solved again as a whole.
 */
export function solve(sys: System, x: Float64Array, opt: { maxIter?: number; radius?: number } = {}): Outcome {
  const scale = columnScales(sys, x);
  const all: Outcome = { ok: true, norm: 0, iterations: 0 };
  for (let e = 0; e < sys.eqs.length; e++) if (sys.pattern[e].length === 0) {
    const v = Math.abs(sys.residual(x)[e]);
    if (v > 1e-8) { all.ok = false; all.norm = Math.max(all.norm, v); }
  }
  for (const comp of plan(sys)) {
    if (worst(sys.residual(x), comp.eqs) <= TOL) continue;
    const before = x.slice();
    let done = comp.over === 0;
    if (done) {
      for (const b of comp.blocks) {
        const o = levenberg(sys, x, b.eqs, b.vars, { scale, maxIter: opt.maxIter ?? 40, radius: opt.radius });
        all.iterations += o.iterations;
        if (!o.ok) { done = false; break; }
      }
    }
    if (!done) {
      x.set(before);
      const o = levenberg(sys, x, comp.eqs, comp.vars, { scale, maxIter: opt.maxIter ?? 120, radius: opt.radius });
      all.iterations += o.iterations;
      all.ok = all.ok && o.ok;
      all.norm = Math.max(all.norm, o.norm);
    }
  }
  return all;
}

interface Plan { eqs: number[]; vars: number[]; over: number; blocks: { eqs: number[]; vars: number[] }[] }
const plans = new WeakMap<System, Plan[]>();

/** Solve order of a system, computed once. */
export function plan(sys: System): Plan[] {
  const hit = plans.get(sys);
  if (hit) return hit;
  const local = new Int32Array(sys.n).fill(-1);
  const out = components(sys.pattern, sys.n).filter((c) => c.vars.length > 0).map((comp) => {
    comp.vars.forEach((v, i) => { local[v] = i; });
    const adj = comp.eqs.map((e) => sys.pattern[e].map((v) => local[v]));
    const dm = dulmageMendelsohn(adj, comp.vars.length);
    const lift = (b: { eqs: number[]; vars: number[] }): { eqs: number[]; vars: number[] } =>
      ({ eqs: b.eqs.map((e) => comp.eqs[e]), vars: b.vars.map((v) => comp.vars[v]) });
    const blocks = dm.square.map(lift);
    if (dm.under.eqs.length > 0) blocks.push(lift(dm.under));
    return { eqs: comp.eqs, vars: comp.vars, over: dm.over.eqs.length, blocks };
  });
  plans.set(sys, out);
  return out;
}
