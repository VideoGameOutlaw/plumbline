import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Graph, OP, type E } from '../src/ad/graph.ts';
import { Tape } from '../src/ad/tape.ts';
import { qr, rowsToCols, type SparseCol } from '../src/num/qr.ts';
import { dulmageMendelsohn, matching } from '../src/solve/graphs.ts';
import { orient2d } from '../src/geom/predicates.ts';
import { parseExpr, scope } from '../src/model/expression.ts';
import { System } from '../src/solve/system.ts';
import { Sk, rng } from './helpers.ts';

type C = [number, number];
const mul = (a: C, b: C): C => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const div = (a: C, b: C): C => { const d = b[0] * b[0] + b[1] * b[1]; return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d]; };

/** Evaluates an expression on complex inputs, for the complex-step derivative. */
function complexEval(g: Graph, root: E, x: C[]): C {
  const w = new Map<E, C>();
  for (const e of g.reach([root])) {
    const a = w.get(g.a[e]) ?? [0, 0], b = w.get(g.b[e]) ?? [0, 0];
    const f = (re: number, d: number): C => [re, d * a[1]];
    switch (g.op[e]) {
      case OP.CONST: w.set(e, [g.val[e], 0]); break;
      case OP.VAR: w.set(e, x[g.a[e]]); break;
      case OP.ADD: w.set(e, [a[0] + b[0], a[1] + b[1]]); break;
      case OP.SUB: w.set(e, [a[0] - b[0], a[1] - b[1]]); break;
      case OP.MUL: w.set(e, mul(a, b)); break;
      case OP.DIV: w.set(e, div(a, b)); break;
      case OP.NEG: w.set(e, [-a[0], -a[1]]); break;
      case OP.SQRT: w.set(e, f(Math.sqrt(a[0]), 0.5 / Math.sqrt(a[0]))); break;
      case OP.SIN: w.set(e, f(Math.sin(a[0]), Math.cos(a[0]))); break;
      case OP.COS: w.set(e, f(Math.cos(a[0]), -Math.sin(a[0]))); break;
      case OP.EXP: w.set(e, f(Math.exp(a[0]), Math.exp(a[0]))); break;
      case OP.LN: w.set(e, f(Math.log(a[0]), 1 / a[0])); break;
      case OP.ATAN2: w.set(e, [Math.atan2(a[0], b[0]), (b[0] * a[1] - a[0] * b[1]) / (a[0] * a[0] + b[0] * b[0])]); break;
      case OP.FLOOR: w.set(e, [Math.floor(a[0]), 0]); break;
      case OP.SEL: w.set(e, a[0] > 0 ? b : w.get(g.c[e]) as C); break;
    }
  }
  return w.get(root) as C;
}

/** A random expression over four positive variables. */
function randomExpr(g: Graph, r: () => number, depth: number): E {
  if (depth === 0) return r() < 0.7 ? g.variable(Math.floor(r() * 4)) : g.num(Math.round(r() * 8 - 3));
  const a = randomExpr(g, r, depth - 1);
  const pos = (e: E): E => g.add(g.num(1.5), g.sqr(g.sin(e)));
  switch (Math.floor(r() * 11)) {
    case 0: return g.add(a, randomExpr(g, r, depth - 1));
    case 1: return g.sub(a, randomExpr(g, r, depth - 1));
    case 2: return g.mul(g.sin(a), randomExpr(g, r, depth - 1));
    case 3: return g.div(a, pos(randomExpr(g, r, depth - 1)));
    case 4: return g.sqrt(pos(a));
    case 5: return g.sin(a);
    case 6: return g.cos(a);
    case 7: return g.atan2(g.sin(a), pos(randomExpr(g, r, depth - 1)));
    case 8: return g.exp(g.sin(a));
    case 9: return g.ln(pos(a));
    default: return g.sel(g.sub(a, g.num(0.321)), g.neg(a), g.mul(a, a));
  }
}

test('reverse-mode gradients match the complex step on random expressions', () => {
  const r = rng(3);
  let checked = 0;
  for (let k = 0; k < 400; k++) {
    const g = new Graph();
    const e = randomExpr(g, r, 5);
    const grad = g.gradient(e);
    const x = [0.3 + r(), 0.3 + r(), 0.3 + r(), 0.3 + r()];
    const tape = new Tape(g, [e, ...[0, 1, 2, 3].map((v) => grad.get(v) ?? g.zero)]);
    const out = tape.run(x);
    for (let v = 0; v < 4; v++) {
      const z = x.map((q, i): C => [q, i === v ? 1e-30 : 0]);
      const d = complexEval(g, e, z)[1] / 1e-30;
      assert.ok(Math.abs(out[1 + v] - d) <= 1e-10 * Math.max(1, Math.abs(d)), `${out[1 + v]} vs ${d}`);
      checked++;
    }
  }
  assert.equal(checked, 1600);
});

test('every constraint residual has exact derivatives', () => {
  const r = rng(8);
  const s = new Sk();
  const j = (v: number): number => v + r();
  const a = s.pt(j(0), j(0)), b = s.pt(j(30), j(3)), c = s.pt(j(20), j(25)), d = s.pt(j(-5), j(14)), e = s.pt(j(40), j(40));
  const l1 = s.line(a, b), l2 = s.line(c, d);
  const c1 = s.circle(a, 12), c2 = s.circle(e, 9), arc = s.arc(c, b, e);
  const ell = s.add({ id: 'ell', type: 'ellipse', c: d, a: e, b: 7 });
  const sp = s.add({ id: 'sp', type: 'spline', pts: [b, c, d, e, a], degree: 3, weights: [1, 2, 0.7, 1, 1] });
  const sp2 = s.add({ id: 'sp2', type: 'spline', pts: [b, d, e, c], degree: 3 });
  const g1 = s.add({ id: 'g1', type: 'body', c: a, angle: 0.3, shape: { kind: 'gear', module: 2, teeth: 12, pressure: 20 } });
  const g2 = s.add({ id: 'g2', type: 'body', c: b, angle: 0.1, shape: { kind: 'gear', module: 2, teeth: 18, pressure: 20 } });
  const g3 = s.add({ id: 'g3', type: 'body', c: e, angle: 0.1, shape: { kind: 'gear', module: 2, teeth: 50, pressure: 20, internal: true } });
  const cam = s.add({ id: 'cam', type: 'body', c: d, angle: 0.4, shape: { kind: 'cam', base: 20, lift: 8, lobes: 2, power: 2, roller: 3 } });
  s.con('coincident', [a, c]); s.con('horizontal', [l1]); s.con('vertical', [a, d]);
  s.doc.constraints.shift();
  s.con('distance', [a, b], '20+t'); s.con('distance', [c, l1], 5); s.con('distanceX', [a, c], 3); s.con('distanceY', [b, d], 3);
  s.con('radius', [arc], 10); s.con('diameter', [c1], 10); s.con('angle', [l1, l2], 33); s.con('parallel', [l1, l2]);
  s.con('perpendicular', [l1, l2]); s.con('concentric', [c1, c2]); s.con('equal', [l1, l2]); s.con('equal', [c1, arc]);
  s.con('symmetric', [c, e, l1]); s.con('midpoint', [e, l1]); s.con('pointOn', [c, l1]); s.con('pointOn', [d, c1]);
  s.con('pointOn', [c, ell]); s.con('pointOn', [e, sp], undefined, { u: 0.37 });
  s.con('tangent', [l1, c2]); s.con('tangent', [c1, c2]); s.con('tangent', [l2, ell]); s.con('tangent', [c2, sp2], undefined, { u: 0.6 });
  s.con('tangent', [l1, sp]); s.con('tangent', [sp, arc]); s.con('curvature', [sp, sp2]); s.con('curvature', [arc, sp2]);
  s.con('motor', [l1], '360*t'); s.con('motor', [g1], '360*t'); s.con('bodyLine', [g2, l2], 5);
  s.con('mesh', [g1, g2]); s.con('mesh', [g1, g3]); s.con('onCam', [c, cam]);
  const sys = new System(s.doc), x = sys.read(s.doc, 0.2);
  assert.equal(sys.errors.size, 0, [...sys.errors.values()].join());
  const { rows } = sys.linearize(x);
  sys.eqs.forEach((q, i) => {
    const want = new Map(rows[i].idx.map((v, k) => [v, rows[i].val[k]]));
    for (let v = 0; v < sys.n; v++) {
      const z = Array.from(x, (w, k): C => [w, k === v ? 1e-30 : 0]);
      const dz = complexEval(sys.g, q.e, z)[1] / 1e-30;
      assert.ok(Math.abs((want.get(v) ?? 0) - dz) <= 1e-9 * Math.max(1, Math.abs(dz)), `${q.cid} d/d${v}: ${want.get(v)} vs ${dz}`);
    }
  });
});

test('second-order jets match a differenced gradient', () => {
  const r = rng(4);
  for (let k = 0; k < 200; k++) {
    const g = new Graph();
    const e = randomExpr(g, r, 4);
    const x = [0.3 + r(), 0.3 + r(), 0.3 + r(), 0.3 + r()], v = x.map(() => r() - 0.5), a = x.map(() => r() - 0.5);
    const grad = g.gradient(e);
    const t = new Tape(g, [e]), gt = new Tape(g, [0, 1, 2, 3].map((i) => grad.get(i) ?? g.zero));
    const j = t.jet(x, v, a);
    const dir = (s: number): number => {
      const at = x.map((q, i) => q + v[i] * s + a[i] * s * s);
      return gt.run(at).reduce((acc, d, i) => acc + d * (v[i] + 2 * a[i] * s), 0);
    };
    const h = 1e-5;
    const before = t.run(x)[0];
    assert.ok(Number.isFinite(before));
    assert.ok(Math.abs(j.d1[0] - dir(0)) < 1e-9 * Math.max(1, Math.abs(dir(0))));
    const dd = (dir(h) - dir(-h)) / (2 * h);
    assert.ok(Math.abs(2 * j.d2[0] - dd) < 1e-5 * Math.max(1, Math.abs(dd)) , `${2 * j.d2[0]} vs ${dd}`);
  }
});

test('simplification folds identities and shares nodes', () => {
  const g = new Graph();
  const x = g.variable(0), y = g.variable(1);
  assert.equal(g.add(x, y), g.add(y, x));
  assert.equal(g.sub(x, x), g.zero);
  assert.equal(g.mul(g.num(2), g.mul(x, g.num(3))), g.mul(g.num(6), x));
  assert.equal(g.neg(g.neg(x)), x);
  assert.equal(g.sub(x, g.neg(y)), g.add(x, y));
  assert.equal(g.mul(g.neg(x), g.neg(y)), g.mul(x, y));
  assert.equal(g.cos(g.neg(x)), g.cos(x));
  assert.equal(g.gradient(g.num(4)).size, 0);
});

test('expressions parse with precedence and degrees', () => {
  const cases: [string, number][] = [['2+3*4', 14], ['-2^2', -4], ['2^-1', 0.5], ['2^3^2', 512], ['(1+2)*3', 9], ['sin(30)', 0.5],
    ['atan2(1,1)', 45], ['mod(7,3)', 1], ['mod(-1,3)', 2], ['if(1-2,5,6)', 6], ['max(2,min(9,4))', 4], ['8/2/2', 2], ['1e2+.5', 100.5], ['acos(0)', 90]];
  for (const [text, want] of cases) {
    const g = new Graph();
    const e = parseExpr(g, text, scope(g, [], g.variable(0)));
    assert.ok(Math.abs(g.val[e] - want) < 1e-12, text);
  }
  for (const bad of ['', '2+', '(1', 'foo', 'sin(1,2)', '3 4', 'nope(1)']) {
    const g = new Graph();
    assert.throws(() => parseExpr(g, bad, scope(g, [], g.variable(0))));
  }
});

function randomSparse(r: () => number, m: number, n: number, rank: number): number[][] {
  const A = Array.from({ length: m }, () => new Array<number>(n).fill(0));
  for (let k = 0; k < rank; k++) {
    const u = Array.from({ length: m }, () => (r() < 0.4 ? r() - 0.5 : 0)), v = Array.from({ length: n }, () => (r() < 0.4 ? r() - 0.5 : 0));
    u[k] += 1; v[k] += 1; // keeps the factors independent in general
    for (let i = 0; i < m; i++) for (let j = 0; j < n; j++) A[i][j] += u[i] * v[j];
  }
  return A;
}
const sparse = (A: number[][]): SparseCol[] => A.map((row) => ({ idx: row.flatMap((v, j) => (v !== 0 ? [j] : [])), val: row.filter((v) => v !== 0) }));

/** Rank by dense elimination with complete pivoting. */
function denseRank(A: number[][]): number {
  const M = A.map((r) => r.slice());
  let rank = 0;
  for (;;) {
    let best = 1e-8, pi = -1, pj = -1;
    for (let i = rank; i < M.length; i++) for (let j = rank; j < M[0].length; j++) if (Math.abs(M[i][j]) > best) { best = Math.abs(M[i][j]); pi = i; pj = j; }
    if (pi < 0) return rank;
    [M[rank], M[pi]] = [M[pi], M[rank]];
    for (const r of M) [r[rank], r[pj]] = [r[pj], r[rank]];
    for (let i = rank + 1; i < M.length; i++) {
      const f = M[i][rank] / M[rank][rank];
      for (let j = rank; j < M[0].length; j++) M[i][j] -= f * M[rank][j];
    }
    rank++;
    if (rank === Math.min(M.length, M[0].length)) return rank;
  }
}

test('sparse QR finds rank, null space and least squares', () => {
  const r = rng(21);
  for (let k = 0; k < 150; k++) {
    const m = 3 + Math.floor(r() * 14), n = 3 + Math.floor(r() * 14), want = 1 + Math.floor(r() * Math.min(m, n));
    const A = randomSparse(r, m, n, want);
    const b = Float64Array.from({ length: m }, () => r());
    const f = qr(m, rowsToCols(sparse(A), n), { rhs: b, tol: 1e-8 });
    assert.equal(f.rank, denseRank(A));
    for (const z of f.nullspace()) for (const row of A) assert.ok(Math.abs(row.reduce((s, v, j) => s + v * z[j], 0)) < 1e-7);
    const x = f.solve();
    const res = A.map((row, i) => b[i] - row.reduce((s, v, j) => s + v * x[j], 0));
    // Normal equations: the residual is orthogonal to every column.
    for (let j = 0; j < n; j++) assert.ok(Math.abs(res.reduce((s, v, i) => s + v * A[i][j], 0)) < 1e-7);
  }
});

test('matching and Dulmage-Mendelsohn parts agree with brute force', () => {
  const r = rng(31);
  for (let k = 0; k < 300; k++) {
    const nE = 1 + Math.floor(r() * 6), nV = 1 + Math.floor(r() * 6);
    const adj = Array.from({ length: nE }, () => Array.from({ length: nV }, (_, v) => v).filter(() => r() < 0.35));
    const brute = (e: number, used: number): number => {
      if (e === nE) return 0;
      let best = brute(e + 1, used);
      for (const v of adj[e]) if (!(used & (1 << v))) best = Math.max(best, 1 + brute(e + 1, used | (1 << v)));
      return best;
    };
    const top = brute(0, 0);
    assert.equal(matching(adj, nV).size, top);
    const d = dulmageMendelsohn(adj, nV);
    // An equation is in the over part exactly when some maximum matching misses it.
    for (let e = 0; e < nE; e++) {
      const without = adj.map((vs, i) => (i === e ? [] : vs));
      const missable = matching(without, nV).size === top;
      assert.equal(d.over.eqs.includes(e), missable);
    }
    for (let v = 0; v < nV; v++) {
      const without = adj.map((vs) => vs.filter((q) => q !== v));
      assert.equal(d.under.vars.includes(v), matching(without, nV).size === top);
    }
    // Blocks come in an order where each one uses only unknowns already found.
    const known = new Set(d.over.vars);
    for (const b of d.square) {
      for (const v of b.vars) known.add(v);
      for (const e of b.eqs) for (const v of adj[e]) assert.ok(known.has(v));
    }
  }
});

/** A double as a BigInt over 2^1100. */
function big(x: number): bigint {
  const d = new DataView(new ArrayBuffer(8));
  d.setFloat64(0, x);
  const bits = d.getBigUint64(0);
  const e = Number((bits >> 52n) & 0x7ffn), f = bits & 0xfffffffffffffn;
  const m = e === 0 ? f : f | 0x10000000000000n;
  const v = m << BigInt((e === 0 ? 1 : e) - 1075 + 1100);
  return bits >> 63n ? -v : v;
}
const sgn = (v: bigint): number => (v > 0n ? 1 : v < 0n ? -1 : 0);

test('orientation signs match exact rationals', () => {
  const r = rng(55);
  let zeros = 0;
  for (let k = 0; k < 20000; k++) {
    let p: number[];
    if (k % 3 === 0) { // nearly collinear: points of one line, nudged by a few ulps
      const s = 0.5 + r();
      const on = (u: number): [number, number] => [u, s * u + (r() < 0.5 ? 0 : (Math.floor(r() * 5) - 2) * 2 ** -52)];
      p = [...on(r() * 2), ...on(r() * 2), ...on(r() * 2)];
    } else if (k % 3 === 1) { // grid points, often exactly degenerate
      p = Array.from({ length: 6 }, () => 0.1 * Math.floor(r() * 6) + 1e8 * Math.floor(r() * 2));
    } else p = Array.from({ length: 6 }, () => (r() - 0.5) * 10 ** Math.floor(r() * 12 - 6));
    const b = p.map(big);
    const want = sgn((b[0] - b[4]) * (b[3] - b[5]) - (b[1] - b[5]) * (b[2] - b[4]));
    assert.equal(orient2d(p[0], p[1], p[2], p[3], p[4], p[5]), want);
    if (want === 0) zeros++;
  }
  assert.ok(zeros > 100);
});
