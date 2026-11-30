import type { E, Graph } from '../ad/graph.ts';
import { splineAt, splineSpan, type SplineExpr } from '../model/spline.ts';
import type { ArcEnt, BodyEnt, Constraint, Entity, Id, SplineEnt } from '../model/types.ts';

/** Raised when a constraint cannot apply to what it refers to. */
export class TOO_FEW extends Error {}

type P = [E, E];
const RAD = Math.PI / 180;

export class Builder {
  private readonly g: Graph;
  private readonly ents: Map<Id, Entity>;
  private readonly px: Map<Id, [E, E]>;
  private readonly scalar: Map<Id, E>;
  private readonly root = new Map<Id, Id>();

  constructor(g: Graph, ents: Map<Id, Entity>, px: Map<Id, [E, E]>, scalar: Map<Id, E>, cons: readonly Constraint[]) {
    this.g = g; this.ents = ents; this.px = px; this.scalar = scalar;
    for (const c of cons) {
      if (c.type === 'coincident' && c.refs.length === 2) this.root.set(this.find(c.refs[0]), this.find(c.refs[1]));
    }
  }

  private find(id: Id): Id {
    let r = id;
    for (let p = this.root.get(r); p !== undefined && p !== r; p = this.root.get(r)) r = p;
    return r;
  }
  private same(a: Id, b: Id): boolean { return this.find(a) === this.find(b); }

  /** Contact of a spline away from its ends is located by an extra unknown, the curve parameter. */
  needsParameter(c: Constraint): boolean {
    const t = c.refs.map((r) => this.ents.get(r)?.type);
    if (c.type === 'pointOn') return t[1] === 'spline';
    if (c.type !== 'tangent' || t.filter((k) => k === 'spline').length !== 1) return false;
    const [a, b] = c.refs.map((r) => this.ents.get(r));
    return !!a && !!b && this.joint(a, b) === undefined;
  }

  static guessParameter(c: Constraint, ents: ReadonlyMap<Id, Entity>): number {
    const s = c.refs.map((r) => ents.get(r)).find((e): e is SplineEnt => e?.type === 'spline');
    const p = ents.get(c.refs[0]);
    if (!s || p?.type !== 'point') return 0.5;
    // The Greville abscissa of the nearest control point is close enough for Newton.
    let best = 0, d = Infinity;
    s.pts.forEach((id, i) => {
      const q = ents.get(id);
      if (q?.type !== 'point') return;
      const e = Math.hypot(q.x - p.x, q.y - p.y);
      if (e < d) { d = e; best = i; }
    });
    return Math.min(0.97, Math.max(0.03, best / (s.pts.length - 1)));
  }

  private ent(id: Id): Entity {
    const e = this.ents.get(id);
    if (!e) throw new TOO_FEW(`missing entity ${id}`);
    return e;
  }
  private pt(id: Id): P {
    const p = this.px.get(id);
    if (!p) throw new TOO_FEW('needs a point');
    return p;
  }
  private val(id: Id): [number, number] {
    const e = this.ent(id);
    return e.type === 'point' ? [e.x, e.y] : [0, 0];
  }
  private sub(a: P, b: P): P { return [this.g.sub(a[0], b[0]), this.g.sub(a[1], b[1])]; }
  private dot(a: P, b: P): E { return this.g.add(this.g.mul(a[0], b[0]), this.g.mul(a[1], b[1])); }
  private cross(a: P, b: P): E { return this.g.sub(this.g.mul(a[0], b[1]), this.g.mul(a[1], b[0])); }
  private len(a: P): E { return this.g.hypot(a[0], a[1]); }
  private dist(a: P, b: P): E { return this.len(this.sub(a, b)); }
  private dirOf(id: Id): P {
    const e = this.ent(id);
    if (e.type !== 'line') throw new TOO_FEW('needs a line');
    return this.sub(this.pt(e.p2), this.pt(e.p1));
  }
  /** Signed distance of p from the line. */
  private lineDist(p: P, id: Id): E {
    const e = this.ent(id);
    if (e.type !== 'line') throw new TOO_FEW('needs a line');
    const d = this.dirOf(id);
    return this.g.div(this.cross(d, this.sub(p, this.pt(e.p1))), this.len(d));
  }
  private center(id: Id): P {
    const e = this.ent(id);
    switch (e.type) {
      case 'point': return this.pt(id);
      case 'circle': case 'arc': case 'ellipse': case 'body': return this.pt(e.c);
      default: throw new TOO_FEW('needs a centre');
    }
  }
  private radius(id: Id): E {
    const e = this.ent(id);
    if (e.type === 'circle') return this.scalar.get(id) as E;
    if (e.type === 'arc') return this.dist(this.pt(e.p1), this.pt(e.c));
    throw new TOO_FEW('needs a circle or an arc');
  }
  private numRadius(id: Id): number {
    const e = this.ent(id);
    if (e.type === 'circle') return e.r;
    if (e.type !== 'arc') return 0;
    const [a, b] = [this.val(e.p1), this.val(e.c)];
    return Math.hypot(a[0] - b[0], a[1] - b[1]);
  }
  private body(id: Id): { e: BodyEnt; angle: E } {
    const e = this.ent(id);
    if (e.type !== 'body') throw new TOO_FEW('needs a gear, cam or wheel');
    return { e, angle: this.scalar.get(id) as E };
  }

  arcClosure(e: ArcEnt): E { return this.g.sub(this.dist(this.pt(e.c), this.pt(e.p1)), this.dist(this.pt(e.c), this.pt(e.p2))); }

  /** Two points, from two point refs or one line. */
  private pair(refs: Id[]): [P, P] {
    if (refs.length === 1) {
      const e = this.ent(refs[0]);
      if (e.type === 'line') return [this.pt(e.p1), this.pt(e.p2)];
      throw new TOO_FEW('needs a line or two points');
    }
    return [this.pt(refs[0]), this.pt(refs[1])];
  }

  measure(c: Constraint): { e: E; angular: boolean } {
    const g = this.g;
    switch (c.type) {
      case 'distance': {
        if (c.refs.length === 2 && this.ent(c.refs[1]).type === 'line') {
          return { e: g.mul(g.num(this.side(c)), this.lineDist(this.pt(c.refs[0]), c.refs[1])), angular: false };
        }
        const [a, b] = this.pair(c.refs);
        return { e: this.dist(a, b), angular: false };
      }
      case 'distanceX': case 'distanceY': {
        const k = c.type === 'distanceX' ? 0 : 1;
        const [a, b] = this.pair(c.refs);
        const e = g.sub(b[k], a[k]);
        return { e: c.branch === -1 ? g.neg(e) : e, angular: false };
      }
      case 'radius': return { e: this.radius(c.refs[0]), angular: false };
      case 'diameter': return { e: g.mul(g.num(2), this.radius(c.refs[0])), angular: false };
      case 'angle': {
        const a = this.dirOf(c.refs[0]), b = this.dirOf(c.refs[1]);
        return { e: g.atan2(this.cross(a, b), this.dot(a, b)), angular: true };
      }
      case 'motor': {
        const e = this.ent(c.refs[0]);
        if (e.type === 'body') return { e: this.scalar.get(e.id) as E, angular: true };
        const d = this.dirOf(c.refs[0]);
        return { e: g.atan2(d[1], d[0]), angular: true };
      }
      default: throw new TOO_FEW('not a dimension');
    }
  }

  /** Side of a point relative to a line, remembered so that the solver cannot flip it. */
  private side(c: Constraint): number {
    if (c.branch === 1 || c.branch === -1) return c.branch;
    const l = this.ent(c.refs[1]);
    if (l.type !== 'line') return 1;
    const a = this.val(l.p1), b = this.val(l.p2), p = this.val(c.refs[0]);
    return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) < 0 ? -1 : 1;
  }

  /** Angle of direction d minus `a`, wrapped, written without a jump near the solution. */
  private angleTo(sinE: E, cosE: E, a: E): E {
    const g = this.g, s = g.sin(a), k = g.cos(a);
    return g.atan2(g.sub(g.mul(sinE, k), g.mul(cosE, s)), g.add(g.mul(cosE, k), g.mul(sinE, s)));
  }
  private wrap(e: E): E { return this.g.atan2(this.g.sin(e), this.g.cos(e)); }

  residuals(c: Constraint, value: E | undefined): E[] {
    const g = this.g, r = c.refs;
    const types = r.map((id) => this.ent(id).type);
    switch (c.type) {
      case 'coincident': { const d = this.sub(this.pt(r[0]), this.pt(r[1])); return [d[0], d[1]]; }
      case 'concentric': { const d = this.sub(this.center(r[0]), this.center(r[1])); return [d[0], d[1]]; }
      case 'horizontal': { const [a, b] = this.pair(r); return [g.sub(b[1], a[1])]; }
      case 'vertical': { const [a, b] = this.pair(r); return [g.sub(b[0], a[0])]; }
      case 'distance': case 'distanceX': case 'distanceY': case 'radius': case 'diameter':
        return [g.sub(this.measure(c).e, value as E)];
      case 'angle': {
        const a = this.dirOf(r[0]), b = this.dirOf(r[1]);
        return [this.angleTo(this.cross(a, b), this.dot(a, b), g.mul(g.num(RAD), value as E))];
      }
      case 'motor': {
        const a = g.mul(g.num(RAD), value as E);
        if (types[0] === 'body') return [g.sub(this.body(r[0]).angle, a)];
        const d = this.dirOf(r[0]);
        return [this.angleTo(d[1], d[0], a)];
      }
      case 'bodyLine': {
        const d = this.dirOf(r[1]);
        return [this.angleTo(d[1], d[0], g.sub(this.body(r[0]).angle, g.mul(g.num(RAD), value as E)))];
      }
      case 'parallel': case 'perpendicular': {
        const a = this.dirOf(r[0]), b = this.dirOf(r[1]);
        const n = g.mul(this.len(a), this.len(b));
        return [g.div(c.type === 'parallel' ? this.cross(a, b) : this.dot(a, b), n)];
      }
      case 'equal': {
        if (types[0] === 'line' && types[1] === 'line') return [g.sub(this.len(this.dirOf(r[0])), this.len(this.dirOf(r[1])))];
        return [g.sub(this.radius(r[0]), this.radius(r[1]))];
      }
      case 'midpoint': {
        const [a, b] = this.pair([r[1]]);
        const p = this.pt(r[0]);
        return [0, 1].map((k) => g.sub(p[k], g.mul(g.num(0.5), g.add(a[k], b[k]))));
      }
      case 'symmetric': {
        const a = this.pt(r[0]), b = this.pt(r[1]), d = this.dirOf(r[2]);
        const mid: P = [g.mul(g.num(0.5), g.add(a[0], b[0])), g.mul(g.num(0.5), g.add(a[1], b[1]))];
        return [this.lineDist(mid, r[2]), g.div(this.dot(this.sub(b, a), d), this.len(d))];
      }
      case 'pointOn': return this.pointOn(c);
      case 'tangent': return this.tangent(c);
      case 'curvature': return this.curvature(c);
      case 'mesh': return [this.mesh(r[0], r[1])];
      case 'onCam': {
        const b = this.body(r[1]);
        if (b.e.shape.kind !== 'cam') throw new TOO_FEW('needs a cam');
        const s = b.e.shape;
        const d = this.sub(this.pt(r[0]), this.pt(b.e.c));
        const phi = g.sub(g.atan2(d[1], d[0]), b.angle);
        const w = g.mul(g.num(0.5), g.add(g.one, g.cos(g.mul(g.num(s.lobes), phi))));
        return [g.sub(this.len(d), g.add(g.num(s.base), g.mul(g.num(s.lift), g.pow(w, g.num(s.power)))))];
      }
    }
  }

  private spline(e: SplineEnt, u: E): SplineExpr {
    const pts = e.pts.map((id) => this.pt(id));
    return splineAt(this.g, pts.map((p) => p[0]), pts.map((p) => p[1]), e.weights ?? pts.map(() => 1), e.degree, u);
  }

  private pointOn(c: Constraint): E[] {
    const g = this.g, p = this.pt(c.refs[0]), e = this.ent(c.refs[1]);
    switch (e.type) {
      case 'line': return [this.lineDist(p, e.id)];
      case 'circle': case 'arc': return [g.sub(this.dist(p, this.pt(e.c)), this.radius(e.id))];
      case 'ellipse': {
        const ax = this.sub(this.pt(e.a), this.pt(e.c)), a = this.len(ax), d = this.sub(p, this.pt(e.c));
        const s = g.div(this.dot(d, ax), g.sqr(a)), q = g.div(this.cross(ax, d), g.mul(a, this.scalar.get(e.id) as E));
        return [g.mul(a, g.sub(g.hypot(s, q), g.one))];
      }
      case 'spline': {
        const s = this.spline(e, this.scalar.get(c.id) as E);
        return [g.sub(p[0], s.x), g.sub(p[1], s.y)];
      }
      default: throw new TOO_FEW('needs a curve');
    }
  }

  /** Shared end of two curves: [end of a, end of b], if there is one. */
  private joint(a: Entity, b: Entity): [Id, Id] | undefined {
    for (const p of ends(a) ?? []) for (const q of ends(b) ?? []) if (this.same(p, q)) return [p, q];
    return undefined;
  }

  /** Tangent direction of a curve at one of its ends. */
  private endTangent(e: Entity, at: Id): P {
    if (e.type === 'line') return this.dirOf(e.id);
    if (e.type === 'arc') { const d = this.sub(this.pt(at), this.pt(e.c)); return [this.g.neg(d[1]), d[0]]; }
    if (e.type === 'spline') { const s = this.splineEnd(e, at); return [s.dx, s.dy]; }
    throw new TOO_FEW('curve has no ends');
  }
  private splineEnd(e: SplineEnt, at: Id): SplineExpr {
    const pts = e.pts.map((id) => this.pt(id));
    const first = e.pts[0] === at;
    return splineSpan(this.g, pts.map((p) => p[0]), pts.map((p) => p[1]), e.weights ?? pts.map(() => 1), e.degree,
      first ? 0 : pts.length - e.degree - 1, first ? this.g.zero : this.g.one);
  }

  private tangent(c: Constraint): E[] {
    const g = this.g;
    const a = this.ent(c.refs[0]), b = this.ent(c.refs[1]);
    const j = this.joint(a, b);
    if (j) {
      // At a shared end "distance equals radius" has a vanishing gradient, so compare directions.
      const u = this.endTangent(a, j[0]), v = this.endTangent(b, j[1]);
      return [g.div(this.cross(u, v), g.mul(this.len(u), this.len(v)))];
    }
    const order = ['line', 'circle', 'arc', 'ellipse', 'spline'];
    const [p, q] = order.indexOf(a.type) <= order.indexOf(b.type) ? [a, b] : [b, a];
    if (p.type === 'line') {
      if (q.type === 'circle' || q.type === 'arc') {
        const s = this.tangentSide(c, p.id, q.c);
        return [g.sub(g.mul(g.num(s), this.lineDist(this.pt(q.c), p.id)), this.radius(q.id))];
      }
      if (q.type === 'ellipse') {
        const d = this.dirOf(p.id), n = this.len(d), ax = this.sub(this.pt(q.a), this.pt(q.c));
        const s = this.tangentSide(c, p.id, q.c);
        // Support of the ellipse along the unit normal of the line.
        const na = g.div(this.cross(d, ax), n);
        const nb = g.div(g.mul(this.scalar.get(q.id) as E, this.dot(d, ax)), g.mul(n, this.len(ax)));
        return [g.sub(g.mul(g.num(s), this.lineDist(this.pt(q.c), p.id)), g.hypot(na, nb))];
      }
      if (q.type === 'spline') {
        const s = this.spline(q, this.scalar.get(c.id) as E), d = this.dirOf(p.id);
        const dv: P = [s.dx, s.dy];
        return [this.lineDist([s.x, s.y], p.id), g.div(this.cross(d, dv), g.mul(this.len(d), this.len(dv)))];
      }
    }
    if (p.type === 'circle' || p.type === 'arc') {
      if (q.type === 'circle' || q.type === 'arc') {
        const d = this.dist(this.pt(p.c), this.pt(q.c));
        const r1 = this.radius(p.id), r2 = this.radius(q.id);
        const [x, y] = [this.val(p.c), this.val(q.c)];
        const n = Math.hypot(x[0] - y[0], x[1] - y[1]), m1 = this.numRadius(p.id), m2 = this.numRadius(q.id);
        const k = c.branch ?? (Math.abs(n - m1 - m2) <= Math.abs(n - Math.abs(m1 - m2)) ? 0 : m1 > m2 ? 1 : -1);
        if (k === 0) return [g.sub(d, g.add(r1, r2))];
        return [g.sub(d, k > 0 ? g.sub(r1, r2) : g.sub(r2, r1))];
      }
      if (q.type === 'spline') {
        const s = this.spline(q, this.scalar.get(c.id) as E);
        const d = this.sub([s.x, s.y], this.pt(p.c)), dv: P = [s.dx, s.dy];
        return [g.sub(this.len(d), this.radius(p.id)), g.div(this.dot(d, dv), g.mul(this.len(d), this.len(dv)))];
      }
    }
    throw new TOO_FEW(`tangency between ${a.type} and ${b.type} is not supported`);
  }

  private tangentSide(c: Constraint, line: Id, center: Id): number {
    return this.side({ ...c, refs: [center, line] });
  }

  private curvature(c: Constraint): E[] {
    const g = this.g;
    const a = this.ent(c.refs[0]), b = this.ent(c.refs[1]);
    const j = this.joint(a, b);
    if (!j) throw new TOO_FEW('curvature continuity needs a shared end');
    const u = this.endTangent(a, j[0]), v = this.endTangent(b, j[1]);
    const n: P = [g.neg(u[1]), u[0]], un = this.len(u);
    // Component of the curvature vector along the normal of a; it does not depend on direction of travel.
    const k = (e: Entity, at: Id): E => {
      if (e.type === 'line') return g.zero;
      if (e.type === 'arc') {
        const d = this.sub(this.pt(e.c), this.pt(at));
        return g.div(this.dot(d, n), g.mul(un, this.dot(d, d)));
      }
      if (e.type !== 'spline') throw new TOO_FEW('curve has no ends');
      const s = this.splineEnd(e, at), d1: P = [s.dx, s.dy], d2: P = [s.ddx, s.ddy];
      const m: P = [g.neg(d1[1]), d1[0]];
      const dd = this.dot(d1, d1);
      // kappa N . n_hat, with n_hat parallel to m when the curves are tangent
      return g.div(g.mul(this.dot(d2, m), this.dot(m, n)), g.mul(g.mul(dd, dd), un));
    };
    const size = Math.max(1, ...c.refs.flatMap((id) => {
      const e = this.ent(id);
      const ps = ends(e) ?? [];
      const [p, q] = [this.val(ps[0]), this.val(ps[1])];
      return [Math.hypot(p[0] - q[0], p[1] - q[1])];
    }));
    return [
      g.div(this.cross(u, v), g.mul(un, this.len(v))),
      g.mul(g.num(size), g.sub(k(a, j[0]), k(b, j[1]))),
    ];
  }

  private mesh(i: Id, j: Id): E {
    const g = this.g;
    const a = this.body(i), b = this.body(j);
    const sa = a.e.shape, sb = b.e.shape;
    if (sa.kind !== 'gear' || sb.kind !== 'gear') throw new TOO_FEW('needs two gears');
    const ca = this.pt(a.e.c), cb = this.pt(b.e.c);
    const na = g.num(sa.teeth), nb = g.num(sb.teeth);
    if (sa.internal || sb.internal) {
      // Tooth of the pinion in a space of the ring, seen along the line from ring centre to pinion centre.
      const d = sa.internal ? this.sub(cb, ca) : this.sub(ca, cb);
      const al = g.atan2(d[1], d[0]);
      return this.wrap(g.sub(g.mul(na, g.sub(a.angle, al)), g.mul(nb, g.sub(b.angle, al))));
    }
    const d = this.sub(cb, ca), al = g.atan2(d[1], d[0]);
    const s = g.add(g.mul(na, g.sub(a.angle, al)), g.mul(nb, g.sub(g.sub(b.angle, al), g.num(Math.PI))));
    return this.wrap(g.sub(s, g.num(Math.PI)));
  }
}

/** End points of an open curve. */
function ends(e: Entity | undefined): Id[] | undefined {
  if (e?.type === 'line' || e?.type === 'arc') return [e.p1, e.p2];
  if (e?.type === 'spline') return [e.pts[0], e.pts[e.pts.length - 1]];
  return undefined;
}
