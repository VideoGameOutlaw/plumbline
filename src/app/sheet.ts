import { outline, type Region, type V2 } from '../geom/seg.ts';
import { placed } from '../mech/outlines.ts';
import { indexOf, pos, segsOf, type Index } from '../model/geometry.ts';
import { DIMENSIONS, pointsOf, type Constraint, type Entity, type Id } from '../model/types.ts';
import { drawDims, type Label } from './dims.ts';
import { mark } from './glyphs.ts';
import { INK, lettering, path, pencil, ring, WEIGHT } from './ink.ts';
import type { Store } from './store.ts';
import { niceStep, type View } from './view.ts';

export interface Overlay {
  /** rubber-band curves of the tool in hand, in model units */
  ghosts: V2[][];
  snap?: { p: V2; kind: string };
  guides: [V2, V2][];
  stroke: V2[];
  fitCurve?: V2[];
  fitBars?: V2[][];
  face?: Region;
  marquee?: [V2, V2];
}

export interface Marks { labels: Label[]; glyphs: { id: Id; at: V2 }[] }

let grain: HTMLCanvasElement | undefined;
function film(ctx: CanvasRenderingContext2D, view: View): void {
  ctx.fillStyle = INK.film;
  ctx.fillRect(0, 0, view.width, view.height);
  if (!grain) {
    grain = document.createElement('canvas');
    grain.width = grain.height = 256;
    const g = grain.getContext('2d');
    if (g) {
      let s = 11;
      const r = (): number => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
      for (let i = 0; i < 2600; i++) { g.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.5)' : 'rgba(120,145,160,0.07)'; g.fillRect(r() * 256, r() * 256, 1 + r() * 1.4, 1); }
    }
  }
  const p = ctx.createPattern(grain, 'repeat');
  if (p) { ctx.fillStyle = p; ctx.fillRect(0, 0, view.width, view.height); }
  const glow = ctx.createRadialGradient(view.width * 0.4, view.height * 0.35, 0, view.width * 0.4, view.height * 0.35, Math.max(view.width, view.height) * 0.8);
  glow.addColorStop(0, 'rgba(255,255,255,0.5)');
  glow.addColorStop(1, 'rgba(205,219,227,0.35)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, view.width, view.height);
}

function grid(ctx: CanvasRenderingContext2D, view: View): void {
  const step = niceStep(view.scale, 14);
  const a = view.model([0, view.height]), b = view.model([view.width, 0]);
  const lines = (s: number, alpha: number): void => {
    ctx.strokeStyle = `rgba(110,150,172,${alpha})`;
    ctx.lineWidth = 0.5;
    ctx.beginPath();
    for (let x = Math.ceil(a[0] / s) * s; x <= b[0]; x += s) { const q = Math.round(view.screen([x, 0])[0]) + 0.5; ctx.moveTo(q, 0); ctx.lineTo(q, view.height); }
    for (let y = Math.ceil(a[1] / s) * s; y <= b[1]; y += s) { const q = Math.round(view.screen([0, y])[1]) + 0.5; ctx.moveTo(0, q); ctx.lineTo(view.width, q); }
    ctx.stroke();
  };
  lines(step, 0.1);
  lines(step * 5, 0.13);
}

function trace(ctx: CanvasRenderingContext2D, loop: readonly V2[], view: View): void {
  loop.forEach((p, i) => { const s = view.screen(p); if (i === 0) ctx.moveTo(s[0], s[1]); else ctx.lineTo(s[0], s[1]); });
  ctx.closePath();
}

/** Section lining of a region. */
function hatch(ctx: CanvasRenderingContext2D, r: Region, view: View, color: string, gap: number): void {
  ctx.save();
  ctx.beginPath();
  for (const loop of r) trace(ctx, outline(loop, 0.25 / view.scale), view);
  ctx.fillStyle = 'rgba(208,220,227,0.42)';
  ctx.fill('evenodd');
  ctx.clip('evenodd');
  ctx.strokeStyle = color;
  ctx.lineWidth = 0.5;
  ctx.beginPath();
  for (let x = -view.height; x < view.width; x += gap) { ctx.moveTo(x, view.height); ctx.lineTo(x + view.height, 0); }
  ctx.stroke();
  ctx.restore();
}

/** Freedom of a drawn entity: the most any of its unknowns can still move. */
function mobility(store: Store, e: Entity): number {
  if (!store.diag.ok) return 0;
  let m = e.type === 'circle' || e.type === 'ellipse' || e.type === 'body' ? store.freedomOf(e.id) : 0;
  for (const p of pointsOf(e)) m = Math.max(m, store.freedomOf(p));
  return m;
}

export function drawSheet(ctx: CanvasRenderingContext2D, store: Store, view: View, over: Overlay, dpr: number): Marks {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  film(ctx, view);
  grid(ctx, view);
  const doc = store.doc, ix = indexOf(doc), mech = store.sys.animated;
  const hot = (id: Id): boolean => store.sel.has(id) || store.hover === id || store.lit.has(id);
  const finals = store.built.filter((b) => !b.consumed && !b.error && !b.feature.off && b.region.length > 0);

  for (const b of finals) {
    hatch(ctx, b.region, view, 'rgba(90,108,118,0.33)', 7);
    ctx.strokeStyle = pencil(ctx, INK.graphite);
    ctx.lineWidth = WEIGHT.heavy;
    for (const loop of b.region) { ctx.beginPath(); trace(ctx, outline(loop, 0.1 / view.scale), view); ctx.stroke(); }
  }
  if (over.face) hatch(ctx, over.face, view, 'rgba(38,44,49,0.5)', 5);

  for (const tr of store.traces) {
    ctx.strokeStyle = INK.mid;
    ctx.lineWidth = WEIGHT.medium;
    ctx.setLineDash([7, 3, 1.5, 3]);
    path(ctx, tr.pts.map((p) => view.screen(p)));
    ctx.stroke();
    ctx.setLineDash([]);
  }

  for (const e of doc.entities) if (e.type === 'body') body(ctx, store, view, ix, e, hot(e.id));
  centres(ctx, store, view, ix, finals.length > 0, hot);
  curves(ctx, store, view, ix, finals.length > 0, hot);
  if (mech) bars(ctx, store, view, ix, hot);
  for (const e of doc.entities) if (e.type === 'spline' && (hot(e.id) || e.pts.some((p) => store.freedomOf(p) > 0 || hot(p)))) cage(ctx, view, ix, e.pts);
  points(ctx, store, view, mech, hot);
  const glyphs = store.showGlyphs ? constraintMarks(ctx, store, view, ix, hot) : [];
  const labels = store.showDims ? drawDims(ctx, store, view) : [];
  if (store.showVectors && mech) vectors(ctx, store, view);
  overlay(ctx, view, over);
  return { labels, glyphs };
}

function body(ctx: CanvasRenderingContext2D, store: Store, view: View, ix: Index, e: Extract<Entity, { type: 'body' }>, hot: boolean): void {
  const loops = placed(e, pos(ix, e.c));
  ctx.beginPath();
  for (const l of loops) trace(ctx, l, view);
  if (e.shape.kind === 'crank') {
    // Disc, arm and pin overlap, so each is closed on its own.
    loops.forEach((l, i) => { ctx.beginPath(); trace(ctx, l, view); ctx.fillStyle = i === 2 ? INK.film : 'rgba(224,233,238,0.8)'; ctx.fill(); stroke(); });
    return;
  }
  ctx.fillStyle = e.shape.kind === 'blade' ? 'rgba(206,218,225,0.5)' : 'rgba(224,233,238,0.72)';
  ctx.fill('evenodd');
  stroke();
  function stroke(): void {
    ctx.strokeStyle = pencil(ctx, mobility(store, e) > 0 ? INK.blue : INK.graphite);
    ctx.lineWidth = hot ? WEIGHT.heavy + 0.8 : e.shape.kind === 'blade' ? WEIGHT.medium : 1.6;
    ctx.stroke();
  }
}

/** Centre crosses, drawn under everything that carries weight. */
function centres(ctx: CanvasRenderingContext2D, store: Store, view: View, ix: Index, part: boolean, hot: (id: Id) => boolean): void {
  if (!store.sys.animated) {
    ctx.strokeStyle = INK.mid;
    ctx.lineWidth = WEIGHT.fine;
    for (const e of store.doc.entities) {
      if (e.type !== 'circle' && e.type !== 'arc') continue;
      const c = view.screen(pos(ix, e.c)), s = segsOf(ix, e)[0];
      if (s.k !== 'A') continue;
      const r = Math.min(s.r * view.scale, 400) + (part || hot(e.id) ? 9 : 7);
      if (e.type === 'arc' && r > 90) continue;
      ctx.setLineDash([12, 3, 3, 3]);
      path(ctx, [[c[0] - r, c[1]], [c[0] + r, c[1]]]); ctx.stroke();
      path(ctx, [[c[0], c[1] - r], [c[0], c[1] + r]]); ctx.stroke();
      ctx.setLineDash([]);
    }
  }
}

/** Bars as flat links with eyes, and plates where three bars close a triangle. */
function bars(ctx: CanvasRenderingContext2D, store: Store, view: View, ix: Index, hot: (id: Id) => boolean): void {
  const list = store.doc.entities.filter((e) => e.type === 'line' && !e.construction && isBar(store, e.id));
  const near = new Map<Id, Set<Id>>();
  for (const e of list) if (e.type === 'line') for (const [a, b] of [[e.p1, e.p2], [e.p2, e.p1]]) { const s = near.get(a); if (s) s.add(b); else near.set(a, new Set([b])); }
  const S = (id: Id): V2 => view.screen(pos(ix, id));
  ctx.fillStyle = 'rgba(198,212,221,0.5)';
  for (const [a, sa] of near) for (const b of sa) if (b > a) for (const c of near.get(b) ?? []) if (c > b && sa.has(c)) { path(ctx, [S(a), S(b), S(c)], true); ctx.fill(); }
  for (const e of list) {
    if (e.type !== 'line') continue;
    const a = S(e.p1), b = S(e.p2), t = Math.atan2(b[1] - a[1], b[0] - a[0]), r = 5.5;
    ctx.beginPath();
    ctx.arc(a[0], a[1], r, t + Math.PI / 2, t + 1.5 * Math.PI);
    ctx.arc(b[0], b[1], r, t - Math.PI / 2, t + Math.PI / 2);
    ctx.closePath();
    ctx.fillStyle = 'rgba(226,235,240,0.86)';
    ctx.fill();
    ctx.strokeStyle = pencil(ctx, mobility(store, e) > 0 ? INK.blue : INK.graphite);
    ctx.lineWidth = hot(e.id) ? 2.6 : 1.5;
    ctx.stroke();
  }
}

/** In a mechanism, a line with a length of its own is a link. */
function isBar(store: Store, id: Id): boolean {
  return store.sys.animated && store.doc.constraints.some((c) => c.type === 'distance' && c.refs.length === 1 && c.refs[0] === id);
}

function curves(ctx: CanvasRenderingContext2D, store: Store, view: View, ix: Index, part: boolean, hot: (id: Id) => boolean): void {
  const mech = store.sys.animated;
  for (const e of store.doc.entities) {
    if (e.type === 'point' || e.type === 'body') continue;
    if (e.type === 'line' && !e.construction && isBar(store, e.id)) continue;
    const segs = segsOf(ix, e);
    if (segs.length === 0) continue;
    const free = mobility(store, e) > 0, on = hot(e.id);
    let pts = outline(segs, 0.12 / view.scale).map((p) => view.screen(p));
    ctx.strokeStyle = pencil(ctx, free ? INK.blue : e.construction ? INK.mid : INK.graphite);
    ctx.lineWidth = e.construction ? WEIGHT.fine : part && !free ? WEIGHT.fine : mech && e.type === 'line' ? 2.6 : WEIGHT.heavy;
    if (on) ctx.lineWidth += 1.2;
    if (e.type === 'line' && !mech && !e.construction) {
      // Draughtsman's corners: lines run a hair past their ends.
      const [a, b] = pts, n = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, k = Math.min(3, n * 0.05), ux = (b[0] - a[0]) / n * k, uy = (b[1] - a[1]) / n * k;
      pts = [[a[0] - ux, a[1] - uy], [b[0] + ux, b[1] + uy]];
    }
    ctx.setLineDash(e.construction ? [14, 4, 3, 4] : []);
    path(ctx, pts);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

function cage(ctx: CanvasRenderingContext2D, view: View, ix: Index, pts: readonly Id[]): void {
  ctx.strokeStyle = INK.light;
  ctx.lineWidth = WEIGHT.fine;
  ctx.setLineDash([3, 3]);
  path(ctx, pts.map((p) => view.screen(pos(ix, p))));
  ctx.stroke();
  ctx.setLineDash([]);
}

function points(ctx: CanvasRenderingContext2D, store: Store, view: View, mech: boolean, hot: (id: Id) => boolean): void {
  for (const e of store.doc.entities) {
    if (e.type !== 'point') continue;
    const p = view.screen([e.x, e.y]), f = store.diag.ok ? store.freedomOf(e.id) : 0, on = hot(e.id);
    if (e.fixed && mech) {
      ctx.strokeStyle = INK.graphite;
      ctx.lineWidth = WEIGHT.medium;
      path(ctx, [p, [p[0] - 8, p[1] + 13], [p[0] + 8, p[1] + 13]], true); ctx.stroke();
      ctx.lineWidth = WEIGHT.fine;
      ctx.beginPath();
      for (let k = -2; k <= 2; k++) { ctx.moveTo(p[0] + k * 5 + 2, p[1] + 13); ctx.lineTo(p[0] + k * 5 - 3, p[1] + 18); }
      ctx.stroke();
    } else if (e.fixed) {
      ctx.strokeStyle = INK.mid;
      ctx.lineWidth = WEIGHT.fine;
      path(ctx, [[p[0] - 9, p[1]], [p[0] + 9, p[1]]]); ctx.stroke();
      path(ctx, [[p[0], p[1] - 9], [p[0], p[1] + 9]]); ctx.stroke();
    }
    const r = (mech ? 3.6 : f > 0 ? 3.4 : 2.1) + (on ? 1.6 : 0);
    ctx.beginPath();
    ctx.arc(p[0], p[1], r, 0, 2 * Math.PI);
    ctx.lineWidth = f > 0 || on ? 1.5 : WEIGHT.medium;
    ctx.strokeStyle = f > 0 ? INK.blue : INK.graphite;
    ctx.fillStyle = mech || f > 0 ? INK.film : INK.graphite;
    if (f === 1) ctx.fillStyle = INK.film;
    if (f >= 2) ctx.fillStyle = INK.blue;
    ctx.fill();
    ctx.stroke();
    if (f === 1) {
      // One way left to move: show which.
      const ix = store.sys.varOf(e.id, 'x');
      const z = store.diag.motions.find((m) => ix >= 0 && Math.hypot(m[ix], m[ix + 1]) > 1e-6);
      if (z) {
        const n = Math.hypot(z[ix], z[ix + 1]), u: V2 = [z[ix] / n, -z[ix + 1] / n];
        ctx.lineWidth = 1.1;
        for (const s of [1, -1]) {
          const a: V2 = [p[0] + s * u[0] * 7, p[1] + s * u[1] * 7], b: V2 = [p[0] + s * u[0] * 14, p[1] + s * u[1] * 14];
          path(ctx, [a, b, [b[0] - s * u[0] * 4 - u[1] * 2.5, b[1] - s * u[1] * 4 + u[0] * 2.5]]); ctx.stroke();
        }
      }
    }
  }
}

/** Where the mark of a constraint belongs, one spot per curve it ties. */
function spots(c: Constraint, ix: Index, view: View): V2[] {
  return c.refs.flatMap((id): V2[] => {
    const e = ix.get(id);
    if (!e) return [];
    if (e.type === 'point') return c.type === 'pointOn' || c.type === 'coincident' || c.type === 'midpoint' || c.type === 'onCam' || ((c.type === 'horizontal' || c.type === 'vertical') && id === c.refs[1]) ? [view.screen([e.x, e.y])] : [];
    if (c.type === 'pointOn' || c.type === 'midpoint' || c.type === 'symmetric' || c.type === 'onCam' || c.type === 'bodyLine') return [];
    const segs = segsOf(ix, e);
    if (segs.length === 0) return e.type === 'body' ? [view.screen(pos(ix, e.c))] : [];
    const s = segs[segs.length >> 1], o = outline([s], 1);
    const m = e.type === 'line' ? [(o[0][0] + o[1][0]) / 2, (o[0][1] + o[1][1]) / 2] as V2 : o[o.length >> 1];
    return [view.screen(m)];
  });
}

function constraintMarks(ctx: CanvasRenderingContext2D, store: Store, view: View, ix: Index, hot: (id: Id) => boolean): Marks['glyphs'] {
  const out: Marks['glyphs'] = [], used = new Map<string, number>();
  const bad = new Set(store.diag.conflict), spare = new Set(store.diag.redundant.flat());
  const mech = store.sys.animated;
  for (const c of store.doc.constraints) {
    if (DIMENSIONS.has(c.type)) continue;
    // A mechanism is read by its motion; only what is pointed at gets its marks.
    if (mech && !hot(c.id) && !bad.has(c.id) && !c.refs.some(hot)) continue;
    const list = spots(c, ix, view);
    if (c.type === 'symmetric' && list.length === 0) {
      const [a, b] = [ix.get(c.refs[0]), ix.get(c.refs[1])];
      if (a?.type === 'point' && b?.type === 'point') list.push(view.screen([(a.x + b.x) / 2, (a.y + b.y) / 2]));
    }
    for (const p of list) {
      const key = `${Math.round(p[0] / 6)},${Math.round(p[1] / 6)}`, k = used.get(key) ?? 0;
      used.set(key, k + 1);
      const at: V2 = [p[0] + 11 + 14 * k, p[1] + 12];
      const on = hot(c.id);
      ctx.strokeStyle = bad.has(c.id) ? INK.red : spare.has(c.id) ? INK.red : on ? INK.graphite : INK.mid;
      ctx.lineWidth = on || bad.has(c.id) ? 1.6 : 1;
      mark(ctx, c.type, at[0], at[1], on ? 12 : 9.5);
      if (bad.has(c.id)) { ctx.lineWidth = 1.3; ring(ctx, at, 11, 11); }
      out.push({ id: c.id, at });
    }
  }
  return out;
}

function vectors(ctx: CanvasRenderingContext2D, store: Store, view: View): void {
  const m = store.motion();
  let top = 0, acc = 0;
  for (const e of store.doc.entities) {
    const i = e.type === 'point' ? store.sys.varOf(e.id, 'x') : -1;
    if (i < 0) continue;
    top = Math.max(top, Math.hypot(m.v[i], m.v[i + 1]));
    acc = Math.max(acc, Math.hypot(m.a[i], m.a[i + 1]));
  }
  for (const e of store.doc.entities) {
    const i = e.type === 'point' ? store.sys.varOf(e.id, 'x') : -1;
    if (i < 0 || e.type !== 'point') continue;
    const p = view.screen([e.x, e.y]);
    const draw = (vx: number, vy: number, k: number, dash: number[]): void => {
      const d: V2 = [vx * k, -vy * k];
      if (Math.hypot(d[0], d[1]) < 5) return;
      ctx.strokeStyle = ctx.fillStyle = INK.graphite;
      ctx.lineWidth = WEIGHT.medium;
      ctx.setLineDash(dash);
      path(ctx, [p, [p[0] + d[0], p[1] + d[1]]]); ctx.stroke();
      ctx.setLineDash([]);
      const n = Math.hypot(d[0], d[1]), u: V2 = [d[0] / n, d[1] / n], q: V2 = [p[0] + d[0], p[1] + d[1]];
      path(ctx, [[q[0] - u[0] * 8 - u[1] * 3, q[1] - u[1] * 8 + u[0] * 3], q, [q[0] - u[0] * 8 + u[1] * 3, q[1] - u[1] * 8 - u[0] * 3]]); ctx.stroke();
    };
    draw(m.v[i], m.v[i + 1], 80 / (top || 1), []);
    draw(m.a[i], m.a[i + 1], 60 / (acc || 1), [2, 3]);
  }
}

function overlay(ctx: CanvasRenderingContext2D, view: View, over: Overlay): void {
  ctx.strokeStyle = INK.light;
  ctx.lineWidth = WEIGHT.fine;
  ctx.setLineDash([4, 4]);
  for (const [a, b] of over.guides) { path(ctx, [view.screen(a), view.screen(b)]); ctx.stroke(); }
  ctx.setLineDash([]);
  ctx.strokeStyle = pencil(ctx, INK.blue);
  ctx.lineWidth = WEIGHT.heavy - 0.4;
  for (const g of over.ghosts) { path(ctx, g.map((p) => view.screen(p))); ctx.stroke(); }
  if (over.stroke.length > 1) {
    ctx.strokeStyle = pencil(ctx, INK.mid);
    ctx.lineWidth = 2.4;
    path(ctx, over.stroke.map((p) => view.screen(p))); ctx.stroke();
  }
  if (over.fitBars) {
    ctx.strokeStyle = INK.graphite;
    ctx.lineWidth = 1.6;
    for (const b of over.fitBars) { path(ctx, b.map((p) => view.screen(p))); ctx.stroke(); }
  }
  if (over.fitCurve) {
    ctx.strokeStyle = INK.graphite;
    ctx.lineWidth = WEIGHT.medium;
    ctx.setLineDash([7, 3, 1.5, 3]);
    path(ctx, over.fitCurve.map((p) => view.screen(p)), true); ctx.stroke();
    ctx.setLineDash([]);
  }
  if (over.marquee) {
    const a = view.screen(over.marquee[0]), b = view.screen(over.marquee[1]);
    ctx.strokeStyle = INK.mid;
    ctx.lineWidth = WEIGHT.fine;
    ctx.setLineDash([5, 3]);
    ctx.strokeRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
    ctx.setLineDash([]);
  }
  if (over.snap) {
    const p = view.screen(over.snap.p);
    ctx.strokeStyle = INK.blue;
    ctx.lineWidth = 1.3;
    ctx.beginPath(); ctx.arc(p[0], p[1], 7, 0, 2 * Math.PI); ctx.stroke();
    lettering(ctx, 12);
    ctx.fillStyle = INK.blue;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(over.snap.kind, p[0] + 12, p[1] - 9);
  }
}
