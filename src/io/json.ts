import { emptyDoc, type Constraint, type ConstraintType, type Doc, type Entity, type Feature, type Param, type Shape } from '../model/types.ts';

const TYPES: ReadonlySet<string> = new Set<ConstraintType>(['coincident', 'horizontal', 'vertical', 'distance', 'distanceX', 'distanceY',
  'radius', 'diameter', 'angle', 'parallel', 'perpendicular', 'tangent', 'concentric', 'equal', 'symmetric', 'midpoint', 'pointOn',
  'curvature', 'motor', 'bodyLine', 'mesh', 'onCam']);
const OPS: ReadonlySet<string> = new Set<Feature['op']>(['profile', 'offset', 'round', 'union', 'subtract', 'intersect', 'pattern']);

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, what: string): string => { if (typeof v !== 'string') throw new Error(`${what} must be text`); return v; };
const num = (v: unknown, what: string): number => { if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${what} must be a number`); return v; };
const ids = (v: unknown, what: string): string[] => { if (!Array.isArray(v)) throw new Error(`${what} must be a list`); return v.map((q) => str(q, what)); };
const list = (v: unknown, what: string): Obj[] => {
  if (v === undefined) return [];
  if (!Array.isArray(v) || !v.every(isObj)) throw new Error(`${what} must be a list`);
  return v;
};

/** Checks the sizes of a rigid body. */
export function readShape(v: unknown): Shape {
  if (!isObj(v)) throw new Error('shape missing');
  const n = (k: string): number => { const q = num(v[k], k); if (q <= 0 || q > 1e5) throw new Error(`${k} out of range`); return q; };
  const count = (k: string, lo: number, hi: number): number => { const q = n(k); if (!Number.isInteger(q) || q < lo || q > hi) throw new Error(`${k} out of range`); return q; };
  switch (v.kind) {
    case 'gear': return { kind: 'gear', module: n('module'), teeth: count('teeth', 4, 400), pressure: n('pressure'),
      ...(v.internal === true ? { internal: true } : {}), ...(typeof v.spokes === 'number' ? { spokes: Math.max(0, Math.min(12, Math.round(v.spokes))) } : {}) };
    case 'cam': return { kind: 'cam', base: n('base'), lift: n('lift'), lobes: count('lobes', 1, 24), power: n('power'), roller: n('roller') };
    case 'geneva': case 'crank': return { kind: v.kind, slots: count('slots', 3, 24), crank: n('crank'), pin: n('pin') };
    case 'blade': return { kind: 'blade', pivot: n('pivot'), inner: n('inner'), outer: n('outer') };
    default: throw new Error('unknown shape');
  }
}

/** Checks and copies an untrusted document, so nothing unexpected reaches the solver. */
export function readDoc(raw: unknown): Doc {
  if (!isObj(raw)) throw new Error('not a document');
  const d = emptyDoc(typeof raw.name === 'string' ? raw.name.slice(0, 80) : 'Untitled');
  const seen = new Map<string, string>();
  for (const e of list(raw.entities, 'entities')) {
    const id = str(e.id, 'id'), cons = e.construction === true ? { construction: true } : {};
    if (seen.has(id)) throw new Error(`id ${id} used twice`);
    let out: Entity;
    switch (e.type) {
      case 'point': out = { id, type: 'point', x: num(e.x, 'x'), y: num(e.y, 'y'), ...(e.fixed === true ? { fixed: true } : {}) }; break;
      case 'line': out = { id, type: 'line', p1: str(e.p1, 'p1'), p2: str(e.p2, 'p2'), ...cons }; break;
      case 'circle': out = { id, type: 'circle', c: str(e.c, 'c'), r: num(e.r, 'r'), ...cons }; break;
      case 'arc': out = { id, type: 'arc', c: str(e.c, 'c'), p1: str(e.p1, 'p1'), p2: str(e.p2, 'p2'), ...cons }; break;
      case 'ellipse': out = { id, type: 'ellipse', c: str(e.c, 'c'), a: str(e.a, 'a'), b: num(e.b, 'b'), ...cons }; break;
      case 'spline': {
        const pts = ids(e.pts, 'pts'), degree = num(e.degree, 'degree');
        if (!Number.isInteger(degree) || degree < 1 || degree > 5 || pts.length <= degree || pts.length > 64) throw new Error('bad spline');
        let weights: number[] | undefined;
        if (e.weights !== undefined) {
          if (!Array.isArray(e.weights) || e.weights.length !== pts.length) throw new Error('bad weights');
          weights = e.weights.map((w) => num(w, 'weight'));
          if (weights.some((w) => w <= 0)) throw new Error('weights must be positive');
        }
        out = { id, type: 'spline', pts, degree, ...(weights ? { weights } : {}), ...cons };
        break;
      }
      case 'body': out = { id, type: 'body', c: str(e.c, 'c'), angle: num(e.angle, 'angle'), shape: readShape(e.shape), ...cons }; break;
      default: throw new Error(`unknown entity ${String(e.type)}`);
    }
    seen.set(id, out.type);
    d.entities.push(out);
  }
  const point = (id: string): void => { if (seen.get(id) !== 'point') throw new Error(`${id} is not a point`); };
  for (const e of d.entities) {
    if (e.type === 'line') { point(e.p1); point(e.p2); }
    else if (e.type === 'arc') { point(e.c); point(e.p1); point(e.p2); }
    else if (e.type === 'circle' || e.type === 'body') point(e.c);
    else if (e.type === 'ellipse') { point(e.c); point(e.a); }
    else if (e.type === 'spline') e.pts.forEach(point);
  }
  for (const c of list(raw.constraints, 'constraints')) {
    const type = str(c.type, 'type');
    if (!TYPES.has(type)) throw new Error(`unknown constraint ${type}`);
    const refs = ids(c.refs, 'refs');
    for (const r of refs) if (!seen.has(r)) throw new Error(`constraint refers to missing ${r}`);
    const out: Constraint = { id: str(c.id, 'id'), type: type as ConstraintType, refs };
    if (c.value !== undefined) out.value = str(c.value, 'value');
    if (c.driven === true) out.driven = true;
    if (Array.isArray(c.off) && c.off.length === 2) out.off = [num(c.off[0], 'off'), num(c.off[1], 'off')];
    if (typeof c.branch === 'number') out.branch = c.branch;
    if (typeof c.u === 'number') out.u = c.u;
    d.constraints.push(out);
  }
  d.params = list(raw.params, 'params').map((p): Param => ({ name: str(p.name, 'name'), expr: str(p.expr, 'expr') }));
  for (const f of list(raw.features, 'features')) {
    const op = str(f.op, 'op');
    if (!OPS.has(op)) throw new Error(`unknown feature ${op}`);
    const out: Feature = { id: str(f.id, 'id'), name: str(f.name, 'name'), op: op as Feature['op'], inputs: ids(f.inputs, 'inputs') };
    if (f.value !== undefined) out.value = str(f.value, 'value');
    if (f.count !== undefined) out.count = str(f.count, 'count');
    if (f.about !== undefined) out.about = str(f.about, 'about');
    if (f.off === true) out.off = true;
    d.features.push(out);
  }
  if (typeof raw.period === 'number' && raw.period > 0.05) d.period = raw.period;
  if (typeof raw.cycles === 'number' && raw.cycles > 0 && raw.cycles <= 100) d.cycles = raw.cycles;
  if (typeof raw.time === 'number' && Math.abs(raw.time) < 1e6) d.time = raw.time;
  if (raw.traces !== undefined) d.traces = ids(raw.traces, 'traces').filter((p) => seen.get(p) === 'point');
  if (typeof raw.notes === 'string') d.notes = raw.notes.slice(0, 600);
  return d;
}

export function writeDoc(d: Doc): string { return JSON.stringify(d); }

async function pump(bytes: Uint8Array<ArrayBuffer>, through: CompressionStream | DecompressionStream, limit: number): Promise<Uint8Array> {
  const stream = new Blob([bytes]).stream().pipeThrough(through);
  const reader = stream.getReader(), parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > limit) throw new Error('document too large');
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** Compressed, URL-safe text of a document. */
export async function toShare(d: Doc): Promise<string> {
  const z = await pump(new TextEncoder().encode(writeDoc(d)), new CompressionStream('deflate-raw'), 1 << 24);
  let s = '';
  for (const b of z) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function fromShare(text: string): Promise<Doc> {
  const s = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = Uint8Array.from(s, (c) => c.charCodeAt(0));
  const out = await pump(bytes, new DecompressionStream('deflate-raw'), 1 << 22);
  return readDoc(JSON.parse(new TextDecoder().decode(out)));
}
