import type { V2 } from '../geom/seg.ts';
import { cma } from './cma.ts';

/** Ground d between pivots, crank a, coupler b, rocker c; the traced point in the coupler frame. */
export interface FourBar { a: number; b: number; c: number; d: number; px: number; py: number; branch: 1 | -1 }

/** Joints and coupler point at crank angle th, with the fixed pivots at (0,0) and (d,0). */
export function position(m: FourBar, th: number): { A: V2; B: V2; P: V2 } | undefined {
  const A: V2 = [m.a * Math.cos(th), m.a * Math.sin(th)];
  const dx = m.d - A[0], dy = -A[1], n = Math.hypot(dx, dy);
  if (n > m.b + m.c || n < Math.abs(m.b - m.c) || n === 0) return undefined;
  const k = (m.b * m.b - m.c * m.c + n * n) / (2 * n), h = m.branch * Math.sqrt(Math.max(0, m.b * m.b - k * k));
  const B: V2 = [A[0] + (k * dx - h * dy) / n, A[1] + (k * dy + h * dx) / n];
  const ux = (B[0] - A[0]) / m.b, uy = (B[1] - A[1]) / m.b;
  return { A, B, P: [A[0] + m.px * ux - m.py * uy, A[1] + m.px * uy + m.py * ux] };
}

/** Coupler curve over a full crank turn, or undefined when the crank cannot turn fully. */
export function couplerCurve(m: FourBar, n: number): V2[] | undefined {
  const out: V2[] = [];
  for (let i = 0; i < n; i++) {
    const q = position(m, 2 * Math.PI * i / n);
    if (!q) return undefined;
    out.push(q.P);
  }
  return out;
}

/** N points evenly spaced by arc length along a closed polyline. */
export function resample(p: readonly V2[], N: number): V2[] {
  const n = p.length, cum = [0];
  for (let i = 0; i < n; i++) { const q = p[(i + 1) % n]; cum.push(cum[i] + Math.hypot(q[0] - p[i][0], q[1] - p[i][1])); }
  const L = cum[n], out: V2[] = [];
  for (let k = 0, i = 0; k < N; k++) {
    const s = L * k / N;
    while (cum[i + 1] < s) i++;
    const f = cum[i + 1] > cum[i] ? (s - cum[i]) / (cum[i + 1] - cum[i]) : 0, a = p[i], b = p[(i + 1) % n];
    out.push([a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1])]);
  }
  return out;
}

export interface Fit { error: number; scale: number; turn: number; shift: V2 }

function centred(p: readonly V2[]): { q: V2[]; c: V2; n: number } {
  const c: V2 = [p.reduce((s, v) => s + v[0], 0) / p.length, p.reduce((s, v) => s + v[1], 0) / p.length];
  const q = p.map((v): V2 => [v[0] - c[0], v[1] - c[1]]);
  return { q, c, n: q.reduce((s, v) => s + v[0] * v[0] + v[1] * v[1], 0) };
}

/**
 * Best similarity taking one closed curve onto another, over all starting points and both
 * directions of travel. The optimum for a given start is closed form: a complex correlation.
 * `error` is the root-mean-square distance relative to the target's own spread.
 */
export function fit(curve: readonly V2[], target: readonly V2[]): Fit {
  const w = centred(curve), z = centred(target), N = curve.length;
  let best = -1, br = 0, bi = 0;
  for (const dir of [1, -1]) for (let k = 0; k < N; k++) {
    let re = 0, im = 0;
    for (let j = 0; j < N; j++) {
      const a = w.q[j], b = z.q[(((dir * j + k) % N) + N) % N];
      re += a[0] * b[0] + a[1] * b[1];
      im += a[0] * b[1] - a[1] * b[0];
    }
    const m = re * re + im * im;
    if (m > best) { best = m; br = re; bi = im; }
  }
  const e2 = Math.max(0, 1 - best / (w.n * z.n));
  const scale = Math.sqrt(best) / w.n, turn = Math.atan2(bi, br), k = scale * Math.cos(turn), s = scale * Math.sin(turn);
  return { error: Math.sqrt(e2), scale, turn, shift: [z.c[0] - k * w.c[0] + s * w.c[1], z.c[1] - s * w.c[0] - k * w.c[1]] };
}

export interface Synthesis { bar: FourBar; fit: Fit; evals: number }

const decode = (x: readonly number[], branch: 1 | -1): FourBar => ({ a: 1, b: Math.exp(x[0]), c: Math.exp(x[1]), d: Math.exp(x[2]), px: x[3], py: x[4], branch });

/** Searches the five shape parameters of a crank-rocker by restarted CMA-ES; place, size and turn are solved exactly. */
export function synthesize(
  path: readonly V2[], rand: () => number,
  opt: { restarts?: number; evals?: number; target?: number; report?: (s: Synthesis) => void } = {},
): Synthesis {
  const N = 48, target = resample(path, N);
  let best: Synthesis | undefined, evals = 0;
  for (let k = 0; k < (opt.restarts ?? 8); k++) {
    // Mirrored linkages are covered by the sign of py together with the branch.
    const branch: 1 | -1 = k % 2 === 0 ? 1 : -1;
    const cost = (x: number[]): number => {
      const bar = decode(x, branch);
      const links = [bar.a, bar.b, bar.c, bar.d].sort((p, q) => p - q);
      const short = links[0] + links[3] - links[1] - links[2];
      const wild = Math.max(0, Math.abs(x[3]) - 12) + Math.max(0, Math.abs(x[4]) - 12) + Math.max(0, links[3] - 12);
      if (bar.a > links[0]) return 3 + (bar.a - links[0]) + wild;
      if (short > 0) return 2 + short + wild;
      const c = couplerCurve(bar, 72);
      return c ? fit(resample(c, N), target).error + 0.1 * wild : 2;
    };
    const x0 = [0.6 + 0.8 * rand(), 0.6 + 0.8 * rand(), 0.6 + 0.8 * rand(), 3 * rand() - 0.5, 3 * rand() - 1.5];
    const keep = (r: { x: number[]; f: number; evals: number }): void => {
      if (r.f >= 2 || (best && r.f >= best.fit.error)) return;
      const bar = decode(r.x, branch);
      const c = couplerCurve(bar, 360);
      if (!c) return;
      best = { bar, fit: fit(resample(c, N), target), evals: evals + r.evals };
      opt.report?.(best);
    };
    const r = cma(cost, x0, 0.5, rand, { maxEvals: opt.evals ?? 2400, target: opt.target ?? 0.002, lambda: 14, report: keep });
    keep(r);
    evals += r.evals;
    if (best && best.fit.error <= (opt.target ?? 0.002)) break;
  }
  if (!best) throw new Error('no crank-rocker found');
  return { ...best, evals };
}

/** A point of the linkage's own frame in the plane of the fitted path. */
export function place(f: Fit, p: V2): V2 {
  const k = f.scale * Math.cos(f.turn), s = f.scale * Math.sin(f.turn);
  return [f.shift[0] + k * p[0] - s * p[1], f.shift[1] + s * p[0] + k * p[1]];
}
