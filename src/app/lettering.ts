// A single-stroke drafting alphabet, expanded to outlines and packed into a TrueType font in memory,
// so that the sheet and the panels are lettered by the same hand without loading any file.

type P = [number, number];

// Grid: baseline 0, x-height 9.5, capitals 14. "@cx,cy,rx,ry,a0,a1" is an elliptic arc in degrees.
const GLYPHS: Record<string, [number, string]> = {
  A: [9, '0,0 4.5,14 9,0|1.6,5 7.4,5'], B: [8.2, '0,0 0,14 4.4,14|@4.4,10.8,3.2,3.2,90,-90|4.4,7.6 0,7.6|4.4,7.6 4.6,7.6|@4.4,3.8,3.8,3.8,90,-90|4.4,0 0,0'],
  C: [8.8, '@5,7,5,7,48,312'], D: [9, '0,0 0,14 3,14|@3,7,6,7,90,-90|3,0 0,0'], E: [7, '7,14 0,14 0,0 7,0|0,7.5 5.6,7.5'], F: [6.8, '6.8,14 0,14 0,0|0,7.5 5.4,7.5'],
  G: [9.6, '@5,7,5,7,48,350|9.9,6.4 6,6.4'], H: [8.2, '0,0 0,14|8.2,0 8.2,14|0,7.5 8.2,7.5'], I: [0, '0,0 0,14'], J: [5.4, '5.4,14 5.4,3.6|@2.7,3.6,2.7,3.6,0,-165'],
  K: [8, '0,0 0,14|8,14 0,6|3,9 8,0'], L: [6.6, '0,14 0,0 6.6,0'], M: [10, '0,0 0,14 5,4 10,14 10,0'], N: [8.4, '0,0 0,14 8.4,0 8.4,14'], O: [10, '@5,7,5,7,0,360'],
  P: [7.8, '0,0 0,14 4,14|@4,10.4,3.8,3.6,90,-90|4,6.8 0,6.8'], Q: [10, '@5,7,5,7,0,360|6,4 10,-0.6'], R: [8, '0,0 0,14 4,14|@4,10.4,3.8,3.6,90,-90|4,6.8 0,6.8|4,6.8 8,0'],
  S: [8, '@4,10.4,3.7,3.6,35,270|@4,3.4,4,3.4,90,-148'], T: [8.4, '0,14 8.4,14|4.2,14 4.2,0'], U: [8.2, '0,14 0,4.6|@4.1,4.6,4.1,4.6,180,360|8.2,4.6 8.2,14'],
  V: [9, '0,14 4.5,0 9,14'], W: [12.4, '0,14 3.1,0 6.2,11 9.3,0 12.4,14'], X: [8.4, '0,0 8.4,14|0,14 8.4,0'], Y: [8.4, '0,14 4.2,7 8.4,14|4.2,7 4.2,0'], Z: [8, '0,14 8,14 0,0 8,0'],
  0: [7.5, '@3.75,7,3.75,7,0,360'], 1: [7.5, '1.6,11.2 4.2,14 4.2,0'], 2: [7.5, '@3.75,10.3,3.6,3.7,165,-35|6.7,8.18 0,0 7.5,0'], 3: [7.5, '@3.6,10.6,3.3,3.4,150,-90|@3.6,3.6,3.9,3.6,90,-150'],
  4: [7.5, '5.6,0 5.6,14 0,4.4 7.5,4.4'], 5: [7.5, '6.8,14 1.1,14 0.6,7.4|@3.6,4.5,3.9,4.5,140,-150'], 6: [7.5, '@3.75,4.3,3.75,4.3,0,360|@7.5,4.3,7.5,9.7,180,104'],
  7: [7.5, '0,14 7.5,14 2.6,0'], 8: [7.5, '@3.75,10.6,3.2,3.4,0,360|@3.75,3.6,3.75,3.6,0,360'], 9: [7.5, '@3.75,9.7,3.75,4.3,0,360|@0,9.7,7.5,9.7,0,-76'],
  a: [7.2, '@3.6,4.75,3.6,4.75,0,360|7.2,9.5 7.2,0'], b: [7.2, '0,14 0,0|@3.6,4.75,3.6,4.75,0,360'], c: [6.4, '@3.7,4.75,3.7,4.75,45,315'], d: [7.2, '7.2,14 7.2,0|@3.6,4.75,3.6,4.75,0,360'],
  e: [7.2, '0.1,5 7.2,5|@3.6,4.75,3.6,4.75,3,322'], f: [4.8, '@4.4,11.2,2.6,2.8,68,180|1.8,11.2 1.8,0|0,9.4 4.5,9.4'], g: [7.2, '@3.6,4.75,3.6,4.75,0,360|7.2,9.5 7.2,-1|@3.6,-1,3.6,3.2,0,-150'],
  h: [7, '0,0 0,14|@3.5,6,3.5,3.5,180,0|7,6 7,0'], i: [0, '0,0 0,9.5|0,12.8 0,13.1'], j: [2.4, '2.4,9.5 2.4,-1.6|@-0.1,-1.6,2.5,2.5,0,-80|2.4,12.8 2.4,13.1'], k: [6.6, '0,0 0,14|6.4,9.5 0,3.6|2.4,5.8 6.6,0'],
  l: [2, '0,14 0,1.8|@1.9,1.8,1.9,1.8,180,275'], m: [11, '0,0 0,9.5|@2.75,6.5,2.75,3,180,0|5.5,6.5 5.5,0|@8.25,6.5,2.75,3,180,0|11,6.5 11,0'], n: [7, '0,0 0,9.5|@3.5,6,3.5,3.5,180,0|7,6 7,0'], o: [7.6, '@3.8,4.75,3.8,4.75,0,360'],
  p: [7.2, '0,9.5 0,-4|@3.6,4.75,3.6,4.75,0,360'], q: [7.2, '7.2,9.5 7.2,-4|@3.6,4.75,3.6,4.75,0,360'], r: [4.8, '0,0 0,9.5|@3.5,5.6,3.5,3.9,180,62'], s: [6, '@3,7,2.8,2.5,32,270|@3,2.25,3,2.25,90,-150'],
  t: [4.8, '2,13 2,2.6|@4.4,2.6,2.4,2.6,180,285|0,9.4 4.6,9.4'], u: [7, '0,9.5 0,3.5|@3.5,3.5,3.5,3.5,180,360|7,9.5 7,0'], v: [7, '0,9.5 3.5,0 7,9.5'], w: [10, '0,9.5 2.5,0 5,7.6 7.5,0 10,9.5'],
  x: [6.6, '0,0 6.6,9.5|0,9.5 6.6,0'], y: [7, '0,9.5 3.5,0.2|7,9.5 2,-4'], z: [6.4, '0,9.5 6.4,9.5 0,0 6.4,0'],
  '.': [0, '0,0 0,0.35'], ',': [1, '1,0.4 0,-2.2'], ':': [0, '0,0 0,0.35|0,8.4 0,8.75'], ';': [1, '1,0.4 0,-2.2|1,8.4 1,8.75'], '!': [0, '0,0 0,0.35|0,4 0,14'], '?': [6, '@3,10.8,3,3.2,165,-60|4.5,8.03 3,6.2 3,4|3,0 3,0.35'],
  "'": [0, '0,14 0,10.6'], '"': [2.6, '0,14 0,10.6|2.6,14 2.6,10.6'], '(': [3, '@6.4,6,6.4,9.6,128,232'], ')': [3, '@-3.4,6,6.4,9.6,52,-52'], '[': [3, '3,15 0,15 0,-3 3,-3'], ']': [3, '0,15 3,15 3,-3 0,-3'],
  '{': [4, '4,15 2,14 2,7.5 0,6 2,4.5 2,-2 4,-3'], '}': [4, '0,15 2,14 2,7.5 4,6 2,4.5 2,-2 0,-3'], '+': [7, '0,6 7,6|3.5,2.5 3.5,9.5'], '-': [5, '0,6 5,6'], '−': [7, '0,6 7,6'], '–': [7, '0,6 7,6'], '—': [10, '0,6 10,6'],
  '*': [5, '2.5,13 2.5,7|0,11.6 5,8.4|5,11.6 0,8.4'], '/': [6, '0,-1.5 6,15'], '\\': [6, '6,-1.5 0,15'], '=': [7, '0,4.2 7,4.2|0,7.8 7,7.8'], '<': [7, '7,10.5 0,6 7,1.5'], '>': [7, '0,10.5 7,6 0,1.5'], _: [7, '0,-1.5 7,-1.5'],
  '&': [9, '9,0 2,9.6|@3.9,11.3,2.4,2.6,220,-40|5.8,9.7 1.6,6.8|@3.6,3.6,3.6,3.6,120,300|5.4,0.5 8.6,5.4'], '%': [9, '0.8,0 8.2,14|@1.9,11.6,1.9,2.4,0,360|@7.1,2.4,1.9,2.4,0,360'], '#': [8, '2,1 3,13|5.2,1 6.2,13|0,9 8,9|0,5 8,5'],
  '@': [11, '@5.5,6,5.5,6.5,-40,300|@5.5,6,2.4,2.9,0,360|7.9,8.9 7.9,3.6'], $: [8, '@4,10.2,3.6,3.2,35,270|@4,3.6,3.8,3.4,90,-148|4,15 4,-1'], '^': [6, '0,10 3,14 6,10'], '~': [7, '@1.75,5.4,1.75,1.4,180,20|@5.25,6.2,1.75,1.4,200,360'], '|': [0, '0,-3 0,16'], '`': [2, '0,14 2,11'],
  '°': [3.6, '@1.8,12,1.8,1.9,0,360'], '×': [6, '0.4,3 5.6,9|0.4,9 5.6,3'], '·': [0, '0,6 0,6.35'], '…': [8, '0,0 0,0.35|4,0 4,0.35|8,0 8,0.35'], '⌀': [9, '@4.5,6.5,4.2,4.4,0,360|0.6,0 8.4,13'], '²': [4, '@2,12.4,1.8,1.6,165,-35|3.5,11.5 0.2,8 4,8'],
  '±': [7, '0,7.5 7,7.5|3.5,4 3.5,11|0,1.5 7,1.5'], '→': [9, '0,6 9,6|6,9 9,6 6,3'], '−−': [0, ''], '⁄': [6, '0,0 6,14'], '⁴': [4, '3,8 3,14 0,9.8 4,9.8'], '’': [1, '1,14 0,11'],
};

const U = 50;

function strokes(def: string): P[][] {
  return def.split('|').filter((s) => s !== '').map((s): P[] => {
    if (s[0] === '@') {
      const [cx, cy, rx, ry, a0, a1] = s.slice(1).split(',').map(Number);
      const n = Math.max(4, Math.ceil(Math.abs(a1 - a0) / 15));
      return Array.from({ length: n + 1 }, (_, i): P => {
        const t = (a0 + (a1 - a0) * i / n) * Math.PI / 180;
        return [cx + rx * Math.cos(t), cy + ry * Math.sin(t)];
      });
    }
    return s.trim().split(' ').map((q): P => { const [x, y] = q.split(',').map(Number); return [x, y]; });
  });
}

/** Round-ended capsule around one straight piece, clockwise as TrueType wants. */
function capsule(a: P, b: P, r: number): P[] {
  const t = Math.atan2(b[1] - a[1], b[0] - a[0]), out: P[] = [];
  for (let i = 0; i <= 5; i++) { const q = t + Math.PI / 2 - Math.PI * i / 5; out.push([b[0] + r * Math.cos(q), b[1] + r * Math.sin(q)]); }
  for (let i = 0; i <= 5; i++) { const q = t - Math.PI / 2 - Math.PI * i / 5; out.push([a[0] + r * Math.cos(q), a[1] + r * Math.sin(q)]); }
  return out.map(([x, y]) => [Math.round(x), Math.round(y)]);
}

class Bytes {
  readonly b: number[] = [];
  u8(v: number): void { this.b.push(v & 255); }
  u16(...vs: number[]): void { for (const v of vs) this.b.push((v >> 8) & 255, v & 255); }
  u32(...vs: number[]): void { for (const v of vs) this.b.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255); }
  pad(): void { while (this.b.length % 4 !== 0) this.b.push(0); }
}

/** Builds the font file. `weight` is the stroke width in font units, `bearing` the side space. */
export function buildFont(weight: number, bearing = 95): ArrayBuffer {
  const chars = Object.keys(GLYPHS).filter((c) => [...c].length === 1).sort((a, b) => (a.codePointAt(0) as number) - (b.codePointAt(0) as number));
  const list: { code: number; adv: number; contours: P[][] }[] = [
    { code: -1, adv: 500, contours: [] },
    { code: 32, adv: 330, contours: [] }, { code: 160, adv: 330, contours: [] },
    ...chars.map((c) => {
      const [w, def] = GLYPHS[c];
      const contours = strokes(def).flatMap((s) => s.slice(1).map((p, i) =>
        capsule([s[i][0] * U + bearing, s[i][1] * U], [p[0] * U + bearing, p[1] * U], weight / 2)));
      return { code: c.codePointAt(0) as number, adv: Math.round(w * U + 2 * bearing), contours };
    }),
  ];
  const glyf = new Bytes(), loca: number[] = [], lsb: number[] = [];
  let maxPts = 0, maxCon = 0;
  for (const g of list) {
    loca.push(glyf.b.length);
    const pts = g.contours.flat();
    maxPts = Math.max(maxPts, pts.length); maxCon = Math.max(maxCon, g.contours.length);
    if (pts.length === 0) { lsb.push(0); continue; }
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    lsb.push(Math.min(...xs));
    glyf.u16(g.contours.length, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
    let end = -1;
    for (const c of g.contours) { end += c.length; glyf.u16(end); }
    glyf.u16(0);
    pts.forEach((_, i) => glyf.u8(i === 0 ? 0x41 : 0x01));
    let x = 0, y = 0;
    for (const p of pts) { glyf.u16(p[0] - x); x = p[0]; }
    for (const p of pts) { glyf.u16(p[1] - y); y = p[1]; }
    glyf.pad();
  }
  loca.push(glyf.b.length);

  const mapped = list.map((g, i) => ({ code: g.code, gid: i })).filter((g) => g.code >= 0).sort((a, b) => a.code - b.code);
  const runs: { from: number; to: number; gid: number }[] = [];
  for (const m of mapped) {
    const r = runs[runs.length - 1];
    if (r && m.code === r.to + 1 && m.gid === r.gid + (m.code - r.from)) r.to = m.code;
    else runs.push({ from: m.code, to: m.code, gid: m.gid });
  }
  const segs = [...runs, { from: 0xffff, to: 0xffff, gid: 0 }];
  const n = segs.length, log = Math.floor(Math.log2(n)), range = 2 * 2 ** log;
  const cmap = new Bytes();
  cmap.u16(0, 1, 3, 1); cmap.u32(12);
  cmap.u16(4, 16 + 8 * n, 0, n * 2, range, log, n * 2 - range);
  for (const s of segs) cmap.u16(s.to);
  cmap.u16(0);
  for (const s of segs) cmap.u16(s.from);
  for (const s of segs) cmap.u16(s.from === 0xffff ? 1 : s.gid - s.from);
  for (let i = 0; i < n; i++) cmap.u16(0);

  const head = new Bytes();
  head.u32(0x00010000, 0x00010000, 0, 0x5f0f3cf5); head.u16(0x000b, 1000); head.u32(0, 0, 0, 0);
  head.u16(-200, -300, 1000, 1000, 0, 8, 2, 1, 0);
  const hhea = new Bytes();
  hhea.u32(0x00010000); hhea.u16(900, -300, 0, 900, 0, 0, 1000, 1, 0, 0, 0, 0, 0, 0, 0, list.length);
  const hmtx = new Bytes();
  list.forEach((g, i) => hmtx.u16(g.adv, lsb[i]));
  const maxp = new Bytes();
  maxp.u32(0x00010000); maxp.u16(list.length, maxPts, maxCon, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0);
  const name = new Bytes(), names: [number, string][] = [[1, 'Plumbline'], [2, 'Regular'], [3, 'Plumbline 1'], [4, 'Plumbline'], [5, 'Version 1.0'], [6, 'Plumbline-Regular']];
  name.u16(0, names.length, 6 + 12 * names.length);
  let off = 0;
  for (const [id, s] of names) { name.u16(3, 1, 0x409, id, s.length * 2, off); off += s.length * 2; }
  for (const [, s] of names) for (const c of s) name.u16(c.charCodeAt(0));
  const post = new Bytes();
  post.u32(0x00030000, 0); post.u16(-100, 50); post.u32(0, 0, 0, 0, 0);
  const os2 = new Bytes();
  os2.u16(4, 550, 400, 5, 0, 600, 600, 0, 75, 600, 600, 0, 350, 50, 300, 0);
  for (let i = 0; i < 10; i++) os2.u8(0);
  os2.u32(1, 0, 0, 0, 0x504c4d42); os2.u16(0x40, 32, 0x2300, 900, -300, 0, 900, 300); os2.u32(1, 0); os2.u16(475, 700, 0, 32, 1);
  const locaB = new Bytes();
  locaB.u32(...loca);

  const tables: [string, Bytes][] = [['OS/2', os2], ['cmap', cmap], ['glyf', glyf], ['head', head], ['hhea', hhea], ['hmtx', hmtx], ['loca', locaB], ['maxp', maxp], ['name', name], ['post', post]];
  const out = new Bytes();
  const k = tables.length, lg = Math.floor(Math.log2(k));
  out.u32(0x00010000); out.u16(k, 16 * 2 ** lg, lg, 16 * k - 16 * 2 ** lg);
  const sum = (b: number[]): number => { let s = 0; for (let i = 0; i < b.length; i += 4) s = (s + ((b[i] << 24) | ((b[i + 1] ?? 0) << 16) | ((b[i + 2] ?? 0) << 8) | (b[i + 3] ?? 0))) >>> 0; return s; };
  let at = 12 + 16 * k, headAt = 0;
  for (const [tag, t] of tables) {
    const len = t.b.length;
    t.pad();
    for (const c of tag) out.u8(c.charCodeAt(0));
    out.u32(sum(t.b), at, len);
    if (tag === 'head') headAt = at;
    at += t.b.length;
  }
  for (const [, t] of tables) for (const v of t.b) out.b.push(v);
  const adj = (0xb1b0afba - sum(out.b)) >>> 0;
  for (let i = 0; i < 4; i++) out.b[headAt + 8 + i] = (adj >>> (24 - 8 * i)) & 255;
  return Uint8Array.from(out.b).buffer;
}

/** Makes the lettering available to the page and the canvas. */
export async function loadLettering(): Promise<void> {
  const faces = [new FontFace('Plumbline', buildFont(66), { weight: '400' }), new FontFace('Plumbline', buildFont(98), { weight: '700' })];
  for (const f of faces) document.fonts.add(await f.load());
}
