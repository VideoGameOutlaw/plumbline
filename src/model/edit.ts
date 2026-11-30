import { intersect } from '../geom/intersect.ts';
import { at, nearest, type V2 } from '../geom/seg.ts';
import { indexOf, pos, segsOf } from './geometry.ts';
import { nextId, pointsOf, removeFrom, type Constraint, type ConstraintType, type Doc, type Id, type LineEnt } from './types.ts';

export function addPoint(doc: Doc, x: number, y: number, fixed = false): Id {
  const id = nextId(doc, 'p');
  doc.entities.push(fixed ? { id, type: 'point', x, y, fixed } : { id, type: 'point', x, y });
  return id;
}

export function addLine(doc: Doc, p1: Id, p2: Id, construction = false): Id {
  const id = nextId(doc, 'l');
  doc.entities.push(construction ? { id, type: 'line', p1, p2, construction } : { id, type: 'line', p1, p2 });
  return id;
}

export function addCircle(doc: Doc, c: Id, r: number): Id {
  const id = nextId(doc, 'c');
  doc.entities.push({ id, type: 'circle', c, r });
  return id;
}

export function addArc(doc: Doc, c: Id, p1: Id, p2: Id): Id {
  const id = nextId(doc, 'a');
  doc.entities.push({ id, type: 'arc', c, p1, p2 });
  return id;
}

export function constrain(doc: Doc, type: ConstraintType, refs: Id[], value?: string, extra: Partial<Constraint> = {}): Id {
  const id = nextId(doc, 'k');
  doc.constraints.push({ id, type, refs, ...(value === undefined ? {} : { value }), ...extra });
  return id;
}

/** The two lines that share a corner point, with their far ends. */
function corner(doc: Doc, at0: Id): { l: LineEnt; far: Id }[] | undefined {
  const ls = doc.entities.filter((e): e is LineEnt => e.type === 'line' && !e.construction && (e.p1 === at0 || e.p2 === at0));
  return ls.length === 2 ? ls.map((l) => ({ l, far: l.p1 === at0 ? l.p2 : l.p1 })) : undefined;
}

function cut(doc: Doc, l: LineEnt, from: Id, to: Id): void {
  if (l.p1 === from) l.p1 = to; else l.p2 = to;
  // The corner stays as a virtual sharp on both lines, so dimensions to it keep their meaning.
  constrain(doc, 'pointOn', [from, l.id]);
}

/** Dimensions and orientation constraints of a whole line move to its virtual corners. */
function keepLength(doc: Doc, l: LineEnt, a: Id, b: Id): void {
  for (const c of doc.constraints) {
    if (c.type === 'distance' && c.refs.length === 1 && c.refs[0] === l.id) c.refs = [a, b];
  }
}

function ready(doc: Doc, p: Id): { L: { l: LineEnt; far: Id }[]; P: V2; u: V2; v: V2; lu: number; lv: number; half: number } {
  const L = corner(doc, p);
  if (!L) throw new Error('pick a corner where exactly two lines meet');
  const ix = indexOf(doc), P = pos(ix, p), A = pos(ix, L[0].far), B = pos(ix, L[1].far);
  const lu = Math.hypot(A[0] - P[0], A[1] - P[1]), lv = Math.hypot(B[0] - P[0], B[1] - P[1]);
  const u: V2 = [(A[0] - P[0]) / lu, (A[1] - P[1]) / lu], v: V2 = [(B[0] - P[0]) / lv, (B[1] - P[1]) / lv];
  const half = Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1]))) / 2;
  if (half < 0.01 || half > Math.PI / 2 - 0.01) throw new Error('the lines are nearly collinear');
  return { L, P, u, v, lu, lv, half };
}

/** Rounds a corner with a tangent arc and a radius dimension. */
export function filletCorner(doc: Doc, p: Id, r: number): Id {
  const { L, P, u, v, lu, lv, half } = ready(doc, p);
  const d = r / Math.tan(half);
  if (!(r > 0) || d > 0.95 * Math.min(lu, lv)) throw new Error('the radius does not fit the corner');
  for (const { l, far } of L) keepLength(doc, l, p, far);
  const q1 = addPoint(doc, P[0] + u[0] * d, P[1] + u[1] * d), q2 = addPoint(doc, P[0] + v[0] * d, P[1] + v[1] * d);
  const m = Math.hypot(u[0] + v[0], u[1] + v[1]), h = r / Math.sin(half);
  const c = addPoint(doc, P[0] + (u[0] + v[0]) / m * h, P[1] + (u[1] + v[1]) / m * h);
  cut(doc, L[0].l, p, q1);
  cut(doc, L[1].l, p, q2);
  // Counter-clockwise order of the short way round.
  const ccw = u[0] * v[1] - u[1] * v[0] < 0;
  const a = addArc(doc, c, ccw ? q1 : q2, ccw ? q2 : q1);
  constrain(doc, 'tangent', [L[0].l.id, a]);
  constrain(doc, 'tangent', [L[1].l.id, a]);
  constrain(doc, 'radius', [a], String(Number(r.toFixed(4))));
  return a;
}

/** Cuts a corner off by equal setbacks. */
export function chamferCorner(doc: Doc, p: Id, d: number): Id {
  const { L, P, u, v, lu, lv } = ready(doc, p);
  if (!(d > 0) || d > 0.95 * Math.min(lu, lv)) throw new Error('the chamfer does not fit the corner');
  for (const { l, far } of L) keepLength(doc, l, p, far);
  const q1 = addPoint(doc, P[0] + u[0] * d, P[1] + u[1] * d), q2 = addPoint(doc, P[0] + v[0] * d, P[1] + v[1] * d);
  cut(doc, L[0].l, p, q1);
  cut(doc, L[1].l, p, q2);
  const l = addLine(doc, q1, q2), text = String(Number(d.toFixed(4)));
  constrain(doc, 'distance', [p, q1], text);
  constrain(doc, 'distance', [p, q2], text);
  return l;
}

/** Removes the span of a line, circle or arc under the click, up to its neighbours. */
export function trim(doc: Doc, id: Id, click: V2): void {
  const ix = indexOf(doc), e = ix.get(id);
  if (!e || (e.type !== 'line' && e.type !== 'circle' && e.type !== 'arc')) throw new Error('trim works on lines, circles and arcs');
  const s = segsOf(ix, e)[0];
  const cuts: { u: number; by: Id }[] = [];
  for (const o of doc.entities) {
    if (o.id === id || o.type === 'point' || o.type === 'body' || ('construction' in o && o.construction)) continue;
    for (const g of segsOf(ix, o)) for (const [u] of intersect(s, g, 1e-7)) {
      if (e.type !== 'circle' && (u < 1e-6 || u > 1 - 1e-6)) continue;
      if (!cuts.some((c) => Math.abs(c.u - u) < 1e-7)) cuts.push({ u, by: o.id });
    }
  }
  cuts.sort((a, b) => a.u - b.u);
  const w = nearest(s, click).u;
  if (cuts.length === 0) { removeFrom(doc, new Set([id])); return; }
  const meet = (c: { u: number; by: Id }): Id => {
    const p = at(s, c.u), q = addPoint(doc, p[0], p[1]);
    constrain(doc, 'pointOn', [q, c.by]);
    return q;
  };
  if (e.type === 'circle') {
    if (cuts.length < 2) throw new Error('a circle needs two crossings to be trimmed');
    // The arc that stays runs from the cut after the click, round to the cut before it.
    const next = cuts.find((c) => c.u > w) ?? cuts[0], prev = [...cuts].reverse().find((c) => c.u < w) ?? cuts[cuts.length - 1];
    const a = addArc(doc, e.c, meet(next), meet(prev));
    for (const c of doc.constraints) c.refs = c.refs.map((r) => (r === id ? a : r));
    doc.entities = doc.entities.filter((q) => q.id !== id);
    for (const f of doc.features) f.inputs = f.inputs.map((r) => (r === id ? a : r));
    return;
  }
  const next = cuts.find((c) => c.u > w), prev = [...cuts].reverse().find((c) => c.u < w);
  const old = [e.p1, e.p2];
  if (next && prev) {
    const q1 = meet(prev), q2 = meet(next);
    if (e.type === 'line') { const l = addLine(doc, q2, e.p2); constrain(doc, 'parallel', [id, l]); constrain(doc, 'pointOn', [q2, id]); }
    else { const a = addArc(doc, e.c, q2, e.p2); constrain(doc, 'equal', [id, a]); }
    doc.constraints = doc.constraints.filter((c) => !(c.type === 'distance' && c.refs.length === 1 && c.refs[0] === id));
    e.p2 = q1;
  } else if (next) e.p1 = meet(next);
  else if (prev) e.p2 = meet(prev);
  dropLonePoints(doc, old);
}

/** Forgets those of the candidate points that no curve uses and no constraint needs. */
function dropLonePoints(doc: Doc, candidates: readonly Id[]): void {
  const used = new Set<Id>();
  for (const e of doc.entities) {
    if (e.type === 'line') { used.add(e.p1); used.add(e.p2); }
    else if (e.type === 'arc') { used.add(e.c); used.add(e.p1); used.add(e.p2); }
    else if (e.type === 'circle' || e.type === 'body') used.add(e.c);
    else if (e.type === 'ellipse') { used.add(e.c); used.add(e.a); }
    else if (e.type === 'spline') for (const p of e.pts) used.add(p);
  }
  for (const c of doc.constraints) for (const r of c.refs) used.add(r);
  for (const f of doc.features) if (f.about) used.add(f.about);
  doc.entities = doc.entities.filter((e) => !candidates.includes(e.id) || used.has(e.id));
}

/** Joins two points into one entity where possible, so shared corners stay shared. */
export function mergePoints(doc: Doc, keep: Id, gone: Id): void {
  for (const e of doc.entities) {
    if (e.type === 'line') { if (e.p1 === gone) e.p1 = keep; if (e.p2 === gone) e.p2 = keep; }
    else if (e.type === 'arc') { if (e.c === gone) e.c = keep; if (e.p1 === gone) e.p1 = keep; if (e.p2 === gone) e.p2 = keep; }
    else if (e.type === 'circle' || e.type === 'body') { if (e.c === gone) e.c = keep; }
    else if (e.type === 'ellipse') { if (e.c === gone) e.c = keep; if (e.a === gone) e.a = keep; }
    else if (e.type === 'spline') e.pts = e.pts.map((p) => (p === gone ? keep : p));
  }
  for (const c of doc.constraints) c.refs = c.refs.map((r) => (r === gone ? keep : r));
  doc.constraints = doc.constraints.filter((c) => new Set(c.refs).size === c.refs.length);
  for (const f of doc.features) if (f.about === gone) f.about = keep;
  doc.traces = [...new Set(doc.traces.map((p) => (p === gone ? keep : p)))];
  doc.entities = doc.entities.filter((e) => e.id !== gone);
  // Curves that collapsed to a point have nothing left to show.
  removeFrom(doc, new Set(doc.entities.filter((e) => e.type !== 'point' && e.type !== 'spline' && new Set(pointsOf(e)).size < pointsOf(e).length).map((e) => e.id)));
}
