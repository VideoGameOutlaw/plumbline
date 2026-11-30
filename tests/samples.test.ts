import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SAMPLES } from '../src/model/samples.ts';
import { rebuild, segsOf, indexOf } from '../src/model/geometry.ts';
import { System } from '../src/solve/system.ts';
import { solve } from '../src/solve/newton.ts';
import { diagnose } from '../src/solve/diagnose.ts';
import { advance } from '../src/mech/kinematics.ts';
import { moments, areaOf } from '../src/geom/seg.ts';

const DOF: Record<string, number> = { fairing: 7 };

for (const { key, make } of SAMPLES) {
  test(`sample ${key}`, () => {
    const doc = make();
    const sys = new System(doc);
    assert.equal(sys.errors.size, 0, [...sys.errors].join());
    const x = sys.read(doc, 0);
    const before = x.slice();
    const o = solve(sys, x);
    const d = diagnose(doc, sys, x);
    if (key === 'conflict') {
      assert.equal(o.ok, false);
      const names = d.conflict.map((id) => doc.constraints.find((c) => c.id === id)?.type);
      // 120 along the bottom against 50 + 60 along the top, squared up by both uprights.
      assert.deepEqual(names.sort(), ['distance', 'distance', 'distance', 'horizontal', 'vertical', 'vertical']);
      return;
    }
    assert.ok(o.ok, `residual ${o.norm}`);
    assert.equal(d.redundant.length, 0, JSON.stringify(d.redundant));
    assert.equal(d.dof, DOF[key] ?? 0);
    // The drawing was laid out close to its solution, so it must not have jumped.
    let jump = 0;
    sys.vars.forEach((v, i) => { if (v.field === 'x' || v.field === 'y') jump = Math.max(jump, Math.abs(x[i] - before[i])); });
    assert.ok(jump < 16, `moved ${jump}`);
    if (sys.animated) for (let k = 1; k <= 60; k++) assert.ok(advance(sys, x, k / 60, { maxStep: 1 / 60 }), `stuck at ${k}/60`);
    sys.write(doc, x);
    for (const b of rebuild(doc, 0)) {
      assert.equal(b.error, undefined);
      assert.ok(moments(b.region).area > 0);
    }
  });
}

test('Peaucellier draws a straight line', () => {
  const doc = (SAMPLES.find((s) => s.key === 'peaucellier') as { make: () => ReturnType<typeof SAMPLES[0]['make']> }).make();
  const sys = new System(doc), x = sys.read(doc, 0);
  solve(sys, x);
  const q = doc.traces[0];
  let lo = Infinity, hi = -Infinity;
  for (let k = 1; k <= 40; k++) {
    assert.ok(advance(sys, x, k / 40));
    assert.ok(Math.abs(x[sys.varOf(q, 'x')] - 65) < 1e-7);
    lo = Math.min(lo, x[sys.varOf(q, 'y')]); hi = Math.max(hi, x[sys.varOf(q, 'y')]);
  }
  assert.ok(hi - lo > 70);
});

test('walking leg keeps its foot level for three fifths of a turn', () => {
  const doc = (SAMPLES.find((s) => s.key === 'walker') as { make: () => ReturnType<typeof SAMPLES[0]['make']> }).make();
  const sys = new System(doc), x = sys.read(doc, 0);
  solve(sys, x);
  const ys: number[] = [], xs: number[] = [];
  for (let k = 1; k <= 120; k++) { assert.ok(advance(sys, x, k / 120)); ys.push(x[sys.varOf(doc.traces[0], 'y')]); xs.push(x[sys.varOf(doc.traces[0], 'x')]); }
  const low = Math.min(...ys);
  assert.ok(ys.filter((y) => y < low + 0.2).length >= 72);
  assert.ok(Math.max(...xs) - Math.min(...xs) > 58);
  assert.ok(Math.max(...ys) - low > 12);
});

test('ellipse pieces enclose pi a b', () => {
  const doc = { name: '', entities: [], constraints: [], params: [], features: [], period: 1, traces: [] } as ReturnType<typeof SAMPLES[0]['make']>;
  doc.entities.push({ id: 'p1', type: 'point', x: 3, y: 4 }, { id: 'p2', type: 'point', x: 11, y: 10 }, { id: 'e1', type: 'ellipse', c: 'p1', a: 'p2', b: 5 });
  assert.ok(Math.abs(areaOf(segsOf(indexOf(doc), doc.entities[2])) - Math.PI * 50) < 1e-9);
});
