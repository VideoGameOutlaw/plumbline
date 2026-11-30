import { System } from '../src/solve/system.ts';
import { solve } from '../src/solve/newton.ts';
import { diagnose, type Diagnosis } from '../src/solve/diagnose.ts';
import type { Constraint, Doc, Entity, Id } from '../src/model/types.ts';
import { emptyDoc } from '../src/model/types.ts';

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Sk {
  doc: Doc = emptyDoc();
  private k = 0;
  add(e: Entity): Id { this.doc.entities.push(e); return e.id; }
  pt(x: number, y: number, fixed = false): Id { return this.add({ id: `p${++this.k}`, type: 'point', x, y, fixed }); }
  line(p1: Id, p2: Id): Id { return this.add({ id: `l${++this.k}`, type: 'line', p1, p2 }); }
  circle(c: Id, r: number): Id { return this.add({ id: `c${++this.k}`, type: 'circle', c, r }); }
  arc(c: Id, p1: Id, p2: Id): Id { return this.add({ id: `a${++this.k}`, type: 'arc', c, p1, p2 }); }
  con(type: Constraint['type'], refs: Id[], value?: string | number, extra: Partial<Constraint> = {}): Id {
    const id = `k${++this.k}`;
    this.doc.constraints.push({ id, type, refs, ...(value === undefined ? {} : { value: String(value) }), ...extra });
    return id;
  }
  solve(t = 0): { ok: boolean; norm: number; sys: System; x: Float64Array } {
    const sys = new System(this.doc);
    const x = sys.read(this.doc, t);
    const o = solve(sys, x, {});
    sys.write(this.doc, x);
    return { ok: o.ok, norm: o.norm, sys, x };
  }
  diag(t = 0): Diagnosis {
    const { sys, x } = this.solve(t);
    return diagnose(this.doc, sys, x);
  }
  at(id: Id): [number, number] {
    const e = this.doc.entities.find((q) => q.id === id);
    if (e?.type !== 'point') throw new Error('not a point');
    return [e.x, e.y];
  }
}
