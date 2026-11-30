import type { Constraint, ConstraintType, Doc, Entity, Id } from '../model/types.ts';

export interface Offer { type: ConstraintType; refs: Id[]; label: string; value?: string; extra?: Partial<Constraint> }

const NAMES: Record<ConstraintType, string> = {
  coincident: 'Coincident', horizontal: 'Horizontal', vertical: 'Vertical', distance: 'Distance', distanceX: 'Distance across', distanceY: 'Distance up',
  radius: 'Radius', diameter: 'Diameter', angle: 'Angle', parallel: 'Parallel', perpendicular: 'Perpendicular', tangent: 'Tangent', concentric: 'Concentric',
  equal: 'Equal', symmetric: 'Symmetric', midpoint: 'Midpoint', pointOn: 'On curve', curvature: 'Curvature', motor: 'Motor', bodyLine: 'Keyed to line', mesh: 'Gear mesh', onCam: 'Follows cam',
};

export function nameOf(t: ConstraintType): string { return NAMES[t]; }

/** Everything that can be imposed on the selection as it stands. */
export function offers(doc: Doc, sel: ReadonlySet<Id>): Offer[] {
  const es = doc.entities.filter((e) => sel.has(e.id));
  const of = <T extends Entity['type']>(t: T): Extract<Entity, { type: T }>[] => es.filter((e): e is Extract<Entity, { type: T }> => e.type === t);
  const P = of('point'), L = of('line'), C = of('circle'), A = of('arc'), E = of('ellipse'), S = of('spline'), B = of('body');
  const round = [...C, ...A], curves = [...L, ...C, ...A, ...E, ...S];
  const out: Offer[] = [];
  const add = (type: ConstraintType, refs: Id[], extra?: Partial<Constraint>, value?: string): void => {
    out.push({ type, refs, label: NAMES[type], ...(extra ? { extra } : {}), ...(value === undefined ? {} : { value }) });
  };
  const id = (e: Entity): Id => e.id, n = es.length;
  if (n === 1) {
    if (L.length) { add('horizontal', [L[0].id]); add('vertical', [L[0].id]); add('distance', [L[0].id]); add('motor', [L[0].id], undefined, '360 * t'); }
    if (C.length) { add('diameter', [C[0].id]); add('radius', [C[0].id]); }
    if (A.length) add('radius', [A[0].id]);
    if (B.length) add('motor', [B[0].id], undefined, '360 * t');
  }
  if (n === 2) {
    if (P.length === 2) { add('coincident', P.map(id)); add('distance', P.map(id)); add('distanceX', P.map(id)); add('distanceY', P.map(id)); add('horizontal', P.map(id)); add('vertical', P.map(id)); }
    if (P.length === 1 && curves.length === 1) {
      add('pointOn', [P[0].id, curves[0].id]);
      if (L.length) { add('midpoint', [P[0].id, L[0].id]); add('distance', [P[0].id, L[0].id]); }
      if (round.length) add('concentric', [P[0].id, round[0].id]);
    }
    if (L.length === 2) { add('parallel', L.map(id)); add('perpendicular', L.map(id)); add('equal', L.map(id)); add('angle', L.map(id)); }
    if (round.length === 2) { add('concentric', round.map(id)); add('equal', round.map(id)); }
    if (curves.length === 2 && L.length < 2 && !(E.length === 2 || (E.length === 1 && L.length === 0))) add('tangent', curves.map(id));
    if (L.length + A.length + S.length === 2 && S.length > 0) add('curvature', [...S, ...A, ...L].map(id));
    if (B.length === 2 && B.every((b) => b.shape.kind === 'gear')) add('mesh', B.map(id));
    if (B.length === 1 && L.length === 1) add('bodyLine', [B[0].id, L[0].id], undefined, '0');
    if (B.length === 1 && P.length === 1 && B[0].shape.kind === 'cam') add('onCam', [P[0].id, B[0].id]);
  }
  if (n === 3 && P.length === 2 && L.length === 1) add('symmetric', [P[0].id, P[1].id, L[0].id]);
  if (n > 2 && L.length === n) { for (const [t] of [['parallel'], ['equal']] as [ConstraintType][]) add(t, L.map(id)); }
  if (n > 2 && round.length === n) add('equal', round.map(id));
  return out;
}

/** Same thing already imposed, with the refs in any order. */
export function present(doc: Doc, o: Offer): boolean {
  const key = (r: readonly Id[]): string => [...r].sort().join();
  return doc.constraints.some((c) => c.type === o.type && key(c.refs) === key(o.refs));
}
