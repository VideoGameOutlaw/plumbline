export type V2 = readonly [number, number];
export type V3 = readonly [number, number, number];

/** Line, circular arc (signed sweep), or rational Bezier piece. */
export type Seg =
  | { k: 'L'; a: V2; b: V2 }
  | { k: 'A'; c: V2; r: number; t0: number; sw: number }
  | { k: 'B'; p: readonly V3[] };

/** Closed chains: outer ones counter-clockwise, holes clockwise. */
export type Region = Seg[][];

export function at(s: Seg, u: number): V2 {
  switch (s.k) {
    case 'L': return [s.a[0] + (s.b[0] - s.a[0]) * u, s.a[1] + (s.b[1] - s.a[1]) * u];
    case 'A': { const t = s.t0 + s.sw * u; return [s.c[0] + s.r * Math.cos(t), s.c[1] + s.r * Math.sin(t)]; }
    case 'B': {
      const h = casteljau(s.p, u);
      return [h[0] / h[2], h[1] / h[2]];
    }
  }
}

function casteljau(p: readonly V3[], u: number): V3 {
  let q = p.map(([x, y, w]): V3 => [x * w, y * w, w]);
  while (q.length > 1) q = q.slice(1).map((b, i) => mix(q[i], b, u));
  return q[0];
}
function mix(a: V3, b: V3, u: number): V3 { return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u]; }

/** First derivative by the parameter. */
export function deriv(s: Seg, u: number): V2 {
  switch (s.k) {
    case 'L': return [s.b[0] - s.a[0], s.b[1] - s.a[1]];
    case 'A': { const t = s.t0 + s.sw * u; return [-s.r * s.sw * Math.sin(t), s.r * s.sw * Math.cos(t)]; }
    case 'B': {
      let q = s.p.map(([x, y, w]): V3 => [x * w, y * w, w]);
      const n = q.length - 1;
      while (q.length > 2) q = q.slice(1).map((b, i) => mix(q[i], b, u));
      const [a, b] = q, m = mix(a, b, u);
      const d: V3 = [n * (b[0] - a[0]), n * (b[1] - a[1]), n * (b[2] - a[2])];
      return [(d[0] - d[2] * m[0] / m[2]) / m[2], (d[1] - d[2] * m[1] / m[2]) / m[2]];
    }
  }
}

export function reverse(s: Seg): Seg {
  switch (s.k) {
    case 'L': return { k: 'L', a: s.b, b: s.a };
    case 'A': return { k: 'A', c: s.c, r: s.r, t0: s.t0 + s.sw, sw: -s.sw };
    case 'B': return { k: 'B', p: [...s.p].reverse() };
  }
}

/** The piece between two parameters. */
export function piece(s: Seg, u: number, v: number): Seg {
  switch (s.k) {
    case 'L': return { k: 'L', a: at(s, u), b: at(s, v) };
    case 'A': return { k: 'A', c: s.c, r: s.r, t0: s.t0 + s.sw * u, sw: s.sw * (v - u) };
    case 'B': {
      const right = splitB(s.p, u)[1];
      return { k: 'B', p: v >= 1 ? right : splitB(right, (v - u) / (1 - u))[0] };
    }
  }
}

function splitB(p: readonly V3[], u: number): [V3[], V3[]] {
  let q = p.map(([x, y, w]): V3 => [x * w, y * w, w]);
  const l: V3[] = [], r: V3[] = [];
  for (;;) {
    l.push(q[0]); r.unshift(q[q.length - 1]);
    if (q.length === 1) break;
    q = q.slice(1).map((b, i) => mix(q[i], b, u));
  }
  const out = (h: V3): V3 => [h[0] / h[2], h[1] / h[2], h[2]];
  return [l.map(out), r.map(out)];
}

/** Moves the ends of a segment exactly onto two points that are very close to them. */
export function pin(s: Seg, a: V2, b: V2): Seg {
  if (s.k === 'L') return { k: 'L', a, b };
  if (s.k === 'A') return s; // the vertices themselves carry the exact position
  const p = [...s.p];
  p[0] = [a[0], a[1], p[0][2]];
  p[p.length - 1] = [b[0], b[1], p[p.length - 1][2]];
  return { k: 'B', p };
}

export type Box = [number, number, number, number];

export function bbox(s: Seg): Box {
  const pts: V2[] = s.k === 'L' ? [s.a, s.b] : s.k === 'B' ? s.p.map((q): V2 => [q[0], q[1]]) : [at(s, 0), at(s, 1)];
  if (s.k === 'A') {
    const lo = Math.min(s.t0, s.t0 + s.sw), hi = Math.max(s.t0, s.t0 + s.sw);
    for (let q = Math.ceil(lo / (Math.PI / 2)); q * Math.PI / 2 <= hi; q++) {
      pts.push([s.c[0] + s.r * Math.cos(q * Math.PI / 2), s.c[1] + s.r * Math.sin(q * Math.PI / 2)]);
    }
  }
  let b: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of pts) b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)];
  return b;
}

export function boxOf(segs: readonly Seg[]): Box {
  let b: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const s of segs) { const q = bbox(s); b = [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[2]), Math.max(b[3], q[3])]; }
  return b;
}

/** Splits into pieces whose direction turns by less than about sixty degrees. */
export function tame(s: Seg): Seg[] {
  if (s.k === 'L') return [s];
  if (s.k === 'A') {
    const n = Math.max(1, Math.ceil(Math.abs(s.sw) / (Math.PI / 3) - 1e-9));
    return Array.from({ length: n }, (_, i) => piece(s, i / n, (i + 1) / n));
  }
  let turn = 0;
  let last: V2 | undefined;
  for (let i = 0; i + 1 < s.p.length; i++) {
    const d: V2 = [s.p[i + 1][0] - s.p[i][0], s.p[i + 1][1] - s.p[i][1]];
    if (Math.hypot(d[0], d[1]) < 1e-12) continue;
    if (last) turn += Math.abs(Math.atan2(last[0] * d[1] - last[1] * d[0], last[0] * d[0] + last[1] * d[1]));
    last = d;
  }
  const box = bbox(s);
  if (turn < 1 || Math.hypot(box[2] - box[0], box[3] - box[1]) < 1e-9) return [s];
  const [l, r] = splitB(s.p, 0.5);
  return [...tame({ k: 'B', p: l }), ...tame({ k: 'B', p: r })];
}

// Gauss-Legendre nodes and weights on [0, 1], 12 points.
const GL: V2[] = (() => {
  const n = 12, out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    let x = Math.cos(Math.PI * (i + 0.75) / (n + 0.5)), d = 0;
    for (let it = 0; it < 60; it++) {
      let p0 = 1, p1 = x;
      for (let k = 2; k <= n; k++) [p0, p1] = [p1, ((2 * k - 1) * x * p1 - (k - 1) * p0) / k];
      d = n * (x * p1 - p0) / (x * x - 1);
      const dx = p1 / d;
      x -= dx;
      if (Math.abs(dx) < 1e-16) break;
    }
    out.push([(x + 1) / 2, 1 / ((1 - x * x) * d * d)]);
  }
  return out;
})();

export function lengthOf(s: Seg): number {
  if (s.k === 'L') return Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]);
  if (s.k === 'A') return Math.abs(s.r * s.sw);
  return tame(s).reduce((sum, q) => sum + GL.reduce((t, [u, w]) => { const d = deriv(q, u); return t + w * Math.hypot(d[0], d[1]); }, 0), 0);
}

export interface Moments { area: number; cx: number; cy: number; ixx: number; iyy: number; ixy: number; perimeter: number }

/** Area, centroid and second moments about the centroid, as boundary integrals. */
export function moments(region: Region): Moments {
  let A = 0, mx = 0, my = 0, xx = 0, yy = 0, xy = 0, perimeter = 0;
  for (const loop of region) for (const whole of loop) {
    perimeter += lengthOf(whole);
    for (const s of tame(whole)) for (const [u, w] of GL) {
      const [x, y] = at(s, u), [dx, dy] = deriv(s, u);
      const c = w * (x * dy - y * dx); // twice the area of the thin triangle from the origin
      A += c / 2; mx += c * x / 3; my += c * y / 3;
      xx += c * y * y / 4; yy += c * x * x / 4; xy += c * x * y / 4;
    }
  }
  const cx = A === 0 ? 0 : mx / A, cy = A === 0 ? 0 : my / A;
  return { area: A, cx, cy, ixx: xx - A * cy * cy, iyy: yy - A * cx * cx, ixy: xy - A * cx * cy, perimeter };
}

export function areaOf(loop: readonly Seg[]): number { return moments([[...loop]]).area; }

/** Points along a segment, for drawing and hit tests; the first point is left out. */
function flatten(s: Seg, tol: number): V2[] {
  if (s.k === 'L') return [s.b];
  const n = s.k === 'A'
    ? Math.max(2, Math.ceil(Math.abs(s.sw) / (2 * Math.acos(Math.max(0.5, 1 - tol / Math.max(s.r, tol))))))
    : 24;
  return Array.from({ length: n }, (_, i) => at(s, (i + 1) / n));
}

export function outline(loop: readonly Seg[], tol: number): V2[] {
  if (loop.length === 0) return [];
  return [at(loop[0], 0), ...loop.flatMap((s) => flatten(s, tol))];
}

/** Nearest parameter on a segment. */
export function nearest(s: Seg, p: V2): { u: number; d: number } {
  let u = 0;
  if (s.k === 'L') {
    const dx = s.b[0] - s.a[0], dy = s.b[1] - s.a[1], n = dx * dx + dy * dy;
    u = n === 0 ? 0 : Math.min(1, Math.max(0, ((p[0] - s.a[0]) * dx + (p[1] - s.a[1]) * dy) / n));
  } else if (s.k === 'A') {
    const t = Math.atan2(p[1] - s.c[1], p[0] - s.c[0]);
    const full = 2 * Math.PI, sign = Math.sign(s.sw) || 1;
    let d = ((t - s.t0) * sign) % full;
    if (d < 0) d += full;
    const span = Math.abs(s.sw);
    u = d <= span ? d / span : d - span < full - d ? 1 : 0;
  } else {
    let best = Infinity;
    for (let i = 0; i <= 32; i++) {
      const q = at(s, i / 32), e = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2;
      if (e < best) { best = e; u = i / 32; }
    }
    for (let it = 0; it < 30; it++) {
      const q = at(s, u), d = deriv(s, u);
      const n = d[0] * d[0] + d[1] * d[1];
      if (n === 0) break;
      const step = ((p[0] - q[0]) * d[0] + (p[1] - q[1]) * d[1]) / n;
      const v = Math.min(1, Math.max(0, u + step));
      if (Math.abs(v - u) < 1e-15) break;
      u = v;
    }
  }
  const q = at(s, u);
  return { u, d: Math.hypot(q[0] - p[0], q[1] - p[1]) };
}
