import { orient2d } from './predicates.ts';
import { at, bbox, deriv, nearest, piece, type Box, type Seg, type V2 } from './seg.ts';

/** Parameter pairs where two segments meet, to within `tol` in distance. */
export function intersect(s: Seg, t: Seg, tol: number): [number, number][] {
  const out: [number, number][] = [];
  const push = (u: number, v: number): void => {
    const p = at(s, u);
    if (out.some(([a]) => { const q = at(s, a); return Math.hypot(p[0] - q[0], p[1] - q[1]) < tol; })) return;
    out.push([u, v]);
  };
  // Ends lying on the other curve come first: they also cover overlapping pieces.
  for (const u of [0, 1]) { const n = nearest(t, at(s, u)); if (n.d <= tol) push(u, n.u); }
  for (const v of [0, 1]) { const n = nearest(s, at(t, v)); if (n.d <= tol) push(n.u, v); }
  if (s.k === 'L' && t.k === 'L') {
    const a = orient2d(s.a[0], s.a[1], s.b[0], s.b[1], t.a[0], t.a[1]);
    const b = orient2d(s.a[0], s.a[1], s.b[0], s.b[1], t.b[0], t.b[1]);
    const c = orient2d(t.a[0], t.a[1], t.b[0], t.b[1], s.a[0], s.a[1]);
    const d = orient2d(t.a[0], t.a[1], t.b[0], t.b[1], s.b[0], s.b[1]);
    if (a * b < 0 && c * d < 0) {
      const d1 = deriv(s, 0), d2 = deriv(t, 0), n = d1[0] * d2[1] - d1[1] * d2[0];
      const u = ((t.a[0] - s.a[0]) * d2[1] - (t.a[1] - s.a[1]) * d2[0]) / n;
      // Nearly collinear lines cross at an ill-determined place, so read the partner parameter off the point.
      const q = nearest(t, at(s, u));
      if (u > 0 && u < 1 && q.d <= tol) push(u, q.u);
    }
    return out;
  }
  if (s.k === 'B' || t.k === 'B') {
    subdivide(s, t, tol, push);
    return out;
  }
  const points = s.k === 'A' && t.k === 'A' ? circleCircle(s.c, s.r, t.c, t.r)
    : s.k === 'A' && t.k === 'L' ? lineCircle(t.a, t.b, s.c, s.r)
      : s.k === 'L' && t.k === 'A' ? lineCircle(s.a, s.b, t.c, t.r) : [];
  for (const p of points) {
    const a = nearest(s, p), b = nearest(t, p);
    if (a.d <= tol && b.d <= tol) push(a.u, b.u);
  }
  return out;
}

function lineCircle(a: V2, b: V2, c: V2, r: number): V2[] {
  const dx = b[0] - a[0], dy = b[1] - a[1], n = Math.hypot(dx, dy);
  if (n === 0) return [];
  const ux = dx / n, uy = dy / n;
  const along = (c[0] - a[0]) * ux + (c[1] - a[1]) * uy;
  const off = (c[0] - a[0]) * uy - (c[1] - a[1]) * ux;
  const h2 = (r - Math.abs(off)) * (r + Math.abs(off));
  const foot: V2 = [a[0] + along * ux, a[1] + along * uy];
  if (h2 < -1e-9 * r * r) return [];
  const h = Math.sqrt(Math.max(0, h2));
  return [[foot[0] - h * ux, foot[1] - h * uy], [foot[0] + h * ux, foot[1] + h * uy]];
}

function circleCircle(c: V2, r: number, d: V2, q: number): V2[] {
  const dx = d[0] - c[0], dy = d[1] - c[1], n = Math.hypot(dx, dy);
  if (n < 1e-12 * (r + q)) return [];
  const a = (n * n + (r - q) * (r + q)) / (2 * n);
  const h2 = (r - a) * (r + a);
  if (h2 < -1e-9 * r * r) return [];
  const h = Math.sqrt(Math.max(0, h2));
  const x = c[0] + a * dx / n, y = c[1] + a * dy / n;
  return [[x - h * dy / n, y + h * dx / n], [x + h * dy / n, y - h * dx / n]];
}

const apart = (a: Box, b: Box, tol: number): boolean => a[0] > b[2] + tol || b[0] > a[2] + tol || a[1] > b[3] + tol || b[1] > a[3] + tol;

/** Bounding-box subdivision down to short pieces, then Newton. */
function subdivide(s: Seg, t: Seg, tol: number, push: (u: number, v: number) => void): void {
  let pairs: { a: Seg; b: Seg; u0: number; u1: number; v0: number; v1: number }[] = [{ a: s, b: t, u0: 0, u1: 1, v0: 0, v1: 1 }];
  for (let depth = 0; depth < 10; depth++) {
    const next: typeof pairs = [];
    for (const p of pairs) {
      if (apart(bbox(p.a), bbox(p.b), tol)) continue;
      const um = (p.u0 + p.u1) / 2, vm = (p.v0 + p.v1) / 2;
      const A: [Seg, number, number][] = [[piece(p.a, 0, 0.5), p.u0, um], [piece(p.a, 0.5, 1), um, p.u1]];
      const B: [Seg, number, number][] = [[piece(p.b, 0, 0.5), p.v0, vm], [piece(p.b, 0.5, 1), vm, p.v1]];
      for (const [a, u0, u1] of A) {
        const ba = bbox(a);
        for (const [b, v0, v1] of B) if (!apart(ba, bbox(b), tol)) next.push({ a, b, u0, u1, v0, v1 });
      }
    }
    pairs = next;
    if (pairs.length === 0) return;
    if (pairs.length > 300) break; // overlapping curves; their ends have been recorded already
    if (depth >= 5 && pairs.length < 4) break;
  }
  if (pairs.length > 300) return;
  for (const p of pairs) {
    let u = (p.u0 + p.u1) / 2, v = (p.v0 + p.v1) / 2;
    for (let it = 0; it < 25; it++) {
      const a = at(s, u), b = at(t, v), da = deriv(s, u), db = deriv(t, v);
      const det = da[0] * -db[1] + db[0] * da[1];
      if (Math.abs(det) < 1e-14 * (Math.hypot(da[0], da[1]) * Math.hypot(db[0], db[1]) + 1e-30)) break;
      const rx = b[0] - a[0], ry = b[1] - a[1];
      const du = (rx * -db[1] + db[0] * ry) / det, dv = (da[0] * ry - da[1] * rx) / det;
      u = Math.min(1, Math.max(0, u + du));
      v = Math.min(1, Math.max(0, v + dv));
      if (Math.abs(du) + Math.abs(dv) < 1e-15) break;
    }
    const a = at(s, u), b = at(t, v);
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol) push(u, v);
  }
}
