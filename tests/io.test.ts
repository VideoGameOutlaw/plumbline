import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SAMPLES } from '../src/model/samples.ts';
import { fromShare, readDoc, toShare, writeDoc } from '../src/io/json.ts';
import { readDxf, writeDxf } from '../src/io/dxf.ts';
import { readSvg, writeSvg } from '../src/io/svg.ts';
import { indexOf, profile, rebuild, segsOf } from '../src/model/geometry.ts';
import { chamferCorner, filletCorner, mergePoints, trim } from '../src/model/edit.ts';
import { removeFrom, type Doc } from '../src/model/types.ts';
import { lengthOf, moments } from '../src/geom/seg.ts';
import { System } from '../src/solve/system.ts';
import { solve } from '../src/solve/newton.ts';
import { diagnose } from '../src/solve/diagnose.ts';
import { History } from '../src/model/history.ts';
import { buildFont } from '../src/app/lettering.ts';
import { Sk, rng } from './helpers.ts';

const near = (a: number, b: number, eps: number): void => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);
const total = (d: Doc): number => { const ix = indexOf(d); return d.entities.flatMap((e) => segsOf(ix, e)).reduce((s, q) => s + lengthOf(q), 0); };
const sample = (k: string): Doc => (SAMPLES.find((s) => s.key === k) as { make: () => Doc }).make();
const enclosed = (d: Doc): number => { const ix = indexOf(d); return moments(profile(d.entities.flatMap((e) => segsOf(ix, e)))).area; };

test('JSON and share text give every sample back unchanged', async () => {
  for (const { make } of SAMPLES) {
    const d = make();
    assert.deepEqual(readDoc(JSON.parse(writeDoc(d))), d);
    const s = await toShare(d);
    assert.match(s, /^[\w-]+$/);
    assert.deepEqual(await fromShare(s), d);
  }
});

test('damaged documents are refused with an error, never accepted half-read (fuzz)', () => {
  const r = rng(3), src = writeDoc(sample('gears'));
  let refused = 0;
  for (let k = 0; k < 600; k++) {
    const raw = JSON.parse(src) as Record<string, unknown>;
    const lists = ['entities', 'constraints', 'params'] as const;
    const list = raw[lists[Math.floor(r() * 3)]] as Record<string, unknown>[];
    if (list.length === 0) continue;
    const o = list[Math.floor(r() * list.length)], keys = Object.keys(o), key = keys[Math.floor(r() * keys.length)];
    o[key] = [null, 'zzz', -1, {}, [], NaN, 1e300][Math.floor(r() * 7)];
    try {
      const d = readDoc(raw);
      // Whatever is accepted must compile and evaluate.
      const sys = new System(d);
      sys.residual(sys.read(d, 0));
    } catch (err) { assert.ok(err instanceof Error); assert.ok(!(err instanceof TypeError), String(err)); refused++; }
  }
  assert.ok(refused > 200);
});

test('DXF round trip keeps lines, arcs and circles', () => {
  for (const k of ['bracket', 'gasket', 'engine', 'conflict', 'walker']) {
    const d = sample(k), back = readDxf(writeDxf(d));
    near(total(back), total(d), 1e-5);
    const count = (q: Doc, t: string): number => q.entities.filter((e) => e.type === t).length;
    for (const t of ['line', 'arc', 'circle']) assert.equal(count(back, t), count(d, t), `${k} ${t}`);
    // a second trip changes nothing at all
    assert.equal(writeDxf(readDxf(writeDxf(back))), writeDxf(back));
  }
  near(enclosed(readDxf(writeDxf(sample('gasket')))), enclosed(sample('gasket')), 1e-5);
});

test('DXF polylines carry bulges both ways', () => {
  const d = sample('bracket'), sys = new System(d), x = sys.read(d, 0);
  solve(sys, x); sys.write(d, x);
  const part = rebuild(d, 0)[1].region;
  const empty: Doc = { ...d, entities: [], constraints: [] };
  near(enclosed(readDxf(writeDxf(empty, [part]))), moments(part).area, 1e-5);
  // half disc of radius 5 by a bulge of 1, as an LWPOLYLINE
  const half = ['0', 'SECTION', '2', 'ENTITIES', '0', 'LWPOLYLINE', '70', '1', '10', '5', '20', '0', '42', '1', '10', '-5', '20', '0', '0', 'ENDSEC', '0', 'EOF'].join('\n');
  near(enclosed(readDxf(half)), Math.PI * 12.5, 1e-9);
  assert.throws(() => readDxf('hello\nworld'));
  assert.throws(() => readDxf('0\nSECTION\n2\nHEADER\n0\nENDSEC'));
});

test('SVG round trip keeps length and enclosed area', () => {
  for (const k of ['bracket', 'gasket', 'engine']) {
    const d = sample(k), back = readSvg(writeSvg(d));
    near(enclosed(back), enclosed(d), 1e-3);
    near(total(back), total(d), 1e-3);
  }
  near(enclosed(readSvg('<svg><path d="m10 10 h20 v5 a5 5 0 0 1 -5 5 h-15 z"/><circle cx="15" cy="14" r="2"/></svg>')), 200 - (25 - Math.PI * 25 / 4) - 4 * Math.PI, 1e-6);
  near(enclosed(readSvg('<rect x="1" y="2" width="3" height="4"/><polygon points="10,0 14,0 14,3"/>')), 18, 1e-9);
  near(enclosed(readSvg('<path d="M0 0C0 10 10 10 10 0Z"/>')), 60, 1e-9);
  assert.throws(() => readSvg('<path d="M0 0T5 5"/>'));
});

test('fillet and chamfer leave a solved sketch of unchanged freedom', () => {
  const s = new Sk();
  const p = [s.pt(0, 0, true), s.pt(40, 0), s.pt(40, 30), s.pt(0, 30)];
  const l = p.map((_, i) => s.line(p[i], p[(i + 1) % 4]));
  s.con('horizontal', [l[0]]); s.con('vertical', [l[1]]); s.con('horizontal', [l[2]]); s.con('vertical', [l[3]]);
  const w = s.con('distance', [l[0]], 40); s.con('distance', [l[1]], 30);
  filletCorner(s.doc, p[2], 8);
  chamferCorner(s.doc, p[1], 5);
  const d = s.diag();
  assert.ok(d.ok); assert.equal(d.dof, 0); assert.equal(d.redundant.length, 0);
  const area = (): number => enclosed(s.doc);
  near(area(), 1200 - (1 - Math.PI / 4) * 64 - 12.5, 1e-6);
  (s.doc.constraints.find((c) => c.id === w) as { value?: string }).value = '50';
  assert.ok(s.solve().ok);
  near(area(), 1500 - (1 - Math.PI / 4) * 64 - 12.5, 1e-6);
  assert.throws(() => filletCorner(s.doc, p[3], 200));
});

test('trim cuts back to the neighbours', () => {
  const s = new Sk();
  const a = s.line(s.pt(0, 0, true), s.pt(30, 0)), b = s.line(s.pt(10, -5), s.pt(10, 5)), c = s.line(s.pt(20, -5), s.pt(20, 5));
  trim(s.doc, a, [15, 0]); // the middle goes
  near(total(s.doc), 40, 1e-9);
  assert.equal(s.doc.entities.filter((e) => e.type === 'line').length, 4);
  trim(s.doc, b, [10, 4]); // a free end goes
  near(total(s.doc), 35, 1e-9);
  void c;
  const k = new Sk();
  const o = k.circle(k.pt(0, 0), 5);
  k.line(k.pt(-9, 0), k.pt(9, 0));
  trim(k.doc, o, [0, 5]);
  near(total(k.doc), 18 + 5 * Math.PI, 1e-9);
  const arc = k.doc.entities.find((e) => e.type === 'arc');
  assert.ok(arc);
  assert.ok(k.diag().ok);
});

test('history undoes, redoes and forgets the future', () => {
  const h = new History<{ n: number }>();
  const st = (n: number): { n: number } => ({ n });
  h.push(st(0)); h.push(st(1));
  assert.deepEqual(h.undo(st(2)), st(1));
  assert.deepEqual(h.undo(st(1)), st(0));
  assert.equal(h.undo(st(0)), undefined);
  assert.deepEqual(h.redo(st(0)), st(1));
  h.push(st(1));
  assert.equal(h.redo(st(7)), undefined);
});

test('random editing never leaves a broken document (fuzz)', () => {
  const r = rng(99);
  for (let k = 0; k < 60; k++) {
    const d = sample(SAMPLES[Math.floor(r() * SAMPLES.length)].key);
    for (let i = 0; i < 4 && d.entities.length > 2; i++) {
      const e = d.entities[Math.floor(r() * d.entities.length)], q = d.entities[Math.floor(r() * d.entities.length)];
      const pick = r();
      if (pick < 0.5) removeFrom(d, new Set([e.id]));
      else if (pick < 0.75 && e.type === 'point' && q.type === 'point' && e.id !== q.id) mergePoints(d, e.id, q.id);
      else if (d.constraints.length > 0) d.constraints.splice(Math.floor(r() * d.constraints.length), 1);
    }
    assert.deepEqual(readDoc(JSON.parse(writeDoc(d))), d); // every reference still resolves
    const sys = new System(d), x = sys.read(d, 0);
    solve(sys, x, { maxIter: 30 });
    for (const v of x) assert.ok(Number.isFinite(v));
    if (k % 6 === 0) diagnose(d, sys, x);
    for (const b of rebuild(d, 0)) assert.ok(Number.isFinite(moments(b.region).area));
  }
});

test('the lettering is a well-formed TrueType file', () => {
  const buf = buildFont(66), d = new DataView(buf);
  assert.equal(d.getUint32(0), 0x00010000);
  let all = 0;
  for (let i = 0; i < buf.byteLength; i += 4) all = (all + d.getUint32(i)) >>> 0;
  assert.equal(all, 0xb1b0afba); // the whole file sums to this once the head table is adjusted
  const tags = Array.from({ length: d.getUint16(4) }, (_, i) => {
    const at = 12 + 16 * i, off = d.getUint32(at + 8), len = d.getUint32(at + 12);
    assert.ok(off % 4 === 0 && off + len <= buf.byteLength);
    return String.fromCharCode(...[0, 1, 2, 3].map((k) => d.getUint8(at + k)));
  });
  assert.deepEqual(tags, ['OS/2', 'cmap', 'glyf', 'head', 'hhea', 'hmtx', 'loca', 'maxp', 'name', 'post']);
});
