import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boolean, contains, faces } from '../src/geom/arrange.ts';
import { offset, roundCorners } from '../src/geom/offset.ts';
import { areaOf, at, lengthOf, moments, outline, piece, type Region, type Seg, type V2, type V3 } from '../src/geom/seg.ts';
import { intersect } from '../src/geom/intersect.ts';
import { clampedKnots, splineToBeziers, splineAt } from '../src/model/spline.ts';
import { Graph } from '../src/ad/graph.ts';
import { Tape } from '../src/ad/tape.ts';
import { rng } from './helpers.ts';

const poly = (...p: V2[]): Seg[] => p.map((a, i) => ({ k: 'L', a, b: p[(i + 1) % p.length] }));
const rect = (x: number, y: number, w: number, h: number): Seg[] => poly([x, y], [x + w, y], [x + w, y + h], [x, y + h]);
const circle = (x: number, y: number, r: number): Seg[] => [{ k: 'A', c: [x, y], r, t0: 0, sw: 2 * Math.PI }];
const area = (g: Region): number => moments(g).area;
const near = (a: number, b: number, eps: number, what = ''): void => assert.ok(Math.abs(a - b) <= eps, `${what} ${a} vs ${b}`);

/** Star-shaped loop of lines, arcs and cubics around a centre. */
function blob(r: () => number, cx: number, cy: number, size: number): Seg[] {
  const n = 3 + Math.floor(r() * 6);
  const p: V2[] = Array.from({ length: n }, (_, i) => {
    const t = 2 * Math.PI * (i + 0.6 * r()) / n, q = size * (0.5 + 0.5 * r());
    return [cx + q * Math.cos(t), cy + q * Math.sin(t)];
  });
  return p.map((a, i): Seg => {
    const b = p[(i + 1) % n], k = r();
    if (k < 0.4) return { k: 'L', a, b };
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, dx = b[0] - a[0], dy = b[1] - a[1];
    if (k < 0.7) { // an arc bulging outward
      const h = 0.1 + 0.3 * r(), L = Math.hypot(dx, dy), rad = L * (h * h + 0.25) / (2 * h), d = rad - h * L;
      const c: V2 = [mx - dy / L * d, my + dx / L * d];
      const t0 = Math.atan2(a[1] - c[1], a[0] - c[0]);
      let sw = Math.atan2(b[1] - c[1], b[0] - c[0]) - t0;
      while (sw < 0) sw += 2 * Math.PI;
      return { k: 'A', c, r: rad, t0, sw };
    }
    const w = (): V3 => [mx + dx * (r() - 0.5) * 0.4 + dy * 0.2 * r(), my + dy * (r() - 0.5) * 0.4 - dx * 0.2 * r(), 0.5 + r()];
    return { k: 'B', p: [[a[0], a[1], 1], w(), w(), [b[0], b[1], 1]] };
  });
}

function identities(A: Region, B: Region, tol: number, label: string): void {
  const a = area(A), b = area(B);
  const u = area(boolean(A, B, 'union')), i = area(boolean(A, B, 'intersect'));
  const s = area(boolean(A, B, 'subtract')), t = area(boolean(B, A, 'subtract')), x = area(boolean(A, B, 'xor'));
  near(u + i, a + b, tol, `${label} inclusion-exclusion`);
  near(s, a - i, tol, `${label} A-B`);
  near(t, b - i, tol, `${label} B-A`);
  near(x, u - i, tol, `${label} xor`);
  assert.ok(i >= -tol && i <= Math.min(a, b) + tol && u >= Math.max(a, b) - tol, label);
}

test('boolean area identities on 800 pairs of curved shapes', () => {
  const r = rng(101);
  for (let k = 0; k < 800; k++) {
    identities([blob(r, 0, 0, 10)], [blob(r, 12 * (r() - 0.5), 12 * (r() - 0.5), 4 + 8 * r())], 2e-5, `pair ${k}`);
  }
});

test('boolean area identities on 2500 degenerate pairs on a small grid', () => {
  const r = rng(202);
  const any = (): Region => {
    const x = Math.floor(r() * 5), y = Math.floor(r() * 5), w = 1 + Math.floor(r() * 4), h = 1 + Math.floor(r() * 4);
    const k = r();
    if (k < 0.5) return [rect(x, y, w, h)];
    if (k < 0.75) return [poly([x, y], [x + w, y], [x, y + h])];
    return [circle(x, y, w)];
  };
  for (let k = 0; k < 2500; k++) identities(any(), any(), 1e-6, `grid ${k}`);
});

test('booleans of three shapes obey De Morgan and distribute', () => {
  const r = rng(303);
  for (let k = 0; k < 150; k++) {
    const A: Region = [blob(r, 0, 0, 10)], B: Region = [blob(r, 4, 1, 8)], C: Region = [blob(r, -2, 5, 7)];
    const l = area(boolean(A, boolean(B, C, 'union'), 'subtract'));
    const m = area(boolean(boolean(A, B, 'subtract'), boolean(A, C, 'subtract'), 'intersect'));
    near(l, m, 2e-5, `case ${k}`);
    near(area(boolean(A, boolean(B, C, 'union'), 'intersect')),
      area(boolean(boolean(A, B, 'intersect'), boolean(A, C, 'intersect'), 'union')), 2e-5, `case ${k}`);
  }
});

test('lens of two circles has its closed-form area', () => {
  for (const d of [0.5, 5, 10, 12.3, 15]) {
    const R = 10, q = 6;
    const i = boolean([circle(0, 0, R)], [circle(d, 0, q)], 'intersect');
    let want: number;
    if (d >= R + q) want = 0;
    else if (d <= R - q) want = Math.PI * q * q;
    else {
      const a = Math.acos((d * d + R * R - q * q) / (2 * d * R)), b = Math.acos((d * d + q * q - R * R) / (2 * d * q));
      want = R * R * (a - Math.sin(2 * a) / 2) + q * q * (b - Math.sin(2 * b) / 2);
    }
    near(area(i), want, 1e-9, `d=${d}`);
  }
});

test('moments of rectangle, disc, ring and quarter disc', () => {
  const m = moments([rect(3, 4, 6, 2)]);
  near(m.area, 12, 1e-12); near(m.cx, 6, 1e-12); near(m.cy, 5, 1e-12);
  near(m.ixx, 6 * 8 / 12, 1e-10); near(m.iyy, 2 * 216 / 12, 1e-10); near(m.ixy, 0, 1e-10); near(m.perimeter, 16, 1e-12);
  const ring = boolean([circle(7, -2, 5)], [circle(7, -2, 3)], 'subtract');
  const q = moments(ring);
  near(q.area, Math.PI * 16, 1e-10); near(q.ixx, Math.PI / 4 * (625 - 81), 1e-8); near(q.cx, 7, 1e-10);
  const quarter = moments([[{ k: 'L', a: [0, 0], b: [2, 0] }, { k: 'A', c: [0, 0], r: 2, t0: 0, sw: Math.PI / 2 }, { k: 'L', a: [0, 2], b: [0, 0] }]]);
  near(quarter.cx, 8 / (3 * Math.PI), 1e-12);
  near(quarter.ixy, 2 - Math.PI * (8 / (3 * Math.PI)) ** 2, 1e-12);
});

test('offset of convex shapes follows Steiner', () => {
  const r = rng(404);
  for (let k = 0; k < 60; k++) {
    const n = 3 + Math.floor(r() * 6);
    const ang = Array.from({ length: n }, (_, i) => 2 * Math.PI * (i + 0.5 * r()) / n);
    const P = poly(...ang.map((t): V2 => [20 * Math.cos(t), 13 * Math.sin(t)]));
    const m = moments([P]), d = 0.5 + 5 * r();
    near(area(offset([P], d)), m.area + m.perimeter * d + Math.PI * d * d, 1e-5);
  }
  near(area(offset([rect(0, 0, 10, 6)], -2)), 12, 1e-8);
  assert.equal(offset([rect(0, 0, 10, 6)], -3.1).length, 0);
  // A dumbbell falls in two when shrunk past its neck.
  const bell = boolean(boolean([rect(0, 0, 10, 10)], [rect(20, 0, 10, 10)], 'union'), [rect(9, 4, 12, 2)], 'union');
  const cut = offset(bell, -1.5);
  assert.equal(cut.length, 2);
  // Each square keeps 7 x 7 plus the sliver its side bulges into the mouth of the neck.
  const sliver = 2 * (1.5 - (0.5 * Math.sqrt(1.25) + 1.125 * Math.asin(1 / 1.5)));
  near(area(cut), 2 * (49 + sliver), 1e-7);
  near(area(offset(boolean([circle(0, 0, 10)], [circle(0, 0, 4)], 'subtract'), 1)), Math.PI * (121 - 9), 1e-8);
});

test('rounding corners removes the four corner slivers', () => {
  near(area(roundCorners([rect(0, 0, 20, 10)], 2)), 200 - (4 - Math.PI) * 4, 1e-6);
  const ell: Region = [poly([0, 0], [20, 0], [20, 8], [8, 8], [8, 20], [0, 20])];
  // five convex corners lose (1 - pi/4) r^2 each, the concave one gains as much
  near(area(roundCorners(ell, 2)), area(ell) - 4 * (4 - Math.PI), 1e-5);
});

test('spline offset keeps its distance', () => {
  const S: Seg = { k: 'B', p: [[0, 0, 1], [10, -12, 1], [25, -8, 1], [30, 0, 1]] };
  const R: Region = [[S, { k: 'L', a: [30, 0], b: [0, 0] }]];
  for (const loop of offset(R, 2)) for (const s of loop) if (s.k === 'B') {
    for (const u of [0.1, 0.5, 0.9]) {
      const p = at(s, u);
      let d = Infinity;
      for (let i = 0; i <= 4000; i++) { const q = at(S, i / 4000); d = Math.min(d, Math.hypot(q[0] - p[0], q[1] - p[1])); }
      near(d, 2, 1e-4);
    }
  }
});

test('faces of a grid of lines, with an island', () => {
  const lines: Seg[] = [];
  for (let i = 0; i <= 3; i++) lines.push({ k: 'L', a: [i * 10, -2], b: [i * 10, 32] }, { k: 'L', a: [-2, i * 10], b: [32, i * 10] });
  const f = faces([...lines, ...circle(5, 5, 2)]);
  assert.equal(f.length, 10); // nine cells, whose overhanging stubs are peeled, and the disc
  near(f.reduce((s, q) => s + area(q), 0), 900, 1e-6);
  assert.equal(f.filter((q) => q.length === 2).length, 1);
  assert.ok(f.some((q) => q.length === 2 && contains(q, [1, 1]) && !contains(q, [5, 5])));
});

test('line-spline intersections lie on both curves', () => {
  const r = rng(7);
  let hits = 0;
  for (let k = 0; k < 300; k++) {
    const b = blob(r, 0, 0, 10).find((s) => s.k === 'B');
    if (!b) continue;
    const l: Seg = { k: 'L', a: [20 * (r() - 0.5), -20], b: [20 * (r() - 0.5), 20] };
    const brute = outline([piece(b, 0, 0.5), piece(b, 0.5, 1)], 1e-3);
    const f = (p: V2): number => (l.b[0] - l.a[0]) * (p[1] - l.a[1]) - (l.b[1] - l.a[1]) * (p[0] - l.a[0]);
    let want = 0;
    for (let i = 0; i + 1 < brute.length; i++) if (f(brute[i]) < 0 !== f(brute[i + 1]) < 0) want++;
    const got = intersect(b, l, 1e-9);
    assert.equal(got.length, want);
    for (const [u, v] of got) { const p = at(b, u), q = at(l, v); near(Math.hypot(p[0] - q[0], p[1] - q[1]), 0, 1e-9); hits++; }
  }
  assert.ok(hits > 50);
});

test('spline expressions, Bezier pieces and knots agree; a weighted quadratic is a circle', () => {
  assert.deepEqual(clampedKnots(5, 3), [0, 0, 0, 0, 0.5, 1, 1, 1, 1]);
  const r = rng(12);
  for (let k = 0; k < 40; k++) {
    const n = 4 + Math.floor(r() * 5);
    const P = Array.from({ length: n }, (): V3 => [40 * r(), 40 * r(), 0.5 + r()]);
    const bz = splineToBeziers(P, 3);
    assert.equal(bz.length, n - 3);
    const g = new Graph();
    const u = g.variable(0);
    const s = splineAt(g, P.map((p) => g.num(p[0])), P.map((p) => g.num(p[1])), P.map((p) => p[2]), 3, u);
    const tape = new Tape(g, [s.x, s.y, s.dx, s.ddx]);
    for (let i = 0; i < n - 3; i++) for (const q of [0.2, 0.7]) {
      const at1 = (i + q) / (n - 3);
      const [x, y, dx, ddx] = tape.run([at1]).slice();
      const p = at({ k: 'B', p: bz[i] }, q);
      near(x, p[0], 1e-10); near(y, p[1], 1e-10);
      const h = 1e-6, a = tape.run([at1 - h]).slice(), b = tape.run([at1 + h]).slice();
      near(dx, (b[0] - a[0]) / (2 * h), 1e-3 * Math.max(1, Math.abs(dx)));
      near(ddx, (b[2] - a[2]) / (2 * h), 1e-3 * Math.max(1, Math.abs(ddx)));
    }
  }
  const arc: Seg = { k: 'B', p: [[1, 0, 1], [1, 1, Math.SQRT1_2], [0, 1, 1]] };
  for (let i = 0; i <= 10; i++) { const p = at(arc, i / 10); near(Math.hypot(p[0], p[1]), 1, 1e-14); }
  near(lengthOf(arc), Math.PI / 2, 1e-10);
  near(areaOf([arc, { k: 'L', a: [0, 1], b: [0, 0] }, { k: 'L', a: [0, 0], b: [1, 0] }]), Math.PI / 4, 1e-10);
});
