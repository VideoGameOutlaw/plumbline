import type { BodyEnt, Shape } from '../model/types.ts';
import type { V2 } from '../geom/seg.ts';

// Closed outlines of rigid bodies in their own frame.

type Gear = Extract<Shape, { kind: 'gear' }>;
const inv = (a: number): number => Math.tan(a) - a;

export function gearRadii(s: Gear): { pitch: number; base: number; tip: number; root: number } {
  const pitch = s.module * s.teeth / 2;
  return {
    pitch, base: pitch * Math.cos(s.pressure * Math.PI / 180),
    tip: pitch + s.module * (s.internal ? 1.25 : 1),
    root: Math.max(s.module * 0.5, pitch - s.module * (s.internal ? 1 : 1.25)),
  };
}

/** Half the angle a tooth fills at radius r. */
export function toothHalfAngle(s: Gear, r: number): number {
  const { base } = gearRadii(s);
  return Math.PI / (2 * s.teeth) + inv(s.pressure * Math.PI / 180) - inv(Math.acos(Math.min(1, base / r)));
}

/** One tooth at angle 0 and the root land after it, as polar [radius, angle] pairs. */
function toothProfile(s: Gear, steps: number): V2[] {
  const { base, tip, root } = gearRadii(s);
  const low = Math.max(base, root), pitchAngle = 2 * Math.PI / s.teeth;
  const flank: V2[] = [];
  for (let i = 0; i <= steps; i++) {
    const r = low + (tip - low) * (i / steps) ** 1.5;
    flank.push([r, Math.max(0, toothHalfAngle(s, r))]);
  }
  const out: V2[] = [];
  if (root < low - 1e-9) out.push([root, -flank[0][1]]);
  for (const [r, a] of flank) out.push([r, -a]);
  for (const [r, a] of [...flank].reverse()) out.push([r, a]);
  if (root < low - 1e-9) out.push([root, flank[0][1]]);
  out.push([root, pitchAngle / 2]);
  return out;
}

export function gearOutline(s: Gear, steps = 6): V2[] {
  const p = toothProfile(s, steps), out: V2[] = [];
  for (let k = 0; k < s.teeth; k++) {
    const b = 2 * Math.PI * k / s.teeth;
    for (const [r, a] of p) out.push([r * Math.cos(a + b), r * Math.sin(a + b)]);
  }
  return out;
}

type Cam = Extract<Shape, { kind: 'cam' }>;

/** Distance from the cam axis to the roller centre. */
export function camPitch(s: Cam, phi: number): number {
  return s.base + s.lift * ((1 + Math.cos(s.lobes * phi)) / 2) ** s.power;
}

/** The cam surface: the pitch curve moved inward by the roller radius along its normal. */
export function camOutline(s: Cam, n = 180): V2[] {
  const out: V2[] = [];
  for (let i = 0; i < n; i++) {
    const f = 2 * Math.PI * i / n, h = 1e-5;
    const r = camPitch(s, f), d = (camPitch(s, f + h) - camPitch(s, f - h)) / (2 * h);
    // tangent in polar form: d e_r + r e_t; outward normal: r e_r - d e_t
    const L = Math.hypot(r, d), nr = r / L, nt = -d / L;
    const er: V2 = [Math.cos(f), Math.sin(f)], et: V2 = [-er[1], er[0]];
    out.push([r * er[0] - s.roller * (nr * er[0] + nt * et[0]), r * er[1] - s.roller * (nr * er[1] + nt * et[1])]);
  }
  return out;
}

type Geneva = Extract<Shape, { kind: 'geneva' }>;

function genevaSizes(s: { slots: number; crank: number; pin: number }): { distance: number; wheel: number; lock: number } {
  const half = Math.PI / s.slots;
  const distance = s.crank / Math.sin(half), wheel = s.crank / Math.tan(half);
  return { distance, wheel, lock: s.crank - 2 * s.pin };
}

/** Wheel with a slot at angle 0 and hollows that the locking disc of the crank fits. */
function genevaOutline(s: Geneva): V2[] {
  const { distance, wheel, lock } = genevaSizes(s);
  const step = 2 * Math.PI / s.slots, out: V2[] = [];
  const bottom = distance - s.crank;
  for (let k = 0; k < s.slots; k++) {
    const a = k * step;
    const put = (x: number, y: number): void => { out.push([x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]); };
    put(wheel, -s.pin);
    for (let i = 0; i <= 8; i++) { const t = -Math.PI / 2 - Math.PI * i / 8; put(bottom + s.pin * Math.cos(t), s.pin * Math.sin(t)); }
    put(wheel, s.pin);
    // Hollow centred on the crank axis when the wheel is locked half a step away.
    const c: V2 = [distance * Math.cos(step / 2), distance * Math.sin(step / 2)];
    const reach = Math.acos(Math.min(1, (distance * distance + lock * lock - wheel * wheel) / (2 * distance * lock)));
    for (let i = 0; i <= 24; i++) {
      const t = step / 2 + Math.PI + reach * (1 - 2 * i / 24);
      put(c[0] + lock * Math.cos(t), c[1] + lock * Math.sin(t));
    }
  }
  return out;
}

/** Driver of a Geneva wheel: locking disc with a bite that lets the wheel tips pass, crank arm and pin. */
function crankOutlines(s: Extract<Shape, { kind: 'crank' }>): V2[][] {
  const { distance, wheel, lock } = genevaSizes(s), disc: V2[] = [], arm: V2[] = [], pin: V2[] = [];
  for (let i = 0; i < 120; i++) {
    const t = 2 * Math.PI * i / 120, q = wheel * wheel - (distance * Math.sin(t)) ** 2;
    const bite = q > 0 && Math.cos(t) > 0 ? distance * Math.cos(t) - Math.sqrt(q) - s.pin * 0.3 : Infinity;
    const r = Math.min(lock * 0.99, bite); // running clearance
    disc.push([r * Math.cos(t), r * Math.sin(t)]);
  }
  for (let i = 0; i <= 12; i++) { const t = -Math.PI / 2 + Math.PI * i / 12; arm.push([s.crank + 1.8 * s.pin * Math.cos(t), 1.8 * s.pin * Math.sin(t)]); }
  for (let i = 0; i <= 12; i++) { const t = Math.PI / 2 + Math.PI * i / 12; arm.push([2.2 * s.pin * Math.cos(t), 2.2 * s.pin * Math.sin(t)]); }
  for (let i = 0; i < 36; i++) { const t = 2 * Math.PI * i / 36; pin.push([s.crank + s.pin * 0.92 * Math.cos(t), s.pin * 0.92 * Math.sin(t)]); }
  return [disc, arm, pin];
}

/** Crescent blade of an iris, pivoted at the origin. */
function bladeOutline(s: Extract<Shape, { kind: 'blade' }>): V2[] {
  const out: V2[] = [];
  const R = s.pivot, n = 28, span = 1.95;
  for (let i = 0; i <= n; i++) { const t = span * i / n; out.push([R * Math.cos(t) * s.outer - R, R * Math.sin(t) * s.outer]); }
  for (let i = n; i >= 0; i--) { const t = span * i / n; out.push([R * Math.cos(t) * s.inner - R, R * Math.sin(t) * s.inner]); }
  return out;
}

/** Outlines of a body in its own frame: the first is the rim, the rest are openings. */
function bodyOutlines(s: Shape): V2[][] {
  const ring = (r: number, n = 72): V2[] => Array.from({ length: n }, (_, i): V2 => [r * Math.cos(2 * Math.PI * i / n), r * Math.sin(2 * Math.PI * i / n)]);
  switch (s.kind) {
    case 'gear': {
      if (s.internal) return [ring(gearRadii(s).tip + 2.5 * s.module, 120), gearOutline(s)];
      const out = [gearOutline(s)], { root } = gearRadii(s);
      const bore = Math.max(s.module, root * 0.16);
      out.push(ring(bore, 36));
      const n = s.spokes ?? 0;
      if (n > 0) {
        const r0 = bore * 1.9, r1 = root - 1.6 * s.module, half = Math.PI / n;
        if (r1 > r0 * 1.3) for (let k = 0; k < n; k++) {
          const a = 2 * Math.PI * k / n, w0 = half - root * 0.075 / r0, w1 = half - root * 0.075 / r1, hole: V2[] = [];
          if (w0 <= 0.02) continue;
          for (let i = 0; i <= 10; i++) { const t = a - w1 + 2 * w1 * i / 10; hole.push([r1 * Math.cos(t), r1 * Math.sin(t)]); }
          for (let i = 10; i >= 0; i--) { const t = a - w0 + 2 * w0 * i / 10; hole.push([r0 * Math.cos(t), r0 * Math.sin(t)]); }
          out.push(hole);
        }
      }
      return out;
    }
    case 'cam': return [camOutline(s), ring(s.base * 0.16, 36)];
    case 'geneva': return [genevaOutline(s), ring(s.crank * 0.14, 36)];
    case 'crank': return crankOutlines(s);
    case 'blade': return [bladeOutline(s)];
  }
}

/** Radius that bounds a body, for picking. */
export function bodyRadius(s: Shape): number {
  switch (s.kind) {
    case 'gear': return s.internal ? gearRadii(s).tip + 2.5 * s.module : gearRadii(s).tip;
    case 'cam': return s.base + s.lift;
    case 'geneva': return genevaSizes(s).wheel;
    case 'crank': return s.crank + s.pin * 2;
    case 'blade': return s.pivot * 2;
  }
}

export function placed(b: BodyEnt, c: V2): V2[][] {
  const k = Math.cos(b.angle), s = Math.sin(b.angle);
  return bodyOutlines(b.shape).map((l) => l.map(([x, y]): V2 => [c[0] + x * k - y * s, c[1] + x * s + y * k]));
}
