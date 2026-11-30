import type { V2 } from '../geom/seg.ts';
import { addArc, addCircle, addLine, addPoint, constrain } from './edit.ts';
import { emptyDoc, nextId, type Constraint, type ConstraintType, type Doc, type Feature, type Id, type Shape } from './types.ts';

/** Terse construction of documents. */
export class Build {
  readonly doc: Doc;
  constructor(name: string, notes: string, period = 6) {
    this.doc = emptyDoc(name);
    this.doc.notes = notes;
    this.doc.period = period;
  }
  p(x: number, y: number): Id { return addPoint(this.doc, x, y); }
  fix(x: number, y: number): Id { return addPoint(this.doc, x, y, true); }
  line(a: Id, b: Id, construction = false): Id { return addLine(this.doc, a, b, construction); }
  circle(c: Id, r: number): Id { return addCircle(this.doc, c, r); }
  arc(c: Id, a: Id, b: Id): Id { return addArc(this.doc, c, a, b); }
  spline(pts: Id[], degree = 3): Id {
    const id = nextId(this.doc, 's');
    this.doc.entities.push({ id, type: 'spline', pts, degree });
    return id;
  }
  body(c: Id, angle: number, shape: Shape): Id {
    const id = nextId(this.doc, 'b');
    this.doc.entities.push({ id, type: 'body', c, angle, shape });
    return id;
  }
  k(type: ConstraintType, refs: Id[], value?: string | number, extra: Partial<Constraint> = {}): Id {
    return constrain(this.doc, type, refs, value === undefined ? undefined : String(value), extra);
  }
  param(name: string, expr: string | number): void { this.doc.params.push({ name, expr: String(expr) }); }
  feature(name: string, op: Feature['op'], inputs: Id[], more: Partial<Feature> = {}): Id {
    const id = nextId(this.doc, 'f');
    this.doc.features.push({ id, name, op, inputs, ...more });
    return id;
  }
  /** Rigid bar: a line with its length. */
  bar(a: Id, b: Id, length: string | number, off?: [number, number]): Id {
    const l = this.line(a, b);
    this.k('distance', [l], length, off ? { off } : {});
    return l;
  }
}

/** Third corner of a triangle from two sides, on the chosen side of AB. */
function apex(A: V2, B: V2, ra: number, rb: number, side: 1 | -1): V2 {
  const dx = B[0] - A[0], dy = B[1] - A[1], n = Math.hypot(dx, dy);
  const k = (ra * ra - rb * rb + n * n) / (2 * n), h = side * Math.sqrt(Math.max(0, ra * ra - k * k));
  return [A[0] + (k * dx - h * dy) / n, A[1] + (k * dy + h * dx) / n];
}

function bracket(): Doc {
  const b = new Build('Bearing bracket', 'Change w, h or R in the table and the outline follows; the part is rebuilt with its windows cut and corners rounded.');
  b.param('w', 140); b.param('h', 78); b.param('R', 27); b.param('foot', 'R * 0.6');
  const O = b.fix(0, 0), top = b.p(0, 78), axis = b.line(O, top, true);
  const A = b.p(-70, 0), B = b.p(70, 0), C = b.p(70, 16), F = b.p(-70, 16);
  const ang = 0.32, D = b.p(27 * Math.cos(ang), 78 + 27 * Math.sin(ang)), E = b.p(-27 * Math.cos(ang), 78 + 27 * Math.sin(ang));
  const l = [b.line(A, B), b.line(B, C), b.line(C, D)], arc = b.arc(top, D, E), m = [b.line(E, F), b.line(F, A)];
  b.k('vertical', [axis]); b.k('distance', [axis], 'h', { off: [-80, 0] });
  b.k('midpoint', [O, l[0]]); b.k('horizontal', [l[0]]); b.k('distance', [l[0]], 'w', { off: [0, -12] });
  b.k('vertical', [l[1]]); b.k('vertical', [m[1]]); b.k('equal', [l[1], m[1]]); b.k('distance', [l[1]], 'foot');
  b.k('tangent', [l[2], arc]); b.k('tangent', [m[0], arc]); b.k('radius', [arc], 'R');
  const bore = b.circle(top, 14);
  b.k('diameter', [bore], '28');
  const h1 = b.p(-50, 8), h2 = b.p(50, 8), c1 = b.circle(h1, 4), c2 = b.circle(h2, 4);
  b.k('symmetric', [h1, h2, axis]); b.k('equal', [c1, c2]); b.k('diameter', [c1], '8');
  b.k('distance', [h2, l[0]], 'foot / 2', { branch: 1, off: [6, 0] }); b.k('distanceX', [h1, h2], 'w - 40', { off: [0, -14] });
  // Lightening windows: the right one is sized, the left one mirrors it.
  const rib = 8, A1 = b.p(rib, 24), B1 = b.p(42, 24), C1 = b.p(26, 56), D1 = b.p(rib, 46);
  const A2 = b.p(-rib, 24), B2 = b.p(-42, 24), C2 = b.p(-26, 56), D2 = b.p(-rib, 46);
  const w1 = [b.line(A1, B1), b.line(B1, C1), b.arc(top, D1, C1), b.line(D1, A1)], w2 = [b.line(A2, B2), b.line(B2, C2), b.arc(top, C2, D2), b.line(D2, A2)];
  b.k('vertical', [w1[3]]); b.k('horizontal', [w1[0]]); b.k('parallel', [w1[1], l[2]]); b.k('radius', [w1[2]], 'R + 5', { off: [-30, -21] });
  b.k('distance', [B1, l[2]], 11, { branch: 1 }); b.k('distanceX', [A2, A1], 2 * rib, { off: [0, -4] }); b.k('distance', [A1, l[0]], 'foot + 7', { branch: 1, off: [0, 0] });
  for (const [x, y] of [[A1, A2], [B1, B2], [D1, D2]]) b.k('symmetric', [x, y, axis]);
  b.k('parallel', [w2[1], m[0]]);
  const solid = b.feature('Outline', 'profile', [...l, arc, ...m]);
  const open = b.feature('Windows', 'profile', [...w1, ...w2]);
  const web = b.feature('Web', 'subtract', [solid, open]);
  const soft = b.feature('Rounded', 'round', [web], { value: '3' });
  const drilled = b.feature('Drillings', 'profile', [bore, c1, c2]);
  b.feature('Bracket', 'subtract', [soft, drilled]);
  return b.doc;
}

function gasket(): Doc {
  const b = new Build('Two-bolt gasket', 'Arcs and lines tangent all round. An offset grows the seat, and the bore and bolt holes are cut from it.');
  b.param('pitch', 62); b.param('R', 34); b.param('r', 14); b.param('seat', 5);
  const o = b.fix(0, 0), e1 = b.p(62, 0), e2 = b.p(-62, 0);
  const cs = (34 - 14) / 62, sn = Math.sqrt(1 - cs * cs);
  const at = (c: number, r: number, sx: number, sy: number): Id => b.p(c + sx * r * cs, sy * r * sn);
  const a = at(62, 14, 1, -1), d = at(62, 14, 1, 1), p = at(0, 34, 1, 1), q = at(0, 34, -1, 1), u = at(-62, 14, -1, 1), v = at(-62, 14, -1, -1), s = at(0, 34, -1, -1), t = at(0, 34, 1, -1);
  const ear1 = b.arc(e1, a, d), l1 = b.line(d, p), big = b.arc(o, p, q), l2 = b.line(q, u), ear2 = b.arc(e2, u, v), l3 = b.line(v, s), low = b.arc(o, s, t), l4 = b.line(t, a);
  for (const [x, y] of [[ear1, l1], [l1, big], [big, l2], [l2, ear2], [ear2, l3], [l3, low], [low, l4], [l4, ear1]]) b.k('tangent', [x, y]);
  const base = b.line(e2, e1, true);
  b.k('midpoint', [o, base]); b.k('horizontal', [base]); b.k('distanceX', [o, e1], 'pitch', { off: [0, -16] });
  b.k('radius', [big], 'R'); b.k('equal', [big, low]); b.k('radius', [ear1], 'r'); b.k('equal', [ear1, ear2]);
  const bore = b.circle(o, 22), h1 = b.circle(e1, 6), h2 = b.circle(e2, 6);
  b.k('diameter', [bore], '44'); b.k('diameter', [h1], '12'); b.k('equal', [h1, h2]);
  const outer = b.feature('Outline', 'profile', [ear1, l1, big, l2, ear2, l3, low, l4]);
  const grown = b.feature('Seat', 'offset', [outer], { value: 'seat' });
  const holes = b.feature('Holes', 'profile', [bore, h1, h2]);
  b.feature('Gasket', 'subtract', [grown, holes]);
  return b.doc;
}

function fairing(): Doc {
  const b = new Build('Curvature-continuous fairing', 'Cubic splines leave the nose arc with the same curvature. The blue control points are free: drag one and the joint stays smooth, both sides together.');
  const N = b.fix(0, 0), tail = b.p(170, 0), axis = b.line(N, tail, true);
  b.k('horizontal', [axis]); b.k('distance', [axis], 170, { off: [0, -44] });
  const T = b.p(-10, 17.32), L = b.p(-10, -17.32), nose = b.arc(N, T, L);
  b.k('vertical', [T, L]); b.k('radius', [nose], 20);
  const up = [b.p(-3.1, 21.3), b.p(23.4, 25.5), b.p(74, 27), b.p(125, 11)];
  const dn = [b.p(-3.1, -21.3), b.p(23.4, -25.5), b.p(74, -27), b.p(125, -11)];
  const s1 = b.spline([T, ...up, tail]), s2 = b.spline([L, ...dn, tail]);
  up.forEach((u, i) => b.k('symmetric', [u, dn[i], axis]));
  b.k('curvature', [nose, s1]);
  const spar = b.line(b.p(60, 24), b.p(60, -24));
  const [a, c] = [b.doc.entities[b.doc.entities.length - 3].id, b.doc.entities[b.doc.entities.length - 2].id];
  b.k('vertical', [spar]); b.k('pointOn', [a, s1], undefined, { u: 0.4 }); b.k('pointOn', [c, s2], undefined, { u: 0.4 });
  b.k('distanceX', [N, a], 62, { off: [0, 16] }); b.k('distance', [spar], undefined, { driven: true });
  const body = b.feature('Section', 'profile', [nose, s1, s2]);
  b.feature('Skin', 'offset', [body], { value: '-2.5' });
  return b.doc;
}

function gearTrain(): Doc {
  const b = new Build('Reduction gear train', 'Involute teeth, 20 degree pressure angle. The middle shaft carries a wheel and a pinion; ratio 16:40 times 14:34.', 5);
  const gear = (module: number, teeth: number, spokes = 0): Shape => ({ kind: 'gear', module, teeth, pressure: 20, spokes });
  const o = b.fix(0, 0), s2 = b.p(112, 0), s3 = b.p(184, 96);
  const g1 = b.body(o, 0, gear(4, 16)), g2 = b.body(s2, 0, gear(4, 40, 5)), g3 = b.body(s2, 0, gear(5, 14)), g4 = b.body(s3, 0, gear(5, 34, 5));
  b.k('distance', [o, s2], '4 * (16 + 40) / 2', { off: [0, -94] }); b.k('horizontal', [o, s2]);
  b.k('distance', [s2, s3], '5 * (14 + 34) / 2', { off: [66, -50] }); b.k('distanceX', [s2, s3], '72', { off: [0, -110] });
  const key = b.line(s2, b.p(124, 0), true);
  b.k('distance', [key], 12, { off: [0, 0] });
  b.k('bodyLine', [g2, key], 0); b.k('bodyLine', [g3, key], 0);
  b.k('motor', [g1], '360 * t'); b.k('mesh', [g1, g2]); b.k('mesh', [g3, g4]);
  return b.doc;
}

function planetary(): Doc {
  const b = new Build('Planetary set', 'Ring fixed, carrier driven, sun free to answer: it turns 1 + 48/18 times for each turn of the carrier.', 8);
  const gear = (teeth: number, internal = false): Shape => ({ kind: 'gear', module: 4, teeth, pressure: 20, ...(internal ? { internal } : {}) });
  const o = b.fix(0, 0), R = 4 * (18 + 15) / 2;
  const ring = b.body(o, 0, gear(48, true)), sun = b.body(o, 0, gear(18));
  b.k('motor', [ring], 0);
  for (let k = 0; k < 3; k++) {
    const t = 2 * Math.PI * k / 3, q = b.p(R * Math.cos(t), R * Math.sin(t)), arm = b.line(o, q);
    const pl = b.body(q, 0, gear(15));
    b.k('distance', [arm], R);
    b.k('motor', [arm], k === 0 ? '360 * t' : `360 * t + ${120 * k}`);
    b.k('mesh', [pl, ring]);
    if (k === 0) b.k('mesh', [sun, pl]);
  }
  return b.doc;
}

function peaucellier(): Doc {
  const b = new Build('Peaucellier linkage', 'Seven bars turn a circle into an exact straight line by inversion: OP times OQ stays at 80² − 50².', 5);
  const o = b.fix(0, 0), a = b.fix(30, 0), th = 0.3;
  const P: V2 = [30 + 30 * Math.cos(th), 30 * Math.sin(th)];
  const B = apex([0, 0], P, 80, 50, 1), C = apex([0, 0], P, 80, 50, -1), Q = apex(B, C, 50, 50, 1);
  const p = b.p(P[0], P[1]), u = b.p(B[0], B[1]), w = b.p(C[0], C[1]), q = b.p(Q[0], Q[1]);
  const crank = b.bar(a, p, 30);
  b.bar(o, u, 80); b.bar(o, w, 80); b.bar(u, p, 50); b.bar(p, w, 50); b.bar(u, q, 50); b.bar(q, w, 50);
  b.k('motor', [crank], '62 * sin(360 * t)');
  b.doc.traces = [q, p];
  return b.doc;
}

// Link lengths found with the CMA-ES of this program, asking for a level, even stride.
const LEG = { a: 41.4, l: 6, b: 44.7, c: 37.9, d: 38.1, e: 54.3, f: 51.9, g: 38, h: 49.1, i: 50.1, j: 61.5, k: 58.9, m: 15 };

function walker(): Doc {
  const b = new Build('Walking leg', 'A leg in the manner of Theo Jansen with proportions of its own: the foot stays within 0.2 of level for three fifths of a turn.', 4);
  const o = b.fix(0, 0), tip = b.p(0, LEG.m), crank = b.bar(o, tip, LEG.m);
  b.k('motor', [crank], '90 - 360 * t');
  for (const s of [1, -1] as const) {
    const P: V2 = [-LEG.a * s, -LEG.l], T: V2 = [0, LEG.m];
    const U = apex(P, T, LEG.b, LEG.j, s), W = apex(P, T, LEG.c, LEG.k, s === 1 ? -1 : 1), V = apex(P, U, LEG.d, LEG.e, s);
    const X = apex(V, W, LEG.f, LEG.g, s === 1 ? -1 : 1), F = apex(W, X, LEG.i, LEG.h, s);
    const p = b.fix(P[0], P[1]), [u, w, v, x, f] = [U, W, V, X, F].map((q) => b.p(q[0], q[1]));
    b.bar(tip, u, LEG.j); b.bar(p, u, LEG.b); b.bar(p, v, LEG.d); b.bar(u, v, LEG.e);
    b.bar(tip, w, LEG.k); b.bar(p, w, LEG.c); b.bar(v, x, LEG.f); b.bar(w, x, LEG.g); b.bar(w, f, LEG.i); b.bar(x, f, LEG.h);
    b.doc.traces.push(f);
  }
  return b.doc;
}

function geneva(): Doc {
  const b = new Build('Geneva drive', 'Six slots: the wheel turns a sixth while the pin is in a slot and is held by the locking disc for the rest.', 4);
  b.param('crank', 40); b.param('dist', 'crank / sin(30)');
  b.param('th', 'mod(360 * t + 180, 360) - 180');
  b.param('beta', 'atan2(crank * sin(th), dist - crank * cos(th))');
  b.param('wheel', '-60 * floor(t + 0.5) + if(60 - abs(th), -beta, if(th, -30, 30))');
  const o = b.fix(0, 0), c = b.p(80, 0);
  b.k('horizontal', [o, c]); b.k('distance', [o, c], 'dist', { off: [0, -78] });
  const w = b.body(c, 0.5, { kind: 'geneva', slots: 6, crank: 40, pin: 4.5 });
  const d = b.body(o, 0, { kind: 'crank', slots: 6, crank: 40, pin: 4.5 });
  b.k('motor', [d], '360 * t'); b.k('motor', [w], 'wheel');
  return b.doc;
}

function camFollower(): Doc {
  const b = new Build('Cam and roller follower', 'The roller centre rides the pitch curve; the cam face is its exact inward offset. A rocker takes the lift across.', 4);
  const o = b.fix(0, 0), cam = b.body(o, 0, { kind: 'cam', base: 38, lift: 24, lobes: 1, power: 3, roller: 8 });
  b.k('motor', [cam], '-360 * t');
  const g0 = b.fix(0, 20), g1 = b.fix(0, 128), guide = b.line(g0, g1, true);
  const r = b.p(0, 42), top = b.p(0, 96), rod = b.bar(r, top, 54);
  b.k('pointOn', [r, guide]); b.k('onCam', [r, cam]); b.k('pointOn', [top, guide]);
  const roller = b.circle(r, 8);
  b.k('radius', [roller], 8);
  const piv = b.fix(52, 110), tip = b.p(104, 116), mid = b.p(8, 104);
  b.bar(top, mid, 14); b.bar(mid, piv, 46); const arm = b.bar(piv, tip, 52), back = b.doc.entities.find((e) => e.type === 'line' && e.p1 === mid);
  if (back) b.k('angle', [back.id, arm], -6);
  void rod;
  b.doc.traces = [tip];
  return b.doc;
}

function iris(): Doc {
  const b = new Build('Iris diaphragm', 'Eight crescent blades on fixed pivots. Each carries a pin in a radial slot of one actuator ring, whose angle is the animated parameter "ring".', 5);
  b.param('ring', '47.5 - 5.5 * cos(360 * t)');
  const o = b.fix(0, 0), R = 64, n = 8;
  for (let k = 0; k < n; k++) {
    const al = 2 * Math.PI * k / n;
    const P: V2 = [R * Math.cos(al), R * Math.sin(al)];
    const piv = b.fix(P[0], P[1]), sw = 0.1, L = 52;
    const A: V2 = [P[0] + L * Math.cos(al + Math.PI / 2 + sw), P[1] + L * Math.sin(al + Math.PI / 2 + sw)];
    const pin = b.p(A[0], A[1]), arm = b.line(piv, pin, true);
    b.k('distance', [arm], L, { off: [0, 0] });
    const t = al + 42 * Math.PI / 180, end = b.p(R * 1.12 * Math.cos(t), R * 1.12 * Math.sin(t)), spoke = b.line(o, end, true);
    b.k('distance', [spoke], R * 1.12);
    b.k('motor', [spoke], `ring + ${k * 45}`);
    b.k('pointOn', [pin, spoke]);
    const blade = b.body(piv, al, { kind: 'blade', pivot: R, inner: 0.82, outer: 1.14 });
    b.k('bodyLine', [blade, arm], -90);
  }
  const rim = b.circle(o, R * 1.2);
  b.k('radius', [rim], R * 1.2);
  return b.doc;
}

function spirograph(): Doc {
  const b = new Build('Spirograph', 'A 56-tooth wheel rolls inside a 96-tooth ring; the pen closes its curve after seven turns. Change pen in the table for other flowers.', 3);
  b.param('pen', 38);
  const o = b.fix(0, 0), ring = b.body(o, 0, { kind: 'gear', module: 2, teeth: 96, pressure: 20, internal: true });
  const q = b.p(40, 0), wheel = b.body(q, 0, { kind: 'gear', module: 2, teeth: 56, pressure: 20, spokes: 0 });
  b.k('motor', [ring], 0);
  const arm = b.line(o, q, true);
  b.k('distance', [arm], '(96 - 56) * 2 / 2', { off: [0, -10] }); b.k('motor', [arm], '360 * t');
  const pen = b.p(78, 0), l = b.line(q, pen);
  b.k('distance', [l], 'pen', { off: [0, 8] }); b.k('bodyLine', [wheel, l], 0); b.k('mesh', [wheel, ring]);
  b.doc.traces = [pen];
  b.doc.cycles = 7;
  return b.doc;
}

function engine(): Doc {
  const b = new Build('V-twin', 'Two slider-cranks share one crankpin, cylinders ninety degrees apart.', 3);
  const o = b.fix(0, 0), c = b.p(0, 22), crank = b.bar(o, c, 22);
  b.k('motor', [crank], '90 - 360 * t');
  for (const s of [-1, 1]) {
    const d: V2 = [s * Math.SQRT1_2, Math.SQRT1_2], far = b.fix(d[0] * 122, d[1] * 122), rail = b.line(o, far, true);
    const w = b.p(d[0] * 90, d[1] * 90);
    b.bar(c, w, 80);
    b.k('pointOn', [w, rail]);
    // piston: two lines square to the rail
    const h = 18, n: V2 = [-d[1], d[0]], a = b.p(d[0] * 102 + n[0] * h, d[1] * 102 + n[1] * h), e = b.p(d[0] * 102 - n[0] * h, d[1] * 102 - n[1] * h);
    const f = b.p(d[0] * 80 - n[0] * h, d[1] * 80 - n[1] * h), g = b.p(d[0] * 80 + n[0] * h, d[1] * 80 + n[1] * h);
    const crown = b.line(a, e), side = b.line(e, f), skirt = b.line(f, g), other = b.line(g, a);
    b.k('symmetric', [a, e, rail]); b.k('distance', [a, e], 36);
    b.k('symmetric', [g, f, rail]); b.k('perpendicular', [side, crown]);
    b.k('distance', [w, crown], 12, { branch: -1 }); b.k('distance', [e, f], 24);
    b.feature('Piston', 'profile', [crown, side, skirt, other]);
  }
  return b.doc;
}

function coupler(): Doc {
  const b = new Build('Four-bar coupler curve', 'A crank-rocker with its traced coupler point. Use Synthesis to fit a linkage like this to a path of your own.', 4);
  const o = b.fix(0, 0), d = b.fix(84, 0), A: V2 = [0, 40], B = apex(A, [84, 0], 104, 96, 1), P = apex(A, B, 88, 70, 1);
  const a = b.p(A[0], A[1]), c = b.p(B[0], B[1]), p = b.p(P[0], P[1]);
  const crank = b.bar(o, a, 40);
  b.bar(a, c, 104); b.bar(c, d, 96); b.bar(a, p, 88); b.bar(p, c, 70);
  b.k('motor', [crank], '90 + 360 * t');
  b.doc.traces = [p];
  return b.doc;
}

function conflict(): Doc {
  const b = new Build('Over-dimensioned plate', 'The bottom asks for 120, the top for 60 and 50, and both sides are to be vertical. A minimal set that cannot all hold is ringed; change or erase any one.');
  const O = b.fix(0, 0), B = b.p(120, 0), C = b.p(120, 70), D = b.p(0, 70), M = b.p(60, 70);
  const l = [b.line(O, B), b.line(B, C), b.line(C, M), b.line(M, D), b.line(D, O)];
  b.k('horizontal', [l[0]]); b.k('vertical', [l[1]]); b.k('horizontal', [l[2]]); b.k('horizontal', [l[3]]); b.k('vertical', [l[4]]);
  b.k('distance', [l[0]], 120); b.k('distance', [l[1]], 70); b.k('distance', [l[2]], 50); b.k('distance', [l[3]], 60);
  const hole = b.p(30, 35), c = b.circle(hole, 12), g = b.p(88, 35), e = b.circle(g, 16);
  b.k('diameter', [c], 24); b.k('distance', [hole, l[4]], 30); b.k('distance', [hole, l[0]], 35);
  b.k('diameter', [e], 32); b.k('horizontal', [hole, g]); b.k('distance', [hole, g], 58);
  b.feature('Plate', 'profile', [...l, c, e]);
  return b.doc;
}

export const SAMPLES: readonly { key: string; make: () => Doc }[] = [
  { key: 'bracket', make: bracket }, { key: 'gasket', make: gasket }, { key: 'fairing', make: fairing },
  { key: 'gears', make: gearTrain }, { key: 'planetary', make: planetary }, { key: 'peaucellier', make: peaucellier },
  { key: 'walker', make: walker }, { key: 'geneva', make: geneva }, { key: 'cam', make: camFollower },
  { key: 'iris', make: iris }, { key: 'spirograph', make: spirograph }, { key: 'engine', make: engine },
  { key: 'coupler', make: coupler }, { key: 'conflict', make: conflict },
];
