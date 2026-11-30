export type Id = string;

export interface PointEnt { id: Id; type: 'point'; x: number; y: number; fixed?: boolean }
export interface LineEnt { id: Id; type: 'line'; p1: Id; p2: Id; construction?: boolean }
export interface CircleEnt { id: Id; type: 'circle'; c: Id; r: number; construction?: boolean }
/** Counter-clockwise from p1 to p2. */
export interface ArcEnt { id: Id; type: 'arc'; c: Id; p1: Id; p2: Id; construction?: boolean }
/** `a` is the end of the major axis, `b` the minor radius. */
export interface EllipseEnt { id: Id; type: 'ellipse'; c: Id; a: Id; b: number; construction?: boolean }
/** Clamped B-spline over control points; weights make it rational. */
export interface SplineEnt { id: Id; type: 'spline'; pts: Id[]; degree: number; weights?: number[]; construction?: boolean }

export type Shape =
  | { kind: 'gear'; module: number; teeth: number; internal?: boolean; pressure: number; spokes?: number }
  | { kind: 'cam'; base: number; lift: number; lobes: number; power: number; roller: number }
  | { kind: 'geneva'; slots: number; crank: number; pin: number }
  | { kind: 'crank'; slots: number; crank: number; pin: number }
  | { kind: 'blade'; pivot: number; inner: number; outer: number };

/** A rigid outline turning about a point. Its angle is a solver variable, in radians. */
export interface BodyEnt { id: Id; type: 'body'; c: Id; angle: number; shape: Shape; construction?: boolean }

export type Entity = PointEnt | LineEnt | CircleEnt | ArcEnt | EllipseEnt | SplineEnt | BodyEnt;

export type ConstraintType =
  | 'coincident' | 'horizontal' | 'vertical' | 'distance' | 'distanceX' | 'distanceY' | 'radius' | 'diameter'
  | 'angle' | 'parallel' | 'perpendicular' | 'tangent' | 'concentric' | 'equal' | 'symmetric' | 'midpoint'
  | 'pointOn' | 'curvature' | 'motor' | 'bodyLine' | 'mesh' | 'onCam';

export interface Constraint {
  id: Id;
  type: ConstraintType;
  refs: Id[];
  /** expression text of a dimension */
  value?: string;
  /** measured only, never imposed */
  driven?: boolean;
  /** dimension label offset in model units from its default place */
  off?: [number, number];
  /** remembered side or span of a constraint with several branches */
  branch?: number;
  /** curve parameter of a point on a spline, carried between solves */
  u?: number;
}

export interface Param { name: string; expr: string }

export interface Feature {
  id: Id;
  name: string;
  op: 'profile' | 'offset' | 'round' | 'union' | 'subtract' | 'intersect' | 'pattern';
  /** profile: entity ids; others: feature ids */
  inputs: Id[];
  value?: string;
  count?: string;
  about?: Id;
  off?: boolean;
}

export interface Doc {
  name: string;
  entities: Entity[];
  constraints: Constraint[];
  params: Param[];
  features: Feature[];
  /** seconds of one animation cycle, and points whose paths are traced */
  period: number;
  /** how many cycles a traced path takes to close */
  cycles?: number;
  traces: Id[];
  /** time at which the stored positions hold */
  time?: number;
  notes?: string;
}

export const DIMENSIONS: ReadonlySet<ConstraintType> = new Set<ConstraintType>(['distance', 'distanceX', 'distanceY', 'radius', 'diameter', 'angle', 'motor']);

export function emptyDoc(name = 'Untitled'): Doc {
  return { name, entities: [], constraints: [], params: [], features: [], period: 6, traces: [] };
}

export function cloneDoc(d: Doc): Doc { return structuredClone(d); }

/** Points an entity is built on. */
export function pointsOf(e: Entity): Id[] {
  switch (e.type) {
    case 'point': return [e.id];
    case 'line': return [e.p1, e.p2];
    case 'circle': return [e.c];
    case 'arc': return [e.c, e.p1, e.p2];
    case 'ellipse': return [e.c, e.a];
    case 'spline': return e.pts;
    case 'body': return [e.c];
  }
}

export function nextId(d: Doc, prefix: string): Id {
  let top = 0;
  const see = (id: Id): void => {
    if (!id.startsWith(prefix)) return;
    const k = Number(id.slice(prefix.length));
    if (Number.isInteger(k) && k > top) top = k;
  };
  for (const e of d.entities) see(e.id);
  for (const c of d.constraints) see(c.id);
  for (const f of d.features) see(f.id);
  return `${prefix}${top + 1}`;
}

/** Removes entities and everything that refers to them. */
export function removeFrom(d: Doc, ids: ReadonlySet<Id>): void {
  const gone = new Set(ids);
  let grew = true;
  while (grew) {
    grew = false;
    for (const e of d.entities) {
      if (gone.has(e.id)) continue;
      if (e.type !== 'point' && pointsOf(e).some((p) => gone.has(p))) { gone.add(e.id); grew = true; }
    }
  }
  // Points that only served a removed curve go with it.
  const used = new Set<Id>(), was = new Set<Id>();
  for (const e of d.entities) {
    if (e.type === 'point') continue;
    for (const p of pointsOf(e)) (gone.has(e.id) ? was : used).add(p);
  }
  for (const p of was) if (!used.has(p)) gone.add(p);
  d.entities = d.entities.filter((e) => !gone.has(e.id));
  d.constraints = d.constraints.filter((c) => !gone.has(c.id) && !c.refs.some((r) => gone.has(r)));
  for (let pass = true; pass;) {
    const before = d.features.length;
    d.features = d.features.filter((f) => !gone.has(f.id) && !f.inputs.some((r) => gone.has(r)) && !(f.about && gone.has(f.about)));
    const left = new Set(d.features.map((f) => f.id));
    for (const f of d.features) if (f.op !== 'profile' && f.inputs.some((r) => !left.has(r))) gone.add(f.id);
    pass = d.features.length !== before || d.features.some((f) => gone.has(f.id));
  }
  d.traces = d.traces.filter((p) => !gone.has(p));
}
