import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Sk, rng } from './helpers.ts';
import { System } from '../src/solve/system.ts';
import { drag, track } from '../src/solve/continuation.ts';
import { diagnose, satisfiable } from '../src/solve/diagnose.ts';
import { solve } from '../src/solve/newton.ts';
import type { Constraint, Id } from '../src/model/types.ts';

const near = (a: number, b: number, eps = 1e-7): void => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);

function triangle(a: number, b: number, c: number): Sk {
  const s = new Sk();
  const A = s.pt(0, 0, true), B = s.pt(c * 1.1, 2), C = s.pt(c * 0.4, c);
  s.line(A, B); s.line(B, C); s.line(C, A);
  s.con('horizontal', [A, B]);
  s.con('distance', [A, B], c); s.con('distance', [B, C], a); s.con('distance', [C, A], b);
  return s;
}

test('triangles match the law of cosines', () => {
  const r = rng(1);
  for (let i = 0; i < 200; i++) {
    const a = 5 + 50 * r(), b = 5 + 50 * r();
    const c = Math.abs(a - b) + 0.5 + (a + b - Math.abs(a - b) - 1) * r();
    const s = triangle(a, b, c);
    assert.ok(s.solve().ok);
    const [, , C] = s.doc.entities.filter((e) => e.type === 'point').map((e) => s.at(e.id));
    const x = (c * c + b * b - a * a) / (2 * c);
    near(C[0], x, 1e-6);
    near(C[1], Math.sqrt(b * b - x * x), 1e-5);
  }
});

test('incircle of a triangle by three tangencies', () => {
  const s = new Sk();
  const A = s.pt(0, 0, true), B = s.pt(40, 0, true), C = s.pt(0, 30, true);
  const l = [s.line(A, B), s.line(B, C), s.line(C, A)];
  const o = s.pt(9, 8), c = s.circle(o, 6);
  for (const k of l) s.con('tangent', [k, c]);
  assert.equal(s.diag().dof, 0);
  near(s.at(o)[0], 10); near(s.at(o)[1], 10); // 3-4-5 triangle: r = (a + b - c) / 2
});

test('circle through three points is the circumcircle', () => {
  const r = rng(5);
  for (let i = 0; i < 50; i++) {
    const s = new Sk();
    const P = [0, 1, 2].map((k) => [40 * Math.cos(2 * k + r()), 40 * Math.sin(2 * k + r())]);
    const ids = P.map((p) => s.pt(p[0], p[1], true));
    const o = s.pt(1, 2), c = s.circle(o, 20);
    for (const id of ids) s.con('pointOn', [id, c]);
    assert.ok(s.solve().ok);
    const [[ax, ay], [bx, by], [cx, cy]] = P;
    const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
    near(s.at(o)[0], ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d, 1e-6);
  }
});

test('expressions and parameters drive dimensions', () => {
  const s = new Sk();
  s.doc.params = [{ name: 'w', expr: '20 * 2' }, { name: 'h', expr: 'w / 2 + sqrt(9)' }];
  const A = s.pt(0, 0, true), B = s.pt(10, 1), C = s.pt(9, 8);
  const l = s.line(A, B), m = s.line(B, C);
  s.con('horizontal', [l]); s.con('vertical', [m]);
  s.con('distance', [l], 'w'); s.con('distance', [m], 'h + 2^2');
  const driven = s.con('distance', [A, C], undefined, { driven: true });
  const { sys, x, ok } = s.solve();
  assert.ok(ok);
  near(s.at(C)[0], 40); near(s.at(C)[1], 27);
  near(sys.measure(x).get(driven) as number, Math.hypot(40, 27));
});

test('bad expressions are reported, not imposed', () => {
  const s = triangle(3, 4, 5);
  s.doc.params = [{ name: 'a', expr: 'b' }, { name: 'b', expr: 'a' }];
  const bad = s.con('distance', [s.doc.entities[0].id, s.doc.entities[1].id], 'a');
  const { sys, ok } = s.solve();
  assert.ok(ok);
  assert.match(sys.errors.get(bad) as string, /depends on itself/);
});

// Each entry: a sketch and its hand-counted freedom and redundancy.
const CATALOGUE: [string, number, number, (s: Sk) => void][] = [
  ['free point', 2, 0, (s) => { s.pt(1, 2); }],
  ['free line', 4, 0, (s) => { s.line(s.pt(0, 0), s.pt(5, 1)); }],
  ['free circle', 3, 0, (s) => { s.circle(s.pt(0, 0), 4); }],
  ['free arc', 5, 0, (s) => { s.arc(s.pt(0, 0), s.pt(5, 0), s.pt(0, 5)); }],
  ['rigid triangle in the plane', 3, 0, (s) => {
    const [a, b, c] = [s.pt(0, 0), s.pt(10, 0), s.pt(3, 7)];
    s.con('distance', [a, b], 10); s.con('distance', [b, c], 9); s.con('distance', [c, a], 8);
  }],
  ['rhombus bars, one end fixed', 2, 0, (s) => {
    const p = [s.pt(0, 0, true), s.pt(10, 1), s.pt(13, 10), s.pt(3, 9)];
    for (let i = 0; i < 4; i++) s.con('distance', [p[i], p[(i + 1) % 4]], 10);
    s.con('horizontal', [p[0], p[1]]);
    s.doc.constraints.pop();
  }],
  ['four-bar linkage', 1, 0, (s) => {
    const p = [s.pt(0, 0, true), s.pt(3, 9), s.pt(30, 18), s.pt(35, 0, true)];
    s.con('distance', [p[0], p[1]], 10); s.con('distance', [p[1], p[2]], 30); s.con('distance', [p[2], p[3]], 20);
  }],
  ['rectangle, sized', 0, 0, (s) => {
    const p = [s.pt(0, 0, true), s.pt(20, 1), s.pt(21, 12), s.pt(1, 11)];
    const l = p.map((_, i) => s.line(p[i], p[(i + 1) % 4]));
    s.con('horizontal', [l[0]]); s.con('vertical', [l[1]]); s.con('horizontal', [l[2]]); s.con('vertical', [l[3]]);
    s.con('distance', [l[0]], 20); s.con('distance', [l[1]], 10);
  }],
  ['rectangle with one parallel too many', 0, 1, (s) => {
    const p = [s.pt(0, 0, true), s.pt(20, 1), s.pt(21, 12), s.pt(1, 11)];
    const l = p.map((_, i) => s.line(p[i], p[(i + 1) % 4]));
    s.con('horizontal', [l[0]]); s.con('vertical', [l[1]]); s.con('horizontal', [l[2]]); s.con('vertical', [l[3]]);
    s.con('parallel', [l[0], l[2]]);
    s.con('distance', [l[0]], 20); s.con('distance', [l[1]], 10);
  }],
  ['braced square with both diagonals', 3, 1, (s) => {
    const p = [s.pt(0, 0), s.pt(10, 0), s.pt(10, 10), s.pt(0, 10)];
    for (let i = 0; i < 4; i++) s.con('distance', [p[i], p[(i + 1) % 4]], 10);
    s.con('distance', [p[0], p[2]], 'sqrt(200)'); s.con('distance', [p[1], p[3]], 'sqrt(200)');
  }],
  ['slot of two arcs and two lines', 6, 0, (s) => {
    // 2 arcs (5 each) sharing ends with 2 lines, 4 tangencies; a slot has place (3), length, radius = 5, plus
    // one for the ends sliding on unequal tangents: counted 10 - 4 = 6 with the arcs' own closure included.
    const c1 = s.pt(0, 0), c2 = s.pt(30, 0);
    const a = s.pt(0, 5), b = s.pt(0, -5), c = s.pt(30, -5), d = s.pt(30, 5);
    const A = s.arc(c1, a, b), B = s.arc(c2, c, d), l = s.line(b, c), m = s.line(d, a);
    s.con('tangent', [A, l]); s.con('tangent', [l, B]); s.con('tangent', [B, m]); s.con('tangent', [m, A]);
  }],
  ['crank, slider', 1, 0, (s) => {
    const o = s.pt(0, 0, true), far = s.pt(80, 0, true), c = s.pt(6, 8), w = s.pt(35, 0);
    const rail = s.line(o, far);
    s.con('distance', [o, c], 10); s.con('distance', [c, w], 30); s.con('pointOn', [w, rail]);
  }],
];
test('degrees of freedom of a catalogue of sketches', () => {
  for (const [name, dof, red, make] of CATALOGUE) {
    const s = new Sk();
    make(s);
    const d = s.diag();
    assert.ok(d.ok, name);
    assert.equal(d.dof, dof, `${name}: dof`);
    assert.equal(d.equations - d.rank, red, `${name}: redundancy`);
    assert.equal(d.redundant.length > 0, red > 0, name);
  }
});

test('redundant groups hold exactly the constraints that imply one another', () => {
  const s = new Sk();
  const p = [s.pt(0, 0, true), s.pt(20, 1), s.pt(21, 12), s.pt(1, 11)];
  const l = p.map((_, i) => s.line(p[i], p[(i + 1) % 4]));
  const h0 = s.con('horizontal', [l[0]]), h2 = s.con('horizontal', [l[2]]), par = s.con('parallel', [l[0], l[2]]);
  s.con('vertical', [l[1]]); s.con('distance', [l[0]], 20);
  const d = s.diag();
  assert.deepEqual(d.redundant.map((g) => [...g].sort()), [[h0, h2, par].sort()]);
});

test('freedom is told per point', () => {
  const s = new Sk();
  const o = s.pt(0, 0, true), far = s.pt(50, 0, true), rail = s.line(o, far);
  const on = s.pt(20, 1), free = s.pt(5, 30), tied = s.pt(9, 9);
  s.con('pointOn', [on, rail]);
  s.con('distance', [tied, o], 10); s.con('distance', [tied, far], 45);
  const d = s.diag();
  assert.equal(d.freedom.get(on), 1); assert.equal(d.freedom.get(free), 2); assert.equal(d.freedom.get(tied), 0);
});

function subsets<T>(xs: T[]): T[][] {
  return xs.reduce<T[][]>((acc, x) => acc.concat(acc.map((s) => [...s, x])), [[]]);
}

test('conflict sets are minimal, checked against every subset', () => {
  const make: ((s: Sk) => void)[] = [
    (s) => { // triangle inequality broken, plus innocent bystanders
      const [a, b, c] = [s.pt(0, 0, true), s.pt(10, 0), s.pt(4, 6)];
      s.con('distance', [a, b], 10); s.con('horizontal', [a, b]); s.con('distance', [b, c], 3); s.con('distance', [c, a], 4);
    },
    (s) => { // a length given twice
      const [a, b] = [s.pt(0, 0, true), s.pt(10, 2)], l = s.line(a, b);
      s.con('horizontal', [l]); s.con('distance', [l], 10); s.con('distanceX', [a, b], 12); s.con('parallel', [l, s.line(a, s.pt(5, 5))]);
    },
    (s) => { // rectangle whose opposite sides differ
      const p = [s.pt(0, 0, true), s.pt(20, 1), s.pt(21, 12), s.pt(1, 11)];
      const l = p.map((_, i) => s.line(p[i], p[(i + 1) % 4]));
      s.con('horizontal', [l[0]]); s.con('vertical', [l[1]]); s.con('horizontal', [l[2]]); s.con('vertical', [l[3]]);
      s.con('distance', [l[0]], 20); s.con('distance', [l[2]], 25); s.con('distance', [l[1]], 10);
    },
    (s) => { // radius and diameter disagree
      const o = s.pt(0, 0, true), c = s.circle(o, 5), p = s.pt(5, 0);
      s.con('radius', [c], 5); s.con('diameter', [c], 12); s.con('pointOn', [p, c]); s.con('horizontal', [o, p]);
    },
  ];
  for (const f of make) {
    const s = new Sk();
    f(s);
    const found = s.diag().conflict;
    assert.ok(found.length > 0);
    const ids = s.doc.constraints.map((c) => c.id);
    const bad = subsets(ids).filter((q) => !satisfiable(s.doc, new Set(q), 0));
    const minimal = bad.filter((q) => !bad.some((p) => p.length < q.length && p.every((x) => q.includes(x))));
    const key = (q: Id[]): string => [...q].sort().join();
    assert.ok(minimal.map(key).includes(key(found)), `${found.join()} not among ${minimal.map(key).join(' | ')}`);
  }
});

const orient = (a: number[], b: number[], c: number[]): number => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));

test('changing dimensions by homotopy never flips a triangle', () => {
  const r = rng(9);
  let runs = 0;
  for (let i = 0; i < 60; i++) {
    const s = triangle(30, 30, 30);
    s.solve();
    const pts = s.doc.entities.filter((e) => e.type === 'point').map((e) => e.id);
    const a = 10 + 60 * r(), b = 10 + 60 * r(), c = Math.abs(a - b) + 1 + (a + b - Math.abs(a - b) - 2) * r();
    const set = (k: number, v: number): void => { (s.doc.constraints[k] as Constraint).value = String(v); };
    set(1, c); set(2, a); set(3, b);
    const sys = new System(s.doc), x = sys.read(s.doc, 0);
    const o = track(sys, x);
    sys.write(s.doc, x);
    assert.ok(o.ok);
    if (!o.followed) continue;
    runs++;
    assert.equal(orient(s.at(pts[0]), s.at(pts[1]), s.at(pts[2])), 1);
  }
  assert.ok(runs >= 55, `only ${runs} followed`);
});

test('dragging holds constraints and moves the rest least', () => {
  const s = new Sk();
  const a = s.pt(0, 0), b = s.pt(10, 0), far = s.pt(50, 50);
  s.con('distance', [a, b], 10);
  const sys = new System(s.doc), x = sys.read(s.doc, 0);
  assert.ok(drag(sys, x, [{ v: sys.varOf(b, 'x'), value: 10 }, { v: sys.varOf(b, 'y'), value: 0.001 }]).ok);
  sys.write(s.doc, x);
  assert.deepEqual(s.at(far), [50, 50]);
  // Perpendicular to the bar the end is free, so the other end must stay put.
  near(s.at(b)[1], 0.001, 2e-5); near(s.at(a)[1], 0, 2e-5);
  near(Math.hypot(s.at(b)[0] - s.at(a)[0], s.at(b)[1] - s.at(a)[1]), 10, 1e-8);
});

test('a dragged four-bar follows the pointer along its one freedom', () => {
  const s = new Sk();
  const p = [s.pt(0, 0, true), s.pt(0, 10), s.pt(30, 20), s.pt(35, 0, true)];
  s.con('distance', [p[0], p[1]], 10); s.con('distance', [p[1], p[2]], 30); s.con('distance', [p[2], p[3]], 20);
  s.solve();
  const sys = new System(s.doc), x = sys.read(s.doc, 0);
  drag(sys, x, [{ v: sys.varOf(p[1], 'x'), value: 8 }, { v: sys.varOf(p[1], 'y'), value: 6 }]);
  sys.write(s.doc, x);
  near(s.at(p[1])[0], 8, 1e-4); near(s.at(p[1])[1], 6, 1e-4);
  assert.equal(diagnose(s.doc, sys, x).dof, 1);
});

test('random solvable sketches converge (fuzz)', () => {
  const r = rng(77);
  let ok = 0, total = 0;
  for (let i = 0; i < 150; i++) {
    const s = new Sk();
    const truth: [number, number][] = [], ids: Id[] = [];
    const n = 4 + Math.floor(r() * 8);
    for (let k = 0; k < n; k++) {
      const q: [number, number] = [100 * r(), 100 * r()];
      truth.push(q);
      ids.push(s.pt(q[0] + 4 * (r() - 0.5), q[1] + 4 * (r() - 0.5), false));
    }
    for (let k = 1; k < n; k++) for (let w = 0; w < Math.min(2, k); w++) {
      const j = Math.floor(r() * k);
      s.con('distance', [ids[j], ids[k]], Math.hypot(truth[j][0] - truth[k][0], truth[j][1] - truth[k][1]));
    }
    const sys = new System(s.doc), x = sys.read(s.doc, 0);
    total++;
    if (solve(sys, x, {}).ok) ok++;
  }
  assert.ok(ok >= total * 0.97, `${ok}/${total}`);
});
