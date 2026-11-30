import { addArc, addCircle, addLine, addPoint } from '../model/edit.ts';
import { indexOf, pos, segsOf } from '../model/geometry.ts';
import { outline, type Region, type V2 } from '../geom/seg.ts';
import { placed } from '../mech/outlines.ts';
import { emptyDoc, type Doc } from '../model/types.ts';

// AutoCAD R12 ASCII (AC1009): LINE, ARC, CIRCLE, POINT and POLYLINE with bulges.

const f = (v: number): string => { const s = v.toFixed(9).replace(/\.?0+$/, ''); return s === '-0' ? '0' : s; };
const DEG = 180 / Math.PI;

export function writeDxf(doc: Doc, regions: readonly Region[] = []): string {
  const ix = indexOf(doc), out: string[] = ['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1009', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES'];
  const add = (type: string, layer: string, ...pairs: [number, string][]): void => {
    out.push('0', type, '8', layer);
    for (const [k, v] of pairs) out.push(String(k), v);
  };
  const poly = (layer: string, pts: readonly V2[], closed: boolean): void => {
    add('POLYLINE', layer, [66, '1'], [70, closed ? '1' : '0']);
    for (const p of pts) add('VERTEX', layer, [10, f(p[0])], [20, f(p[1])]);
    add('SEQEND', layer);
  };
  for (const e of doc.entities) {
    const layer = 'construction' in e && e.construction ? 'CONSTRUCTION' : 'SKETCH';
    if (e.type === 'point') {
      const used = doc.entities.some((o) => o.type !== 'point' && JSON.stringify(o).includes(`"${e.id}"`));
      if (!used) add('POINT', layer, [10, f(e.x)], [20, f(e.y)]);
    } else if (e.type === 'line') {
      const a = pos(ix, e.p1), b = pos(ix, e.p2);
      add('LINE', layer, [10, f(a[0])], [20, f(a[1])], [11, f(b[0])], [21, f(b[1])]);
    } else if (e.type === 'circle') {
      const c = pos(ix, e.c);
      add('CIRCLE', layer, [10, f(c[0])], [20, f(c[1])], [40, f(e.r)]);
    } else if (e.type === 'arc') {
      const s = segsOf(ix, e)[0];
      if (s.k === 'A') add('ARC', layer, [10, f(s.c[0])], [20, f(s.c[1])], [40, f(s.r)], [50, f(s.t0 * DEG)], [51, f((s.t0 + s.sw) * DEG)]);
    } else if (e.type === 'body') {
      for (const l of placed(e, pos(ix, e.c))) poly(layer, l, true);
    } else poly(layer, outline(segsOf(ix, e), 0.02), e.type === 'ellipse');
  }
  for (const r of regions) for (const loop of r) {
    const layer = 'PART';
    add('POLYLINE', layer, [66, '1'], [70, '1']);
    for (const s of loop) {
      if (s.k === 'B') { for (const p of outline([s], 0.02).slice(0, -1)) add('VERTEX', layer, [10, f(p[0])], [20, f(p[1])]); continue; }
      const p = s.k === 'L' ? s.a : [s.c[0] + s.r * Math.cos(s.t0), s.c[1] + s.r * Math.sin(s.t0)];
      add('VERTEX', layer, [10, f(p[0])], [20, f(p[1])], ...(s.k === 'A' ? [[42, f(Math.tan(s.sw / 4))] as [number, string]] : []));
    }
    add('SEQEND', layer);
  }
  out.push('0', 'ENDSEC', '0', 'EOF');
  return `${out.join('\r\n')}\r\n`;
}

/** Reads LINE, ARC, CIRCLE, POINT, POLYLINE/VERTEX and LWPOLYLINE. Ends that coincide share a point. */
export function readDxf(text: string): Doc {
  const lines = text.split(/\r\n|\r|\n/), doc = emptyDoc('Imported drawing');
  const records: { type: string; pairs: [number, string][] }[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim()), value = lines[i + 1].trim();
    if (!Number.isInteger(code)) throw new Error(`not a DXF group code on line ${i + 1}`);
    if (code === 0) records.push({ type: value, pairs: [] });
    else if (records.length > 0) records[records.length - 1].pairs.push([code, value]);
  }
  const from = records.findIndex((r) => r.type === 'SECTION' && r.pairs.some(([c, v]) => c === 2 && v === 'ENTITIES'));
  if (from < 0) throw new Error('no ENTITIES section');
  const known = new Map<string, string>();
  const at = (p: V2): string => {
    const key = `${p[0].toFixed(6)},${p[1].toFixed(6)}`, hit = known.get(key);
    if (hit) return hit;
    const id = addPoint(doc, p[0], p[1]);
    known.set(key, id);
    return id;
  };
  const arcBetween = (a: V2, b: V2, bulge: number): void => {
    const dx = b[0] - a[0], dy = b[1] - a[1], k = (1 - bulge * bulge) / (4 * bulge);
    const c: V2 = [(a[0] + b[0]) / 2 - dy * k, (a[1] + b[1]) / 2 + dx * k];
    if (bulge > 0) addArc(doc, at(c), at(a), at(b)); else addArc(doc, at(c), at(b), at(a));
  };
  const chain = (v: { p: V2; bulge: number }[], closed: boolean): void => {
    for (let i = 0; i + (closed ? 0 : 1) < v.length; i++) {
      const a = v[i], b = v[(i + 1) % v.length];
      if (Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1]) < 1e-9) continue;
      if (Math.abs(a.bulge) > 1e-9) arcBetween(a.p, b.p, a.bulge); else addLine(doc, at(a.p), at(b.p));
    }
  };
  for (let i = from + 1; i < records.length && records[i].type !== 'ENDSEC'; i++) {
    const r = records[i];
    const get = (code: number): number => {
      const hit = r.pairs.find(([c]) => c === code);
      const v = hit ? Number(hit[1]) : 0;
      if (!Number.isFinite(v)) throw new Error(`bad number in ${r.type}`);
      return v;
    };
    const p = (a: number): V2 => [get(a), get(a + 10)];
    switch (r.type) {
      case 'POINT': at(p(10)); break;
      case 'LINE': { const a = p(10), b = p(11); if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 1e-9) addLine(doc, at(a), at(b)); break; }
      case 'CIRCLE': if (get(40) > 0) addCircle(doc, at(p(10)), get(40)); break;
      case 'ARC': {
        const c = p(10), q = get(40), t = (d: number): V2 => [c[0] + q * Math.cos(d / DEG), c[1] + q * Math.sin(d / DEG)];
        if (q > 0) addArc(doc, at(c), at(t(get(50))), at(t(get(51))));
        break;
      }
      case 'POLYLINE': {
        const closed = (get(70) & 1) === 1, v: { p: V2; bulge: number }[] = [];
        for (i++; i < records.length && records[i].type === 'VERTEX'; i++) {
          const g = (code: number): number => Number(records[i].pairs.find(([c]) => c === code)?.[1] ?? 0);
          v.push({ p: [g(10), g(20)], bulge: g(42) });
        }
        if (records[i]?.type !== 'SEQEND') i--;
        chain(v, closed);
        break;
      }
      case 'LWPOLYLINE': {
        const v: { p: V2; bulge: number }[] = [];
        for (const [c, s] of r.pairs) {
          if (c === 10) v.push({ p: [Number(s), 0], bulge: 0 });
          else if (c === 20 && v.length > 0) v[v.length - 1].p = [v[v.length - 1].p[0], Number(s)];
          else if (c === 42 && v.length > 0) v[v.length - 1].bulge = Number(s);
        }
        chain(v, (get(70) & 1) === 1);
        break;
      }
      default: break;
    }
  }
  return doc;
}
