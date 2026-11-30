import type { V2 } from '../geom/seg.ts';
import { indexOf, pos, type Index } from '../model/geometry.ts';
import { DIMENSIONS, type Constraint, type Id } from '../model/types.ts';
import { arrow, INK, lettering, path, pencil, ring, WEIGHT } from './ink.ts';
import type { Store } from './store.ts';
import type { View } from './view.ts';

export interface Label { id: Id; box: [number, number, number, number]; at: V2 }

const fmt = (v: number): string => { const s = (Math.abs(v) < 5e-4 ? 0 : v).toFixed(v !== 0 && Math.abs(v) < 1 ? 3 : 2).replace(/\.?0+$/, ''); return s.replace('-', '−'); };

/** Text of a dimension: its number, with the parameter that drives it when it is a plain name. */
export function dimText(store: Store, c: Constraint, value: number): string {
  const unit = c.type === 'angle' || c.type === 'motor' ? '°' : '';
  const pre = c.type === 'radius' ? 'R' : c.type === 'diameter' ? '⌀' : '';
  const bare = `${c.type === 'motor' ? String(Math.round(((value % 360) + 360) % 360) % 360) : fmt(value)}${unit}`;
  const num = `${pre}${bare}`;
  if (c.driven) return `(${num})`;
  const e = (c.value ?? '').trim();
  if (store.doc.params.some((p) => p.name === e)) return `${e} = ${pre === 'R' ? bare : num}`;
  return num;
}

/** Draws every dimension and returns where its label is. */
export function drawDims(ctx: CanvasRenderingContext2D, store: Store, view: View): Label[] {
  const ix = indexOf(store.doc), out: Label[] = [];
  const values = store.sys.measure(store.x), wanted = store.sys.wanted(store.x);
  const conflict = new Set(store.diag.conflict);
  const mech = store.sys.animated;
  let gx = 0, gy = 0, n = 0;
  for (const e of store.doc.entities) if (e.type === 'point') { gx += e.x; gy += e.y; n++; }
  const middle = view.screen([gx / Math.max(1, n), gy / Math.max(1, n)]);
  const S = (id: Id): V2 => view.screen(pos(ix, id));
  const slots = new Map<string, number>();

  for (const c of store.doc.constraints) {
    if (!DIMENSIONS.has(c.type)) continue;
    const bad = conflict.has(c.id);
    const v = bad && wanted.has(c.id) ? wanted.get(c.id) as number : values.get(c.id) ?? 0;
    const color = c.driven ? INK.mid : INK.red;
    const on = store.sel.has(c.id) || store.hover === c.id || store.lit.has(c.id);
    const base = ix.get(c.refs[0]);
    // Helper lines of a mechanism keep their sizes to themselves until asked.
    if (mech && !on && !bad && c.type === 'distance' && c.refs.length === 1 && base?.type === 'line' && base.construction) continue;
    const text = store.sys.errors.has(c.id) ? '?' : dimText(store, c, v);
    ctx.save();
    ctx.strokeStyle = pencil(ctx, color, 0.3);
    ctx.fillStyle = color;
    ctx.lineWidth = on || bad ? WEIGHT.medium : WEIGHT.fine;
    const label = draw(ctx, c, text, ix, view, S, middle, mech, slots);
    if (label) {
      out.push({ id: c.id, box: label.box, at: label.at });
      if (on) { ctx.lineWidth = WEIGHT.medium; path(ctx, [[label.box[0], label.box[3]], [label.box[2], label.box[3]]]); ctx.stroke(); }
      if (bad) {
        ctx.lineWidth = 1.5;
        ring(ctx, label.at, (label.box[2] - label.box[0]) / 2 + 9, 15);
      }
    }
    ctx.restore();
  }
  return out;
}

function put(ctx: CanvasRenderingContext2D, text: string, at: V2, angle: number, size: number): Label['box'] {
  lettering(ctx, size);
  const w = ctx.measureText(text).width, h = size;
  let a = angle;
  // Upright sheets are read from below and from the right.
  if (a > Math.PI / 2 - 0.01) a -= Math.PI;
  if (a < -Math.PI / 2 - 0.01) a += Math.PI;
  ctx.save();
  ctx.translate(at[0], at[1]);
  ctx.rotate(a);
  ctx.save();
  ctx.fillStyle = INK.film;
  ctx.globalAlpha = 0.82;
  ctx.fillRect(-w / 2 - 3, -h * 0.62, w + 6, h * 1.2);
  ctx.restore();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, 0, h * 0.36);
  ctx.restore();
  const k = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  const bw = (w * k + h * s) / 2 + 3, bh = (w * s + h * k) / 2 + 2;
  return [at[0] - bw, at[1] - bh, at[0] + bw, at[1] + bh];
}

function draw(
  ctx: CanvasRenderingContext2D, c: Constraint, text: string, ix: Index, view: View,
  S: (id: Id) => V2, middle: V2, mech: boolean, slots: Map<string, number>,
): { box: Label['box']; at: V2 } | undefined {
  const size = 13.5;
  const off: V2 | undefined = c.off ? [c.off[0] * view.scale, -c.off[1] * view.scale] : undefined;
  const first = ix.get(c.refs[0]);
  if (!first) return undefined;

  if (c.type === 'motor') {
    const o = first.type === 'line' ? S(first.p1) : first.type === 'body' ? S(first.c) : undefined;
    if (!o) return undefined;
    const r = 17;
    ctx.lineWidth = WEIGHT.medium;
    ctx.beginPath(); ctx.arc(o[0], o[1], r, -2.4, 1.9); ctx.stroke();
    arrow(ctx, [o[0] + r * Math.cos(1.95), o[1] + r * Math.sin(1.95)], [-Math.sin(1.9), Math.cos(1.9)], 8);
    const key = `m${Math.round(o[0])},${Math.round(o[1])}`, k = slots.get(key) ?? 0;
    slots.set(key, k + 1);
    if (k > 0) return undefined;
    const at: V2 = [o[0] - 4, o[1] + r + 15];
    return { box: put(ctx, text, at, 0, size - 2), at };
  }

  if (c.type === 'radius' || c.type === 'diameter') {
    if (first.type !== 'circle' && first.type !== 'arc') return undefined;
    const o = S(first.c);
    let r: number, t = -0.8;
    if (first.type === 'circle') r = first.r * view.scale;
    else {
      const a = S(first.p1), b = S(first.p2);
      r = Math.hypot(a[0] - o[0], a[1] - o[1]);
      const t0 = Math.atan2(a[1] - o[1], a[0] - o[0]);
      let sw = t0 - Math.atan2(b[1] - o[1], b[0] - o[0]);
      while (sw <= 0) sw += 2 * Math.PI;
      t = t0 - sw * (Math.abs(Math.sin(t0 - sw / 2)) > 0.97 ? 0.36 : 0.5);
    }
    if (off && (off[0] !== 0 || off[1] !== 0)) t = Math.atan2(off[1], off[0]);
    const d: V2 = [Math.cos(t), Math.sin(t)], tip: V2 = [o[0] + r * d[0], o[1] + r * d[1]];
    const far = c.type === 'radius' && r > 58 ? r * 0.55 : r + 20 + size * 1.2;
    const key = `r${Math.round(o[0])},${Math.round(o[1])}`, k = slots.get(key) ?? 0;
    slots.set(key, k + 1);
    const at: V2 = [o[0] + far * d[0] + (far > r ? Math.sign(d[0]) * ctx.measureText(text).width * 0.4 : 0), o[1] + far * d[1]];
    if (far > r) { path(ctx, [tip, [o[0] + (far - 4) * d[0], o[1] + (far - 4) * d[1]]]); ctx.stroke(); arrow(ctx, tip, [-d[0], -d[1]]); }
    else { path(ctx, [o, tip]); ctx.stroke(); arrow(ctx, tip, d); }
    return { box: put(ctx, text, at, 0, size), at };
  }

  if (c.type === 'angle') {
    const l = ix.get(c.refs[1]);
    if (first.type !== 'line' || l?.type !== 'line') return undefined;
    const a0 = S(first.p1), a1 = S(first.p2), b0 = S(l.p1), b1 = S(l.p2);
    const u: V2 = [a1[0] - a0[0], a1[1] - a0[1]], w: V2 = [b1[0] - b0[0], b1[1] - b0[1]];
    const det = u[0] * w[1] - u[1] * w[0];
    const k = det === 0 ? 0 : ((b0[0] - a0[0]) * w[1] - (b0[1] - a0[1]) * w[0]) / det;
    const o: V2 = det === 0 ? a0 : [a0[0] + k * u[0], a0[1] + k * u[1]];
    const t0 = Math.atan2(u[1], u[0]);
    let sw = Math.atan2(w[1], w[0]) - t0;
    while (sw > Math.PI) sw -= 2 * Math.PI;
    while (sw < -Math.PI) sw += 2 * Math.PI;
    const r = off ? Math.hypot(off[0], off[1]) : 38;
    ctx.beginPath(); ctx.arc(o[0], o[1], r, t0, t0 + sw, sw < 0); ctx.stroke();
    const m = t0 + sw / 2, at: V2 = [o[0] + (r + 13) * Math.cos(m), o[1] + (r + 13) * Math.sin(m)];
    return { box: put(ctx, text, at, 0, size), at };
  }

  // linear dimensions
  let a: V2, b: V2;
  if (c.refs.length === 1) {
    if (first.type !== 'line') return undefined;
    a = S(first.p1); b = S(first.p2);
  } else {
    a = S(c.refs[0]);
    const l = ix.get(c.refs[1]);
    if (l?.type === 'line') {
      const p = S(l.p1), q = S(l.p2), dx = q[0] - p[0], dy = q[1] - p[1], k = ((a[0] - p[0]) * dx + (a[1] - p[1]) * dy) / (dx * dx + dy * dy || 1);
      b = [p[0] + k * dx, p[1] + k * dy];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      path(ctx, [a, b]); ctx.stroke();
      if (len > 24) { arrow(ctx, b, [b[0] - a[0], b[1] - a[1]]); arrow(ctx, a, [a[0] - b[0], a[1] - b[1]]); }
      const at: V2 = [(a[0] + b[0]) / 2 + (off ? off[0] : len < 34 ? 18 : 0), (a[1] + b[1]) / 2 + (off ? off[1] : 0)];
      return { box: put(ctx, text, at, len < 34 ? 0 : Math.atan2(b[1] - a[1], b[0] - a[0]), size), at };
    }
    b = S(c.refs[1]);
  }
  const inline = (off && off[0] === 0 && off[1] === 0) || (!off && mech);
  const dir: V2 = c.type === 'distanceX' ? [1, 0] : c.type === 'distanceY' ? [0, 1] : [b[0] - a[0], b[1] - a[1]];
  const L = Math.hypot(dir[0], dir[1]) || 1, u: V2 = [dir[0] / L, dir[1] / L];
  let nx = -u[1], ny = u[0];
  const mid: V2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  if ((mid[0] - middle[0]) * nx + (mid[1] - middle[1]) * ny < 0) { nx = -nx; ny = -ny; }
  const span = Math.abs((b[0] - a[0]) * u[0] + (b[1] - a[1]) * u[1]);
  if (inline) {
    if (span < 26) return undefined;
    const at: V2 = [mid[0] + nx * 11, mid[1] + ny * 11];
    return { box: put(ctx, text, at, Math.atan2(u[1], u[0]), size - 2), at };
  }
  let d = 30, slide = 0;
  if (off) {
    d = off[0] * nx + off[1] * ny;
    slide = off[0] * u[0] + off[1] * u[1];
  }
  // For axis dimensions the line clears both ends.
  const ha = a[0] * nx + a[1] * ny, hb = b[0] * nx + b[1] * ny;
  const h = d >= 0 ? Math.max(ha, hb) + d : Math.min(ha, hb) + d;
  const p: V2 = [a[0] + nx * (h - ha), a[1] + ny * (h - ha)], q: V2 = [b[0] + nx * (h - hb), b[1] + ny * (h - hb)];
  const sgn = d >= 0 ? 1 : -1;
  ctx.save();
  ctx.lineWidth = WEIGHT.fine;
  path(ctx, [[a[0] + nx * 5 * sgn, a[1] + ny * 5 * sgn], [p[0] + nx * 5 * sgn, p[1] + ny * 5 * sgn]]); ctx.stroke();
  path(ctx, [[b[0] + nx * 5 * sgn, b[1] + ny * 5 * sgn], [q[0] + nx * 5 * sgn, q[1] + ny * 5 * sgn]]); ctx.stroke();
  ctx.restore();
  const w: V2 = [q[0] - p[0], q[1] - p[1]];
  lettering(ctx, size);
  const tight = span < ctx.measureText(text).width + 26;
  if (tight) {
    const e: V2 = [w[0] / (span || 1), w[1] / (span || 1)];
    path(ctx, [[p[0] - e[0] * 18, p[1] - e[1] * 18], p]); ctx.stroke();
    path(ctx, [[q[0] + e[0] * 18, q[1] + e[1] * 18], q]); ctx.stroke();
    path(ctx, [p, q]); ctx.stroke();
    arrow(ctx, p, w); arrow(ctx, q, [-w[0], -w[1]]);
  } else {
    path(ctx, [p, q]); ctx.stroke();
    arrow(ctx, q, w); arrow(ctx, p, [-w[0], -w[1]]);
  }
  const lift = tight ? 12 * sgn : 0;
  const at: V2 = [(p[0] + q[0]) / 2 + u[0] * slide + nx * lift, (p[1] + q[1]) / 2 + u[1] * slide + ny * lift];
  return { box: put(ctx, text, at, Math.atan2(u[1], u[0]), size), at };
}
