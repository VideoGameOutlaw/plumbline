import { intersect } from './intersect.ts';
import { orient2d } from './predicates.ts';
import { areaOf, at, bbox, boxOf, deriv, nearest, outline, piece, pin, reverse, tame, type Region, type Seg, type V2 } from './seg.ts';

interface Edge { seg: Seg; v0: number; v1: number; /** signed multiplicity per operand */ w: [number, number] }
interface Arrangement { verts: V2[]; edges: Edge[]; size: number }

/** Splits all curves at their mutual intersections and merges pieces that coincide. */
function arrange(input: readonly { seg: Seg; tag: 0 | 1 }[]): Arrangement {
  const parts: { seg: Seg; tag: 0 | 1; box: ReturnType<typeof bbox>; cuts: number[] }[] = [];
  for (const i of input) for (const seg of tame(i.seg)) parts.push({ seg, tag: i.tag, box: bbox(seg), cuts: [0, 1] });
  const all = boxOf(parts.map((p) => p.seg));
  const size = Math.max(1e-9, Math.hypot(all[2] - all[0], all[3] - all[1]));
  const tol = size * 1e-8;
  for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) {
    const a = parts[i], b = parts[j];
    if (a.box[0] > b.box[2] + tol || b.box[0] > a.box[2] + tol || a.box[1] > b.box[3] + tol || b.box[1] > a.box[3] + tol) continue;
    for (const [u, v] of intersect(a.seg, b.seg, tol)) { a.cuts.push(u); b.cuts.push(v); }
  }
  const verts: V2[] = [];
  const grid = new Map<string, number[]>();
  const cell = tol * 4;
  const vertex = (p: V2): number => {
    const gx = Math.floor(p[0] / cell), gy = Math.floor(p[1] / cell);
    for (let x = gx - 1; x <= gx + 1; x++) for (let y = gy - 1; y <= gy + 1; y++) {
      for (const k of grid.get(`${x},${y}`) ?? []) if (Math.hypot(verts[k][0] - p[0], verts[k][1] - p[1]) <= cell * 0.9) return k;
    }
    verts.push(p);
    const key = `${gx},${gy}`, list = grid.get(key);
    if (list) list.push(verts.length - 1); else grid.set(key, [verts.length - 1]);
    return verts.length - 1;
  };
  const edges: Edge[] = [];
  const byEnds = new Map<string, Edge[]>();
  for (const p of parts) {
    const cuts = [...new Set(p.cuts)].sort((a, b) => a - b);
    let u0 = cuts[0], v0 = vertex(at(p.seg, u0));
    for (let i = 1; i < cuts.length; i++) {
      const v1 = vertex(at(p.seg, cuts[i]));
      if (v1 === v0) {
        // A sliver between two cuts of the same vertex; a whole tiny loop would be shorter than the tolerance.
        const m = at(p.seg, (u0 + cuts[i]) / 2);
        if (Math.hypot(m[0] - verts[v0][0], m[1] - verts[v0][1]) <= cell) continue;
      }
      const seg = pin(piece(p.seg, u0, cuts[i]), verts[v0], verts[v1]);
      const key = v0 < v1 ? `${v0},${v1}` : `${v1},${v0}`;
      const twins = byEnds.get(key) ?? [];
      const m = at(seg, 0.5);
      const twin = twins.find((e) => nearest(e.seg, m).d < cell * 8);
      if (twin) twin.w[p.tag] += twin.v0 === v0 ? 1 : -1;
      else {
        const e: Edge = { seg, v0, v1, w: p.tag === 0 ? [1, 0] : [0, 1] };
        edges.push(e);
        twins.push(e);
        byEnds.set(key, twins);
      }
      u0 = cuts[i]; v0 = v1;
    }
  }
  return { verts, edges, size };
}

/** Roots in (0,1) of the polynomial with Bernstein coefficients c. */
function bernsteinRoots(c: number[], u0: number, u1: number, depth: number, out: number[]): void {
  let changes = 0;
  for (let i = 1; i < c.length; i++) if (c[i - 1] < 0 !== c[i] < 0) changes++;
  if (changes === 0) return;
  if (depth === 0) { out.push((u0 + u1) / 2); return; }
  if (changes === 1 && depth < 44) { // one simple root: bisect on the end signs
    const evalAt = (u: number): number => { let q = c; while (q.length > 1) q = q.slice(1).map((b, i) => q[i] + (b - q[i]) * u); return q[0]; };
    let lo = 0, hi = 1;
    const neg = c[0] < 0;
    for (let i = 0; i < 48; i++) { const m = (lo + hi) / 2; if (evalAt(m) < 0 === neg) lo = m; else hi = m; }
    out.push(u0 + (u1 - u0) * lo);
    return;
  }
  const l: number[] = [], r: number[] = [];
  let q = c;
  for (;;) {
    l.push(q[0]); r.unshift(q[q.length - 1]);
    if (q.length === 1) break;
    q = q.slice(1).map((b, i) => (q[i] + b) / 2);
  }
  const m = (u0 + u1) / 2;
  bernsteinRoots(l, u0, m, depth - 1, out);
  bernsteinRoots(r, m, u1, depth - 1, out);
}

/** Signed crossings of the ray from o along d with an edge: +1 when the edge passes from right to left of the ray. */
function crossings(e: Edge, verts: readonly V2[], o: V2, d: V2): number {
  const side = (p: V2): number => d[0] * (p[1] - o[1]) - d[1] * (p[0] - o[0]);
  const ahead = (p: V2): boolean => d[0] * (p[0] - o[0]) + d[1] * (p[1] - o[1]) > 0;
  const s = e.seg;
  if (s.k === 'L') {
    const a = verts[e.v0], b = verts[e.v1];
    const fa = side(a), fb = side(b);
    if (fa < 0 === fb < 0) return 0;
    // Where the edge meets the ray's line: ahead exactly when o is on the proper side of the edge.
    const turn = orient2d(a[0], a[1], b[0], b[1], o[0], o[1]);
    const up = fb > fa;
    return up ? (turn > 0 ? 1 : 0) : (turn < 0 ? -1 : 0);
  }
  let roots: number[] = [];
  if (s.k === 'A') {
    // side(c) + r (d x n(t)) = 0
    const k = side(s.c) / Math.hypot(d[0], d[1]) / s.r;
    if (Math.abs(k) >= 1) return 0;
    const base = Math.atan2(d[1], d[0]), h = Math.asin(-k);
    for (const t of [base + h, base + Math.PI - h]) {
      let u = (t - s.t0) * Math.sign(s.sw) % (2 * Math.PI);
      if (u < 0) u += 2 * Math.PI;
      if (u < Math.abs(s.sw)) roots.push(u / Math.abs(s.sw));
    }
  } else {
    roots = [];
    bernsteinRoots(s.p.map((p) => p[2] * side([p[0], p[1]])), 0, 1, 50, roots);
  }
  let n = 0;
  for (const u of roots) {
    if (!ahead(at(s, u))) continue;
    const v = deriv(s, u);
    n += d[0] * v[1] - d[1] * v[0] > 0 ? 1 : -1;
  }
  return n;
}

/** Winding numbers of both operands just left of an edge. */
function windingLeft(arr: Arrangement, e: Edge): [number, number] {
  const o = at(e.seg, 0.5), t = deriv(e.seg, 0.5);
  const base = Math.atan2(t[0], -t[1]); // direction of the left normal
  let dir: V2 = [Math.cos(base), Math.sin(base)];
  let best = -1;
  for (const tilt of [0, 0.137, -0.211, 0.317, -0.093, 0.251, -0.389, 0.041]) {
    const d: V2 = [Math.cos(base + tilt), Math.sin(base + tilt)];
    let clear = Infinity;
    for (const v of arr.verts) clear = Math.min(clear, Math.abs(d[0] * (v[1] - o[1]) - d[1] * (v[0] - o[0])));
    if (clear > best) { best = clear; dir = d; }
    if (clear > arr.size * 1e-4) break;
  }
  const w: [number, number] = [0, 0];
  for (const f of arr.edges) {
    if (f === e) continue;
    const c = crossings(f, arr.verts, o, dir);
    if (c !== 0) { w[0] += c * f.w[0]; w[1] += c * f.w[1]; }
  }
  return w;
}

/** Directed edges bounding the set where `inside` holds, joined into loops with the inside on the left. */
function extract(arr: Arrangement, inside: (a: number, b: number) => boolean): Region {
  const kept: { seg: Seg; v0: number; v1: number; used: boolean }[] = [];
  for (const e of arr.edges) {
    const l = windingLeft(arr, e);
    const left = inside(l[0], l[1]), right = inside(l[0] - e.w[0], l[1] - e.w[1]);
    if (left === right) continue;
    kept.push(left ? { seg: e.seg, v0: e.v0, v1: e.v1, used: false } : { seg: reverse(e.seg), v0: e.v1, v1: e.v0, used: false });
  }
  const from = new Map<number, typeof kept>();
  for (const k of kept) { const l = from.get(k.v0); if (l) l.push(k); else from.set(k.v0, [k]); }
  const loops: Region = [];
  for (const start of kept) {
    if (start.used) continue;
    const loop: Seg[] = [];
    let cur = start;
    for (;;) {
      cur.used = true;
      loop.push(cur.seg);
      const out = (from.get(cur.v1) ?? []).filter((k) => !k.used);
      if (cur.v1 === start.v0 || out.length === 0) break;
      cur = out.length === 1 ? out[0] : leftmost(cur.seg, out);
    }
    if (Math.abs(areaOf(loop)) > arr.size * arr.size * 1e-13) loops.push(loop);
  }
  return loops;
}

function leftmost<T extends { seg: Seg }>(incoming: Seg, out: T[]): T {
  const back = at(incoming, 0.98), v = at(incoming, 1);
  const a = Math.atan2(back[1] - v[1], back[0] - v[0]);
  let best = out[0], top = Infinity;
  for (const k of out) {
    const p = at(k.seg, 0.02);
    // first outgoing edge met turning clockwise from where we came: hugs the inside on the left
    let g = (a - Math.atan2(p[1] - v[1], p[0] - v[0])) % (2 * Math.PI);
    if (g <= 0) g += 2 * Math.PI;
    if (g < top) { top = g; best = k; }
  }
  return best;
}

export type BoolOp = 'union' | 'intersect' | 'subtract' | 'xor';

export function boolean(a: Region, b: Region, op: BoolOp): Region {
  const input = [
    ...a.flat().map((seg) => ({ seg, tag: 0 as const })),
    ...b.flat().map((seg) => ({ seg, tag: 1 as const })),
  ];
  if (input.length === 0) return [];
  return extract(arrange(input), (x, y) => {
    const p = x > 0, q = y > 0;
    return op === 'union' ? p || q : op === 'intersect' ? p && q : op === 'subtract' ? p && !q : p !== q;
  });
}

/** Region of positive winding of arbitrary closed chains. */
export function positive(loops: Region): Region {
  const input = loops.flat().map((seg) => ({ seg, tag: 0 as const }));
  return input.length === 0 ? [] : extract(arrange(input), (x) => x > 0);
}

/** Bounded faces of a set of curves, each with the holes cut by what lies inside it. */
export function faces(segs: readonly Seg[]): Region[] {
  if (segs.length === 0) return [];
  const arr = arrange(segs.map((seg) => ({ seg, tag: 0 as const })));
  let edges = arr.edges;
  for (;;) { // peel dangling edges
    const deg = new Int32Array(arr.verts.length);
    for (const e of edges) { deg[e.v0]++; deg[e.v1]++; }
    const keep = edges.filter((e) => deg[e.v0] > 1 && deg[e.v1] > 1);
    if (keep.length === edges.length) break;
    edges = keep;
  }
  interface Half { seg: Seg; v0: number; v1: number; used: boolean; twin: number }
  const half: Half[] = [];
  for (const e of edges) {
    half.push({ seg: e.seg, v0: e.v0, v1: e.v1, used: false, twin: half.length + 1 });
    half.push({ seg: reverse(e.seg), v0: e.v1, v1: e.v0, used: false, twin: half.length - 1 });
  }
  const from = new Map<number, Half[]>();
  for (const h of half) { const l = from.get(h.v0); if (l) l.push(h); else from.set(h.v0, [h]); }
  const outer: Seg[][] = [], inner: Seg[][] = [];
  for (const start of half) {
    if (start.used) continue;
    const loop: Seg[] = [];
    let cur = start;
    while (!cur.used) {
      cur.used = true;
      loop.push(cur.seg);
      const back = half[cur.twin];
      const out = (from.get(cur.v1) ?? []).filter((k) => k !== back);
      cur = out.length === 0 ? back : leftmost(cur.seg, out);
    }
    const a = areaOf(loop);
    if (a > arr.size * arr.size * 1e-12) outer.push(loop); else if (a < 0) inner.push(loop);
  }
  const out = outer.map((l): Region => [l]);
  // Every negative loop is the outside of a connected piece; it is a hole of the smallest face around it.
  for (const hole of inner) {
    const p = at(hole[0], 0.5);
    const mine = -areaOf(hole);
    let best = -1, ba = Infinity;
    outer.forEach((l, i) => {
      const a = areaOf(l);
      if (a > mine * (1 + 1e-9) && a < ba && contains([l], p)) { ba = a; best = i; }
    });
    if (best >= 0) out[best].push(hole);
  }
  return out;
}

/** Nonzero winding test for a point. */
export function contains(region: Region, p: V2): boolean {
  let n = 0;
  for (const loop of region) {
    const pts = outline(loop, 1e-3);
    for (let i = 0; i + 1 < pts.length; i++) {
      const [a, b] = [pts[i], pts[i + 1]];
      if (a[1] <= p[1] !== b[1] <= p[1]) {
        const t = orient2d(a[0], a[1], b[0], b[1], p[0], p[1]);
        if (b[1] > a[1]) { if (t > 0) n++; } else if (t < 0) n--;
      }
    }
  }
  return n !== 0;
}
