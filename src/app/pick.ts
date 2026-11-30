import { contains, faces } from '../geom/arrange.ts';
import { areaOf, at, nearest, type Region, type V2 } from '../geom/seg.ts';
import { bodyRadius } from '../mech/outlines.ts';
import { indexOf, pos, segsOf } from '../model/geometry.ts';
import type { Doc, Id } from '../model/types.ts';
import type { Marks } from './sheet.ts';
import type { View } from './view.ts';

/** What lies under a screen position: labels and marks first, then points, curves, bodies. */
export function pick(doc: Doc, view: View, marks: Marks, s: V2, reach: number): Id | undefined {
  for (const g of marks.glyphs) if (Math.hypot(g.at[0] - s[0], g.at[1] - s[1]) < Math.max(7, reach * 0.7)) return g.id;
  for (const l of marks.labels) if (s[0] >= l.box[0] - 2 && s[0] <= l.box[2] + 2 && s[1] >= l.box[1] - 2 && s[1] <= l.box[3] + 2) return l.id;
  const p = pickPoint(doc, view, s, reach);
  if (p) return p;
  const c = pickCurve(doc, view, s, reach);
  if (c) return c;
  const ix = indexOf(doc), m = view.model(s);
  let best: Id | undefined, small = Infinity;
  for (const e of doc.entities) {
    if (e.type !== 'body') continue;
    const q = pos(ix, e.c), r = bodyRadius(e.shape), d = Math.hypot(q[0] - m[0], q[1] - m[1]);
    const ring = e.shape.kind === 'gear' && e.shape.internal === true;
    if (d < r && (!ring || d > r * 0.82) && r < small) { small = r; best = e.id; }
  }
  return best;
}

export function pickPoint(doc: Doc, view: View, s: V2, reach: number, skip?: ReadonlySet<Id>): Id | undefined {
  let best: Id | undefined, d = reach;
  for (const e of doc.entities) {
    if (e.type !== 'point' || skip?.has(e.id)) continue;
    const p = view.screen([e.x, e.y]), q = Math.hypot(p[0] - s[0], p[1] - s[1]);
    if (q < d) { d = q; best = e.id; }
  }
  return best;
}

export function pickCurve(doc: Doc, view: View, s: V2, reach: number, skip?: ReadonlySet<Id>): Id | undefined {
  const ix = indexOf(doc), m = view.model(s);
  let best: Id | undefined, d = reach * 0.8 / view.scale;
  for (const e of doc.entities) {
    if (e.type === 'point' || e.type === 'body' || skip?.has(e.id)) continue;
    for (const g of segsOf(ix, e)) { const q = nearest(g, m).d * (e.construction ? 1.15 : 1); if (q < d) { d = q; best = e.id; } }
  }
  return best;
}

export interface Enclosed { region: Region; ids: Id[] }

/** The closed area around a point, and the curves that bound it. */
export function enclosing(doc: Doc, p: V2): Enclosed | undefined {
  const ix = indexOf(doc);
  const segs = doc.entities.filter((e) => e.type !== 'point' && e.type !== 'body' && !e.construction).map((e) => ({ id: e.id, segs: segsOf(ix, e) }));
  let best: Region | undefined, small = Infinity;
  for (const f of faces(segs.flatMap((s) => s.segs))) {
    if (!contains(f, p)) continue;
    const a = areaOf(f[0]);
    if (a < small) { small = a; best = f; }
  }
  if (!best) return undefined;
  const ids = new Set<Id>();
  for (const loop of best) for (const g of loop) {
    const m = at(g, 0.5);
    for (const s of segs) if (s.segs.some((q) => nearest(q, m).d < 1e-5)) ids.add(s.id);
  }
  return { region: best, ids: [...ids] };
}
