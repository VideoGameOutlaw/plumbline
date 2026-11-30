import type { E, Graph } from '../ad/graph.ts';

/** Clamped uniform knots over [0, 1]. */
export function clampedKnots(count: number, degree: number): number[] {
  const spans = count - degree;
  const k: number[] = [];
  for (let i = 0; i <= degree; i++) k.push(0);
  for (let i = 1; i < spans; i++) k.push(i / spans);
  for (let i = 0; i <= degree; i++) k.push(1);
  return k;
}

type H = [E, E, E];

/** de Boor on homogeneous expression points, inside knot span `s`. */
function deBoor(g: Graph, P: H[], knots: number[], p: number, s: number, u: E): H {
  const d: H[] = [];
  for (let j = 0; j <= p; j++) d.push(P[j + s - p]);
  for (let r = 1; r <= p; r++) {
    for (let j = p; j >= r; j--) {
      const lo = knots[j + s - p], hi = knots[j + 1 + s - r];
      const a = g.mul(g.num(1 / (hi - lo)), g.sub(u, g.num(lo)));
      const b = g.sub(g.one, a);
      d[j] = [0, 1, 2].map((k) => g.add(g.mul(b, d[j - 1][k]), g.mul(a, d[j][k]))) as H;
    }
  }
  return d[p];
}

/** Control points of the derivative B-spline, which lives on the knots without their ends. */
function derivative(g: Graph, P: H[], knots: number[], p: number): H[] {
  const out: H[] = [];
  for (let i = 0; i + 1 < P.length; i++) {
    const h = knots[i + p + 1] - knots[i + 1];
    out.push([0, 1, 2].map((k) => g.mul(g.num(p / h), g.sub(P[i + 1][k], P[i][k]))) as H);
  }
  return out;
}

export interface SplineExpr { x: E; y: E; dx: E; dy: E; ddx: E; ddy: E }

/**
 * Point, first and second derivative of a rational B-spline as expressions of the
 * control points and of the parameter u, for one knot span.
 */
export function splineSpan(g: Graph, xs: E[], ys: E[], w: number[], degree: number, span: number, u: E): SplineExpr {
  const knots = clampedKnots(xs.length, degree);
  const s = span + degree;
  const P0: H[] = xs.map((x, i) => [g.mul(g.num(w[i]), x), g.mul(g.num(w[i]), ys[i]), g.num(w[i])]);
  const A = deBoor(g, P0, knots, degree, s, u);
  const P1 = derivative(g, P0, knots, degree);
  const k1 = knots.slice(1, -1);
  const A1 = deBoor(g, P1, k1, degree - 1, s - 1, u);
  const A2: H = degree >= 2
    ? deBoor(g, derivative(g, P1, k1, degree - 1), k1.slice(1, -1), degree - 2, s - 2, u)
    : [g.zero, g.zero, g.zero];
  const x = g.div(A[0], A[2]), y = g.div(A[1], A[2]);
  const d = (k: 0 | 1, c: E): E => g.div(g.sub(A1[k], g.mul(A1[2], c)), A[2]);
  const dx = d(0, x), dy = d(1, y);
  const dd = (k: 0 | 1, c: E, dc: E): E =>
    g.div(g.sub(g.sub(A2[k], g.mul(A2[2], c)), g.mul(g.mul(g.num(2), A1[2]), dc)), A[2]);
  return { x, y, dx, dy, ddx: dd(0, x, dx), ddy: dd(1, y, dy) };
}

/** The same, over all spans, choosing the span from the value of u. */
export function splineAt(g: Graph, xs: E[], ys: E[], w: number[], degree: number, u: E): SplineExpr {
  const spans = xs.length - degree;
  let acc = splineSpan(g, xs, ys, w, degree, spans - 1, u);
  for (let s = spans - 2; s >= 0; s--) {
    const here = splineSpan(g, xs, ys, w, degree, s, u);
    const inside = g.sub(g.num((s + 1) / spans), u);
    acc = {
      x: g.sel(inside, here.x, acc.x), y: g.sel(inside, here.y, acc.y),
      dx: g.sel(inside, here.dx, acc.dx), dy: g.sel(inside, here.dy, acc.dy),
      ddx: g.sel(inside, here.ddx, acc.ddx), ddy: g.sel(inside, here.ddy, acc.ddy),
    };
  }
  return acc;
}

/** Numeric rational Bezier pieces of the spline, by repeated knot insertion. */
export function splineToBeziers(pts: ReadonlyArray<readonly [number, number, number]>, degree: number): [number, number, number][][] {
  type P = [number, number, number];
  let P: P[] = pts.map(([x, y, w]) => [x * w, y * w, w]);
  let k = clampedKnots(pts.length, degree);
  const inner = [...new Set(k)].slice(1, -1);
  for (const u of inner) {
    let mult = k.filter((q) => q === u).length;
    for (; mult < degree; mult++) {
      let s = 0;
      while (!(k[s] <= u && u < k[s + 1])) s++;
      const Q: P[] = [];
      for (let i = 0; i <= P.length; i++) {
        if (i <= s - degree) Q.push(P[i]);
        else if (i > s - mult) Q.push(P[i - 1]);
        else {
          const a = (u - k[i]) / (k[i + degree] - k[i]);
          Q.push([0, 1, 2].map((c) => (1 - a) * P[i - 1][c] + a * P[i][c]) as P);
        }
      }
      P = Q;
      k = [...k.slice(0, s + 1), u, ...k.slice(s + 1)];
    }
  }
  const out: P[][] = [];
  for (let i = 0; i + degree < P.length; i += degree) {
    out.push(P.slice(i, i + degree + 1).map(([x, y, w]) => [x / w, y / w, w] as P));
  }
  return out;
}
