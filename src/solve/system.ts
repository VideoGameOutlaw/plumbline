import { Graph, type E } from '../ad/graph.ts';
import { Tape } from '../ad/tape.ts';
import type { SparseCol } from '../num/qr.ts';
import { ExprError, parseExpr, scope } from '../model/expression.ts';
import { DIMENSIONS, type Constraint, type Doc, type Entity, type Id } from '../model/types.ts';
import { Builder, TOO_FEW } from './residuals.ts';

export interface Equation { cid: Id; e: E }
export interface VarRef { owner: Id; field: 'x' | 'y' | 'r' | 'b' | 'angle' | 'u' }

/** A sketch compiled to residuals and exact sparse derivatives. The time variable sits after the unknowns. */
export class System {
  readonly g = new Graph();
  readonly vars: VarRef[] = [];
  readonly eqs: Equation[] = [];
  /** unknowns of each equation, ascending */
  readonly pattern: number[][] = [];
  readonly errors = new Map<Id, string>();
  readonly n: number;
  readonly start: Float64Array;
  private readonly res: Tape;
  private readonly all: Tape;
  private readonly offset: number[] = [];
  private readonly dims: { cid: Id; scale: number }[] = [];
  private readonly dimTape: Tape;
  private readonly targetTape: Tape;
  private readonly targets: Id[] = [];
  /** set when some expression contains t */
  readonly animated: boolean;

  constructor(doc: Doc, only?: ReadonlySet<Id>) {
    const g = this.g;
    const index = new Map<string, number>();
    const start: number[] = [];
    const addVar = (owner: Id, field: VarRef['field'], v: number): E => {
      index.set(`${owner}.${field}`, this.vars.length);
      this.vars.push({ owner, field });
      start.push(v);
      return g.variable(this.vars.length - 1);
    };
    const ents = new Map<Id, Entity>();
    const px = new Map<Id, [E, E]>();
    const scalar = new Map<Id, E>();
    for (const e of doc.entities) {
      ents.set(e.id, e);
      if (e.type === 'point') {
        px.set(e.id, e.fixed ? [g.num(e.x), g.num(e.y)] : [addVar(e.id, 'x', e.x), addVar(e.id, 'y', e.y)]);
      } else if (e.type === 'circle') scalar.set(e.id, addVar(e.id, 'r', e.r));
      else if (e.type === 'ellipse') scalar.set(e.id, addVar(e.id, 'b', e.b));
      else if (e.type === 'body') scalar.set(e.id, addVar(e.id, 'angle', e.angle));
    }
    const active = doc.constraints.filter((c) => !only || only.has(c.id));
    // Curve parameters of contact points are unknowns too, so reserve them before the time index is known.
    const b = new Builder(g, ents, px, scalar, doc.constraints);
    for (const c of active) if (!c.driven && b.needsParameter(c)) scalar.set(c.id, addVar(c.id, 'u', c.u ?? Builder.guessParameter(c, ents)));
    this.n = this.vars.length;
    const time = g.variable(this.n);
    const look = scope(g, doc.params, time);

    for (const e of doc.entities) {
      if (e.type === 'arc') this.eqs.push({ cid: `arc:${e.id}`, e: b.arcClosure(e) });
    }
    const dimExpr: E[] = [], targetExpr: E[] = [];
    for (const c of active) {
      try {
        let value: E | undefined;
        if (DIMENSIONS.has(c.type)) {
          const m = b.measure(c);
          this.dims.push({ cid: c.id, scale: m.angular ? 180 / Math.PI : 1 });
          dimExpr.push(m.e);
        }
        if (c.driven) continue;
        if (DIMENSIONS.has(c.type) || c.type === 'bodyLine') {
          value = parseExpr(g, c.value ?? '0', look);
          targetExpr.push(value);
          this.targets.push(c.id);
        }
        for (const e of b.residuals(c, value)) this.eqs.push({ cid: c.id, e });
      } catch (err) {
        if (!(err instanceof ExprError) && !(err instanceof TOO_FEW)) throw err;
        this.errors.set(c.id, err.message);
      }
    }
    const jac: E[] = [];
    let animated = false;
    for (const q of this.eqs) {
      const grad = g.gradient(q.e);
      if (grad.has(this.n)) animated = true;
      const vs = [...grad.keys()].filter((v) => v < this.n).sort((p, r) => p - r);
      this.pattern.push(vs);
      this.offset.push(jac.length);
      for (const v of vs) jac.push(grad.get(v) as E);
    }
    this.animated = animated;
    const residuals = this.eqs.map((q) => q.e);
    this.res = new Tape(g, residuals);
    this.all = new Tape(g, [...residuals, ...jac]);
    this.dimTape = new Tape(g, dimExpr);
    this.targetTape = new Tape(g, targetExpr);
    this.start = Float64Array.from([...start, 0]);
    this.index = index;
  }

  private readonly index: Map<string, number>;

  varOf(owner: Id, field: VarRef['field']): number { return this.index.get(`${owner}.${field}`) ?? -1; }
  get tapeLength(): number { return this.all.length; }

  residual(x: Float64Array): Float64Array { return this.res.run(x); }

  /** Residuals plus Jacobian rows over the unknowns. */
  linearize(x: Float64Array): { r: Float64Array; rows: SparseCol[] } {
    const out = this.all.run(x);
    const m = this.eqs.length;
    const rows = this.pattern.map((vs, i) => {
      const at = m + this.offset[i];
      return { idx: vs, val: Array.from(out.subarray(at, at + vs.length)) };
    });
    return { r: out.slice(0, m), rows };
  }

  jet(x: Float64Array, v: Float64Array, a: Float64Array): { d1: Float64Array; d2: Float64Array } { return this.res.jet(x, v, a); }

  /** Current values of dimensions: lengths, or degrees. */
  measure(x: Float64Array): Map<Id, number> {
    const v = this.dimTape.run(x);
    return new Map(this.dims.map((d, i) => [d.cid, v[i] * d.scale]));
  }

  /** Requested values of driving dimensions. */
  wanted(x: Float64Array): Map<Id, number> {
    const v = this.targetTape.run(x);
    return new Map(this.targets.map((c, i) => [c, v[i]]));
  }

  /** The unknowns as stored in a document (which may have moved since compilation). */
  read(doc: Doc, t: number): Float64Array {
    const x = this.start.slice();
    for (const e of doc.entities) {
      if (e.type === 'point') {
        const i = this.varOf(e.id, 'x');
        if (i >= 0) { x[i] = e.x; x[i + 1] = e.y; }
      } else if (e.type === 'circle') x[this.varOf(e.id, 'r')] = e.r;
      else if (e.type === 'ellipse') x[this.varOf(e.id, 'b')] = e.b;
      else if (e.type === 'body') x[this.varOf(e.id, 'angle')] = e.angle;
    }
    for (const c of doc.constraints) {
      const i = this.varOf(c.id, 'u');
      if (i >= 0 && c.u !== undefined) x[i] = c.u;
    }
    x[this.n] = t;
    return x;
  }

  write(doc: Doc, x: Float64Array): void {
    const ents = new Map(doc.entities.map((e) => [e.id, e]));
    const cons = new Map(doc.constraints.map((c) => [c.id, c]));
    this.vars.forEach((v, i) => {
      if (v.field === 'u') {
        const c: Constraint | undefined = cons.get(v.owner);
        if (c) c.u = x[i];
        return;
      }
      const e = ents.get(v.owner);
      if (!e) return;
      if (e.type === 'point') { if (v.field === 'x') e.x = x[i]; else e.y = x[i]; }
      else if (e.type === 'circle') e.r = x[i];
      else if (e.type === 'ellipse') e.b = x[i];
      else if (e.type === 'body') e.angle = x[i];
    });
  }
}

/** Numeric value of every parameter at time t; errors come back as text. */
export function evalParams(doc: Doc, t: number): Map<string, number | string> {
  const g = new Graph();
  const look = scope(g, doc.params, g.num(t));
  const out = new Map<string, number | string>();
  for (const p of doc.params) {
    try { out.set(p.name, g.val[look(p.name)]); } catch (err) { out.set(p.name, err instanceof Error ? err.message : 'error'); }
  }
  return out;
}

/** Value of a free expression against the document's parameters. */
export function evalText(doc: Doc, text: string, t: number): number {
  const g = new Graph();
  return g.val[parseExpr(g, text, scope(g, doc.params, g.num(t)))];
}
