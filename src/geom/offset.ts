import { positive } from './arrange.ts';
import { at, deriv, tame, type Region, type Seg, type V2, type V3 } from './seg.ts';

const normal = (d: V2): V2 => { const n = Math.hypot(d[0], d[1]) || 1; return [d[1] / n, -d[0] / n]; };

/** A segment moved by d to its right (outside of a counter-clockwise loop). */
function shifted(s: Seg, d: number): Seg[] {
  if (s.k === 'L') {
    const n = normal(deriv(s, 0));
    return [{ k: 'L', a: [s.a[0] + d * n[0], s.a[1] + d * n[1]], b: [s.b[0] + d * n[0], s.b[1] + d * n[1]] }];
  }
  if (s.k === 'A') {
    const r = s.r + (s.sw > 0 ? d : -d);
    // Past the centre the arc continues on the other side, turning the opposite way round the loop.
    return Math.abs(r) < 1e-12 ? [] : [{ k: 'A', c: s.c, r: Math.abs(r), t0: r < 0 ? s.t0 + Math.PI : s.t0, sw: s.sw }];
  }
  // Splines: cubic Hermite pieces through exact offset points with exact offset derivatives.
  const out: Seg[] = [];
  for (const q of tame(s)) {
    const N = 6, h = 1e-5;
    const pos = (u: number): V2 => { const p = at(q, u), n = normal(deriv(q, u)); return [p[0] + d * n[0], p[1] + d * n[1]]; };
    const vel = (u: number): V2 => {
      const a = Math.max(0, u - h), b = Math.min(1, u + h);
      const na = normal(deriv(q, a)), nb = normal(deriv(q, b)), v = deriv(q, u);
      return [v[0] + d * (nb[0] - na[0]) / (b - a), v[1] + d * (nb[1] - na[1]) / (b - a)];
    };
    for (let i = 0; i < N; i++) {
      const u0 = i / N, u1 = (i + 1) / N, p0 = pos(u0), p1 = pos(u1), v0 = vel(u0), v1 = vel(u1), k = 1 / (3 * N);
      const p: V3[] = [[p0[0], p0[1], 1], [p0[0] + k * v0[0], p0[1] + k * v0[1], 1], [p1[0] - k * v1[0], p1[1] - k * v1[1], 1], [p1[0], p1[1], 1]];
      out.push({ k: 'B', p });
    }
  }
  return out;
}

/** Grows a region by d (shrinks it when d is negative), rounding convex corners. */
export function offset(region: Region, d: number): Region {
  if (d === 0 || region.length === 0) return region;
  const raw: Region = [];
  for (const loop of region) {
    const chain: Seg[] = [];
    const n = loop.length;
    for (let i = 0; i < n; i++) {
      const s = loop[i], t = loop[(i + 1) % n];
      const cur = shifted(s, d);
      const v = at(s, 1), a = normal(deriv(s, 1)), b = normal(deriv(t, 0));
      if (cur.length > 0) chain.push(...cur);
      const turn = Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]);
      const p: V2 = [v[0] + d * a[0], v[1] + d * a[1]], q: V2 = [v[0] + d * b[0], v[1] + d * b[1]];
      if (Math.abs(turn) < 1e-7) continue;
      if (turn > 0 === d > 0) {
        chain.push({ k: 'A', c: v, r: Math.abs(d), t0: Math.atan2(d * a[1], d * a[0]), sw: turn });
      } else {
        // Through the corner itself, so that the surplus winds negatively and drops out.
        chain.push({ k: 'L', a: p, b: v }, { k: 'L', a: v, b: q });
      }
    }
    if (chain.length > 0) raw.push(chain);
  }
  return positive(raw);
}

/** Rounds convex corners, then concave ones, to radius r. */
export function roundCorners(region: Region, r: number): Region {
  const opened = offset(offset(region, -r), r);
  return offset(offset(opened, r), -r);
}
