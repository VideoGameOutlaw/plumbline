import { addCircle, addLine, addPoint } from '../model/edit.ts';
import { indexOf, pos, segsOf } from '../model/geometry.ts';
import { at, boxOf, outline, tame, type Region, type Seg, type V2 } from '../geom/seg.ts';
import { placed } from '../mech/outlines.ts';
import { emptyDoc, type Doc } from '../model/types.ts';

const f = (v: number): string => { const s = v.toFixed(6).replace(/\.?0+$/, ''); return s === '-0' ? '0' : s; };

/** Path commands of a chain; y points up in the model and down in SVG. */
function pathOf(segs: readonly Seg[], closed: boolean): string {
  let d = '', last: V2 | undefined;
  const put = (p: V2): string => `${f(p[0])} ${f(-p[1])}`;
  for (const s of segs) {
    const a = at(s, 0);
    if (!last || Math.hypot(last[0] - a[0], last[1] - a[1]) > 1e-6) d += `M${put(a)}`;
    if (s.k === 'L') d += `L${put(s.b)}`;
    else if (s.k === 'A') {
      const n = Math.abs(s.sw) > 6.2 ? 2 : 1;
      for (let i = 1; i <= n; i++) d += `A${f(s.r)} ${f(s.r)} 0 ${Math.abs(s.sw) / n > Math.PI ? 1 : 0} ${s.sw > 0 ? 0 : 1} ${put(at(s, i / n))}`;
    } else if (s.p.length === 4 && s.p.every((p) => Math.abs(p[2] - s.p[0][2]) < 1e-12)) {
      d += `C${s.p.slice(1).map((p) => put([p[0], p[1]])).join(' ')}`;
    } else {
      // Rational pieces have no SVG equivalent, so they go out as fine polylines.
      for (const t of tame(s)) for (const p of outline([t], 0.01).slice(1)) d += `L${put(p)}`;
    }
    last = at(s, 1);
  }
  return closed ? `${d}Z` : d;
}

export function writeSvg(doc: Doc, regions: readonly Region[] = []): string {
  const ix = indexOf(doc), body: string[] = [], all: Seg[] = [];
  for (const r of regions) {
    all.push(...r.flat());
    body.push(`<path d="${r.map((l) => pathOf(l, true)).join('')}" fill="#dfe6ea" fill-rule="evenodd" stroke="none"/>`);
  }
  for (const e of doc.entities) {
    if (e.type === 'point') continue;
    const dash = e.construction ? ' stroke-dasharray="4 1.5 0.8 1.5" stroke-width="0.25"' : '';
    if (e.type === 'body') {
      for (const l of placed(e, pos(ix, e.c))) {
        const segs = l.map((a, i): Seg => ({ k: 'L', a, b: l[(i + 1) % l.length] }));
        all.push(...segs);
        body.push(`<path d="${pathOf(segs, true)}"${dash}/>`);
      }
      continue;
    }
    const segs = segsOf(ix, e);
    all.push(...segs);
    body.push(`<path d="${pathOf(segs, e.type === 'circle' || e.type === 'ellipse')}"${dash}/>`);
  }
  const b = all.length > 0 ? boxOf(all) : [0, 0, 100, 100], m = 6;
  const w = b[2] - b[0] + 2 * m, h = b[3] - b[1] + 2 * m;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${f(w)}mm" height="${f(h)}mm" viewBox="${f(b[0] - m)} ${f(-b[3] - m)} ${f(w)} ${f(h)}">`
    + `<g fill="none" stroke="#30363b" stroke-width="0.5" stroke-linecap="round" stroke-linejoin="round">${body.join('')}</g></svg>`;
}

/** Reads line, polyline, polygon, rect, circle and path elements (no transforms, no styles). */
export function readSvg(text: string): Doc {
  const doc = emptyDoc('Imported SVG');
  const known = new Map<string, string>();
  const P = (x: number, y: number): string => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('bad coordinate');
    const key = `${x.toFixed(5)},${y.toFixed(5)}`, hit = known.get(key);
    if (hit) return hit;
    const id = addPoint(doc, x, -y);
    known.set(key, id);
    return id;
  };
  const L = (a: V2, b: V2): void => { if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 1e-6) addLine(doc, P(a[0], a[1]), P(b[0], b[1])); };
  const spline = (p: V2[]): void => {
    const pts = p.map((q, i) => (i === 0 || i === p.length - 1 ? P(q[0], q[1]) : addPoint(doc, q[0], -q[1])));
    doc.entities.push({ id: `s${doc.entities.length}`, type: 'spline', pts, degree: p.length - 1 });
  };
  const arc = (a: V2, r: number, large: boolean, sweep: boolean, b: V2): void => {
    const dx = b[0] - a[0], dy = b[1] - a[1], n = Math.hypot(dx, dy);
    if (n < 1e-9) return;
    const rr = Math.max(r, n / 2), h = Math.sqrt(Math.max(0, rr * rr - n * n / 4)) * (large === sweep ? -1 : 1);
    const c = addPoint(doc, (a[0] + b[0]) / 2 - dy / n * h, -((a[1] + b[1]) / 2 + dx / n * h));
    // Sweep 1 is clockwise on screen with y up, so ends swap.
    const [p, q] = sweep ? [b, a] : [a, b];
    doc.entities.push({ id: `v${doc.entities.length}`, type: 'arc', c, p1: P(p[0], p[1]), p2: P(q[0], q[1]) });
  };
  const path = (d: string): void => {
    const tok = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? [];
    let i = 0, cmd = '', cur: V2 = [0, 0], start: V2 = [0, 0], ctrl: V2 = [0, 0];
    const n = (): number => { const v = Number(tok[i++]); if (!Number.isFinite(v)) throw new Error('bad path'); return v; };
    while (i < tok.length) {
      if (/[a-zA-Z]/.test(tok[i])) cmd = tok[i++];
      const rel = cmd === cmd.toLowerCase(), base: V2 = rel ? cur : [0, 0];
      const pt = (): V2 => { const x = n(), y = n(); return [base[0] + x, base[1] + y]; };
      const prev = ctrl;
      ctrl = cur;
      switch (cmd.toUpperCase()) {
        case 'M': cur = start = pt(); cmd = rel ? 'l' : 'L'; ctrl = cur; break;
        case 'L': { const q = pt(); L(cur, q); cur = q; ctrl = q; break; }
        case 'H': { const q: V2 = [base[0] + n(), cur[1]]; L(cur, q); cur = q; ctrl = q; break; }
        case 'V': { const q: V2 = [cur[0], base[1] + n()]; L(cur, q); cur = q; ctrl = q; break; }
        case 'C': { const a = pt(), b = pt(), q = pt(); spline([cur, a, b, q]); cur = q; ctrl = b; break; }
        case 'S': { const a: V2 = [2 * cur[0] - prev[0], 2 * cur[1] - prev[1]], b = pt(), q = pt(); spline([cur, a, b, q]); cur = q; ctrl = b; break; }
        case 'Q': { const a = pt(), q = pt(); spline([cur, a, q]); cur = q; ctrl = a; break; }
        case 'A': {
          const rx = n(), ry = n();
          n();
          const large = n() !== 0, sweep = n() !== 0, q = pt();
          if (Math.abs(rx - ry) > 1e-6 * Math.max(rx, ry)) throw new Error('elliptic path arcs are not supported');
          arc(cur, rx, large, sweep, q);
          cur = q; ctrl = q;
          break;
        }
        case 'Z': L(cur, start); cur = start; ctrl = cur; if (i < tok.length && !/[a-zA-Z]/.test(tok[i])) throw new Error('bad path'); break;
        default: throw new Error(`path command ${cmd} is not supported`);
      }
    }
  };
  for (const m of text.matchAll(/<(line|polyline|polygon|rect|circle|path)\b([^>]*)>/g)) {
    const attr = new Map<string, string>();
    for (const a of m[2].matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attr.set(a[1], a[2] ?? a[3]);
    const v = (k: string): number => parseFloat(attr.get(k) ?? '0');
    if (m[1] === 'line') L([v('x1'), v('y1')], [v('x2'), v('y2')]);
    else if (m[1] === 'circle') { if (v('r') > 0) addCircle(doc, P(v('cx'), v('cy')), v('r')); }
    else if (m[1] === 'rect') {
      const [x, y, w, h] = [v('x'), v('y'), v('width'), v('height')], c: V2[] = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
      c.forEach((p, i) => L(p, c[(i + 1) % 4]));
    } else if (m[1] === 'path') path(attr.get('d') ?? '');
    else {
      const t = (attr.get('points') ?? '').match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? [];
      const p: V2[] = [];
      for (let i = 0; i + 1 < t.length; i += 2) p.push([Number(t[i]), Number(t[i + 1])]);
      for (let i = 0; i + (m[1] === 'polygon' ? 0 : 1) < p.length; i++) L(p[i], p[(i + 1) % p.length]);
    }
  }
  return doc;
}
