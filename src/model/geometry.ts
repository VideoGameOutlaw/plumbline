import { boolean, faces, contains } from '../geom/arrange.ts';
import { offset, roundCorners } from '../geom/offset.ts';
import { areaOf, at, type Region, type Seg, type V2, type V3 } from '../geom/seg.ts';
import { evalText } from '../solve/system.ts';
import { splineToBeziers } from './spline.ts';
import type { Doc, Entity, Feature, Id } from './types.ts';

export type Index = ReadonlyMap<Id, Entity>;

export function indexOf(doc: Doc): Map<Id, Entity> { return new Map(doc.entities.map((e) => [e.id, e])); }

export function pos(ix: Index, id: Id): V2 {
  const e = ix.get(id);
  return e?.type === 'point' ? [e.x, e.y] : [0, 0];
}

/** Boundary pieces of a curve entity. */
export function segsOf(ix: Index, e: Entity): Seg[] {
  switch (e.type) {
    case 'line': return [{ k: 'L', a: pos(ix, e.p1), b: pos(ix, e.p2) }];
    case 'circle': return [{ k: 'A', c: pos(ix, e.c), r: Math.abs(e.r), t0: 0, sw: 2 * Math.PI }];
    case 'arc': {
      const c = pos(ix, e.c), p = pos(ix, e.p1), q = pos(ix, e.p2);
      const t0 = Math.atan2(p[1] - c[1], p[0] - c[0]);
      let sw = Math.atan2(q[1] - c[1], q[0] - c[0]) - t0;
      while (sw <= 1e-9) sw += 2 * Math.PI;
      return [{ k: 'A', c, r: Math.hypot(p[0] - c[0], p[1] - c[1]), t0, sw }];
    }
    case 'ellipse': {
      const c = pos(ix, e.c), a = pos(ix, e.a), ux = a[0] - c[0], uy = a[1] - c[1], n = Math.hypot(ux, uy) || 1;
      const vx = -uy / n * e.b, vy = ux / n * e.b;
      const p = (x: number, y: number, w: number): V3 => [c[0] + x * ux + y * vx, c[1] + x * uy + y * vy, w];
      const k = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1], [1, 0]];
      return [0, 2, 4, 6].map((i): Seg => ({ k: 'B', p: [0, 1, 2].map((j) => p(k[i + j][0], k[i + j][1], j === 1 ? Math.SQRT1_2 : 1)) }));
    }
    case 'spline': {
      const pts = e.pts.map((id, i): V3 => { const p = pos(ix, id); return [p[0], p[1], e.weights?.[i] ?? 1]; });
      return pts.length > e.degree ? splineToBeziers(pts, e.degree).map((p): Seg => ({ k: 'B', p })) : [];
    }
    default: return [];
  }
}

/** Region enclosed by a set of curves, holes by even-odd nesting. */
export function profile(segs: readonly Seg[]): Region {
  const fs = faces(segs);
  const outers = fs.map((f) => f[0]);
  const sizes = outers.map(areaOf);
  let out: Region = [];
  fs.forEach((f, i) => {
    const p = at(f[0][0], 0.5);
    let depth = 0;
    outers.forEach((o, j) => { if (j !== i && sizes[j] > sizes[i] * (1 + 1e-9) && contains([o], p) && !touches(o, f[0])) depth++; });
    if (depth % 2 === 0) out = out.length === 0 ? f : boolean(out, f, 'union');
  });
  return out;
}

/** Whether two loops share a piece of boundary, so that neither is an island in the other. */
function touches(a: readonly Seg[], b: readonly Seg[]): boolean {
  const key = (s: Seg): string => { const m = at(s, 0.5); return `${m[0].toFixed(5)},${m[1].toFixed(5)}`; };
  const seen = new Set(a.map(key));
  return b.some((s) => seen.has(key(s)));
}

export function rotate(r: Region, c: V2, t: number): Region {
  const k = Math.cos(t), s = Math.sin(t);
  const p = (q: V2): V2 => [c[0] + (q[0] - c[0]) * k - (q[1] - c[1]) * s, c[1] + (q[0] - c[0]) * s + (q[1] - c[1]) * k];
  return r.map((l) => l.map((g): Seg => {
    switch (g.k) {
      case 'L': return { k: 'L', a: p(g.a), b: p(g.b) };
      case 'A': return { ...g, c: p(g.c), t0: g.t0 + t };
      case 'B': return { k: 'B', p: g.p.map((q): V3 => { const [x, y] = p([q[0], q[1]]); return [x, y, q[2]]; }) };
    }
  }));
}

export interface Built { feature: Feature; region: Region; error?: string; /** used by a later feature */ consumed: boolean }

/** Replays the feature list on the solved sketch. A broken step leaves an empty region and a message. */
export function rebuild(doc: Doc, t: number): Built[] {
  const ix = indexOf(doc);
  const done = new Map<Id, Built>();
  const out: Built[] = [];
  for (const f of doc.features) {
    const b: Built = { feature: f, region: [], consumed: false };
    out.push(b);
    done.set(f.id, b);
    try {
      const input = (i: number): Region => {
        const src = done.get(f.inputs[i]);
        if (!src) throw new Error('missing input');
        src.consumed = !f.off;
        return src.region;
      };
      const size = (): number => {
        const v = evalText(doc, f.value ?? '0', t);
        if (!Number.isFinite(v)) throw new Error('size is not a number');
        return v;
      };
      if (f.off) { if (f.op !== 'profile') { b.region = done.get(f.inputs[0])?.region ?? []; if (done.has(f.inputs[0])) (done.get(f.inputs[0]) as Built).consumed = true; } continue; }
      switch (f.op) {
        case 'profile': {
          const segs = f.inputs.flatMap((id) => { const e = ix.get(id); return e ? segsOf(ix, e) : []; });
          b.region = profile(segs);
          if (b.region.length === 0) throw new Error('the curves enclose nothing');
          break;
        }
        case 'offset': b.region = offset(input(0), size()); break;
        case 'round': b.region = roundCorners(input(0), Math.abs(size())); break;
        case 'pattern': {
          const src = input(0), n = Math.max(1, Math.min(64, Math.round(evalText(doc, f.count ?? '6', t))));
          const c = f.about ? pos(ix, f.about) : [0, 0] as const;
          b.region = src;
          for (let k = 1; k < n; k++) b.region = boolean(b.region, rotate(src, c, 2 * Math.PI * k / n), 'union');
          break;
        }
        default: b.region = boolean(input(0), input(1), f.op);
      }
    } catch (err) {
      b.error = err instanceof Error ? err.message : 'failed';
    }
  }
  return out;
}
