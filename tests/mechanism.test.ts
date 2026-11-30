import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Sk, rng } from './helpers.ts';
import { System } from '../src/solve/system.ts';
import { solve } from '../src/solve/newton.ts';
import { advance, derivatives, state } from '../src/mech/kinematics.ts';
import { indexOf, pos } from '../src/model/geometry.ts';
import { SAMPLES } from '../src/model/samples.ts';
import type { BodyEnt, Doc } from '../src/model/types.ts';
import { camOutline, camPitch, gearOutline, gearRadii, placed, toothHalfAngle } from '../src/mech/outlines.ts';
import { cma, jacobiEigen } from '../src/mech/cma.ts';
import { couplerCurve, fit, place, position, resample, synthesize, type FourBar } from '../src/mech/fourbar.ts';
import { boolean } from '../src/geom/arrange.ts';
import { moments, type Seg, type V2 } from '../src/geom/seg.ts';

const near = (a: number, b: number, eps: number, what = ''): void => assert.ok(Math.abs(a - b) <= eps, `${what} ${a} vs ${b}`);

function fourBar(a: number, b: number, c: number, d: number, th0: number): { s: Sk; p: string[] } {
  const s = new Sk();
  const q = position({ a, b, c, d, px: 0, py: 0, branch: 1 }, th0);
  assert.ok(q);
  const p = [s.pt(0, 0, true), s.pt(q.A[0], q.A[1]), s.pt(q.B[0], q.B[1]), s.pt(d, 0, true)];
  const crank = s.line(p[0], p[1]);
  s.con('distance', [p[0], p[1]], a); s.con('distance', [p[1], p[2]], b); s.con('distance', [p[2], p[3]], c);
  s.con('motor', [crank], `${th0 * 180 / Math.PI} + 360*t`);
  return { s, p };
}

/** Freudenstein's equation: K1 cos(phi) - K2 cos(theta) + K3 = cos(theta - phi). */
test('four-bar angles satisfy Freudenstein, speeds its derivative', () => {
  const r = rng(6);
  let runs = 0;
  while (runs < 12) {
    const a = 5 + 10 * r(), L = [0, 1, 2].map(() => 15 + 40 * r());
    const [b, c, d] = L, all = [a, b, c, d].sort((p, q) => p - q);
    if (all[0] !== a || all[0] + all[3] > all[1] + all[2] - 1) continue; // crank-rockers only
    runs++;
    const { s, p } = fourBar(a, b, c, d, 0.4);
    const sys = new System(s.doc), x = sys.read(s.doc, 0);
    assert.ok(solve(sys, x).ok);
    for (let k = 1; k <= 24; k++) {
      assert.ok(advance(sys, x, k / 24), 'passes');
      const th = Math.atan2(x[sys.varOf(p[1], 'y')], x[sys.varOf(p[1], 'x')]);
      const bx = x[sys.varOf(p[2], 'x')] - d, by = x[sys.varOf(p[2], 'y')];
      const phi = Math.atan2(by, bx);
      near(d / a * Math.cos(phi) - d / c * Math.cos(th) + (a * a - b * b + c * c + d * d) / (2 * a * c), Math.cos(th - phi), 1e-8);
      // Same branch as the closed form all the way round.
      const q = position({ a, b, c, d, px: 0, py: 0, branch: 1 }, th);
      assert.ok(q); near(q.B[0] - d, bx, 1e-7); near(q.B[1], by, 1e-7);
      const { v, a: acc } = derivatives(sys, x);
      const w2 = 2 * Math.PI, vx = v[sys.varOf(p[2], 'x')], vy = v[sys.varOf(p[2], 'y')];
      const om = (bx * vy - by * vx) / (c * c);
      // d/dt of Freudenstein
      const num = d / c * Math.sin(th) * w2 + Math.sin(th - phi) * w2, den = d / a * Math.sin(phi) + Math.sin(th - phi);
      near(om * den, num, 1e-6 * Math.max(1, Math.abs(num)), 'rocker speed');
      // Acceleration against a central difference of the closed form.
      const h = 1e-4, at = (t: number): V2 => (position({ a, b, c, d, px: 0, py: 0, branch: 1 }, th + w2 * t) as { B: V2 }).B;
      const [f, g, e] = [at(-h), at(0), at(h)];
      near(acc[sys.varOf(p[2], 'x')], (f[0] - 2 * g[0] + e[0]) / (h * h), 1e-3 * (1 + Math.abs(acc[sys.varOf(p[2], 'x')])));
    }
  }
});

test('slider-crank matches its closed form', () => {
  const s = new Sk();
  const o = s.pt(0, 0, true), far = s.pt(90, 0, true), c = s.pt(10, 0), w = s.pt(45, 0);
  const rail = s.line(o, far), crank = s.line(o, c);
  s.con('distance', [o, c], 10); s.con('distance', [c, w], 35); s.con('pointOn', [w, rail]); s.con('motor', [crank], '360*t');
  const sys = new System(s.doc), x = sys.read(s.doc, 0);
  assert.ok(solve(sys, x).ok);
  for (let k = 1; k <= 40; k++) {
    assert.ok(advance(sys, x, k / 40));
    const th = 2 * Math.PI * k / 40, S = Math.sqrt(35 * 35 - 100 * Math.sin(th) ** 2), om = 2 * Math.PI;
    near(x[sys.varOf(w, 'x')], 10 * Math.cos(th) + S, 1e-8);
    near(derivatives(sys, x).v[sys.varOf(w, 'x')], om * (-10 * Math.sin(th) - 100 * Math.sin(th) * Math.cos(th) / S), 1e-6);
  }
});

test('dead centre is seen as singular', () => {
  const s = new Sk(); // double rocker driven from the side that locks
  const a = 30, b = 20, c = 20, d = 40;
  // crank angle where coupler and rocker line up
  const th = Math.acos((a * a + d * d - (b + c) ** 2) / (2 * a * d));
  const { s: k, p } = fourBar(a, b, c, d, th - 0.5);
  void s;
  const m = k.doc.constraints[3];
  m.value = `${(th - 0.5) * 180 / Math.PI} + ${0.5 * 180 / Math.PI}*t`;
  const sys = new System(k.doc), x = sys.read(k.doc, 0);
  assert.ok(solve(sys, x).ok);
  const start = state(sys, x).health;
  assert.ok(advance(sys, x, 0.9999));
  assert.ok(state(sys, x).health < 0.05 * start);
  assert.equal(advance(sys, x, 1.2), false);
  assert.ok(Math.abs(x[sys.varOf(p[1], 'x')]) < 1e3);
});

const poly = (p: V2[]): Seg[] => p.map((a, i) => ({ k: 'L', a, b: p[(i + 1) % p.length] }));
const turn = (p: V2[], t: number, c: V2): V2[] => p.map(([x, y]) => [c[0] + x * Math.cos(t) - y * Math.sin(t), c[1] + x * Math.sin(t) + y * Math.cos(t)]);

test('involute flanks are normal to the base circle and meshed gears do not overlap', () => {
  const gear = { kind: 'gear' as const, module: 4, teeth: 17, pressure: 20 };
  const { base, pitch } = gearRadii(gear);
  near(toothHalfAngle(gear, pitch), Math.PI / 34, 1e-12);
  for (const r of [base * 1.02, pitch, pitch + 3]) {
    const h = 1e-6, f = (q: number): V2 => [q * Math.cos(toothHalfAngle(gear, q)), q * Math.sin(toothHalfAngle(gear, q))];
    const p = f(r), a = f(r - h), b = f(r + h), t = [b[0] - a[0], b[1] - a[1]], n = Math.hypot(t[0], t[1]);
    // The normal at an involute point is tangent to the base circle: its distance from the centre is the base radius.
    near(Math.abs(p[0] * t[0] + p[1] * t[1]) / n, base, 1e-5);
  }
  for (const [n1, n2] of [[17, 25], [20, 31]]) {
    const s = new Sk();
    const o = s.pt(0, 0, true), q = s.pt(2 * (n1 + n2), 0, true);
    const g1 = { kind: 'gear' as const, module: 4, teeth: n1, pressure: 20 }, g2 = { ...g1, teeth: n2 };
    s.add({ id: 'a', type: 'body', c: o, angle: 0, shape: g1 });
    s.add({ id: 'b', type: 'body', c: q, angle: 0.1, shape: g2 });
    s.con('motor', ['a'], '360*t'); s.con('mesh', ['a', 'b']);
    const sys = new System(s.doc), x = sys.read(s.doc, 0);
    assert.ok(solve(sys, x).ok);
    const b0 = x[sys.varOf('b', 'angle')];
    for (let k = 1; k <= 8; k++) {
      assert.ok(advance(sys, x, 0.013 * k, { maxStep: 0.01 }));
      const ta = x[sys.varOf('a', 'angle')], tb = x[sys.varOf('b', 'angle')];
      near(tb - b0, -(n1 / n2) * ta, 1e-9, 'ratio');
      const lap = boolean([poly(turn(gearOutline(g1, 24), ta, [0, 0]))], [poly(turn(gearOutline(g2, 24), tb, [2 * (n1 + n2), 0]))], 'intersect');
      // Touching flanks, approximated by chords, may share slivers; a wrong phase shares whole teeth.
      assert.ok(moments(lap).area < 0.02, `overlap ${moments(lap).area}`);
    }
  }
});

test('planetary train obeys the Willis equation', () => {
  const s = new Sk();
  const [ns, np] = [18, 15], nr = ns + 2 * np, m = 2, R = m * (ns + np) / 2;
  const o = s.pt(0, 0, true), q = s.pt(R, 0), arm = s.line(o, q);
  const g = (teeth: number, internal = false) => ({ kind: 'gear' as const, module: m, teeth, pressure: 20, internal });
  s.add({ id: 'sun', type: 'body', c: o, angle: 0, shape: g(ns) });
  s.add({ id: 'pla', type: 'body', c: q, angle: 0, shape: g(np) });
  s.add({ id: 'rin', type: 'body', c: o, angle: 0, shape: g(nr, true) });
  s.con('distance', [arm], R); s.con('motor', ['rin'], '0'); s.con('motor', [arm], '360*t'); s.con('mesh', ['sun', 'pla']); s.con('mesh', ['pla', 'rin']);
  const sys = new System(s.doc), x = sys.read(s.doc, 0);
  assert.ok(solve(sys, x).ok);
  const s0 = x[sys.varOf('sun', 'angle')];
  for (let k = 1; k <= 20; k++) assert.ok(advance(sys, x, k / 20));
  near(x[sys.varOf('sun', 'angle')] - s0, 2 * Math.PI * (1 + nr / ns), 1e-7);
});

test('cam surface keeps the roller radius from the roller centre', () => {
  const cam = { kind: 'cam' as const, base: 30, lift: 8, lobes: 1, power: 2, roller: 6 };
  const pts = camOutline(cam, 2000);
  for (const f of [0, 0.7, 2, 3.5, 5.9]) {
    const c: V2 = [camPitch(cam, f) * Math.cos(f), camPitch(cam, f) * Math.sin(f)];
    near(Math.min(...pts.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1]))), 6, 1e-3);
  }
});

test('Jacobi eigenvectors rebuild the matrix; CMA-ES solves sphere and Rosenbrock', () => {
  const r = rng(2), n = 5, B = Array.from({ length: n }, () => Array.from({ length: n }, () => r() - 0.5));
  const A = B.map((_, i) => B.map((__, j) => B.reduce((s, row) => s + row[i] * row[j], 0)));
  const { values, V } = jacobiEigen(A);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) near(values.reduce((s, l, k) => s + V[i][k] * l * V[j][k], 0), A[i][j], 1e-12);
  const sphere = cma((x) => x.reduce((s, v, i) => s + (i + 1) * v * v, 0), [3, 3, 3, 3, 3], 1, r, { maxEvals: 4000 });
  assert.ok(sphere.f < 1e-10, String(sphere.f));
  const rosen = cma((x) => 100 * (x[1] - x[0] ** 2) ** 2 + (1 - x[0]) ** 2, [-1.2, 1], 0.5, r, { maxEvals: 6000 });
  near(rosen.x[0], 1, 1e-4);
});

test('synthesis recovers the coupler curve of a hidden linkage', () => {
  const bars: FourBar[] = [
    { a: 1, b: 2.6, c: 2.4, d: 2.1, px: 1.4, py: 1.1, branch: 1 },
    { a: 1, b: 3.1, c: 2.2, d: 2.9, px: 2.2, py: -1.5, branch: 1 },
  ];
  bars.forEach((bar, i) => {
    const c = couplerCurve(bar, 200) as V2[];
    const hidden = c.map(([x, y]): V2 => [40 * (0.6 * x - 0.8 * y) + 70, 40 * (0.8 * x + 0.6 * y) - 20]);
    const s = synthesize(hidden, rng(40 + i), { restarts: 10, target: 0.01 });
    assert.ok(s.fit.error < 0.02, `error ${s.fit.error}`);
    // The reported placement really lands on the path.
    const got = (couplerCurve(s.bar, 200) as V2[]).map((p) => place(s.fit, p));
    const far = Math.max(...got.map((p) => Math.min(...hidden.map((q) => Math.hypot(p[0] - q[0], p[1] - q[1])))));
    assert.ok(far < 6, `strays ${far} of a path about 100 wide`);
  });
});

test('similarity fit is exact for a similar curve', () => {
  const c = resample(couplerCurve({ a: 1, b: 2.6, c: 2.4, d: 2.1, px: 1.4, py: 1.1, branch: 1 }, 300) as V2[], 48);
  const t = c.map(([x, y]): V2 => [3 * (x * Math.cos(1) - y * Math.sin(1)) + 5, 3 * (x * Math.sin(1) + y * Math.cos(1)) - 2]);
  const f = fit(c, [...t.slice(11), ...t.slice(0, 11)].reverse());
  near(f.error, 0, 1e-7); near(f.scale, 3, 1e-9); near(f.turn, 1, 1e-9); near(f.shift[0], 5, 1e-8);
});

test('planets mesh with sun and ring without interference, all the way round', () => {
  const doc = (SAMPLES.find((q) => q.key === 'planetary') as { make: () => Doc }).make();
  const sys = new System(doc), x = sys.read(doc, 0);
  assert.ok(solve(sys, x).ok);
  for (const t of [0, 0.037, 0.1, 0.21]) {
    assert.ok(advance(sys, x, t, { maxStep: 1 / 60 }));
    sys.write(doc, x);
    const ix = indexOf(doc), bodies = doc.entities.filter((e): e is BodyEnt => e.type === 'body');
    const outline = (b: BodyEnt, k: number): Seg[] => poly(placed(b, pos(ix, b.c))[k]);
    const space = outline(bodies[0], 1);
    for (const b of bodies.slice(1)) {
      assert.ok(moments(boolean([outline(b, 0)], [space], 'subtract')).area < 0.05);
      for (const c of bodies) if (c !== bodies[0] && b.id < c.id) assert.ok(moments(boolean([outline(b, 0)], [outline(c, 0)], 'intersect')).area < 0.05);
    }
  }
});

test('the Geneva pin never cuts into the wheel', () => {
  const doc = (SAMPLES.find((q) => q.key === 'geneva') as { make: () => Doc }).make();
  const sys = new System(doc), x = sys.read(doc, 0);
  assert.ok(solve(sys, x).ok);
  for (let k = 0; k <= 48; k++) {
    assert.ok(advance(sys, x, k / 48, { maxStep: 1 / 60 }));
    sys.write(doc, x);
    const ix = indexOf(doc), bodies = doc.entities.filter((e): e is BodyEnt => e.type === 'body');
    const wheel = bodies.find((b) => b.shape.kind === 'geneva') as BodyEnt, crank = bodies.find((b) => b.shape.kind === 'crank') as BodyEnt;
    const [disc, , pin] = placed(crank, pos(ix, crank.c)), rim = [poly(placed(wheel, pos(ix, wheel.c))[0])];
    assert.ok(moments(boolean(rim, [poly(pin)], 'intersect')).area < 0.05, `pin at ${k}`);
    assert.ok(moments(boolean(rim, [poly(disc)], 'intersect')).area < 0.6, `disc at ${k}: ${moments(boolean(rim, [poly(disc)], 'intersect')).area}`);
  }
});
