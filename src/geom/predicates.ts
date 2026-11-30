// Exact sign of the orientation determinant. A floating-point filter answers nearly always;
// otherwise the determinant is summed exactly as a nonoverlapping expansion of doubles
// (Dekker products, Knuth sums, after Shewchuk).

const EPS = 2 ** -53;
const SPLIT = 2 ** 27 + 1;
const CCW_BOUND = (3 + 16 * EPS) * EPS;

type Exp = number[];

/** Adds one double to an expansion, dropping zeros. */
function grow(e: Exp, b: number): Exp {
  const out: Exp = [];
  let q = b;
  for (const x of e) {
    const s = q + x, bv = s - q;
    const err = (q - (s - bv)) + (x - bv);
    if (err !== 0) out.push(err);
    q = s;
  }
  if (q !== 0 || out.length === 0) out.push(q);
  return out;
}

function sum(a: Exp, b: Exp): Exp {
  let r = a;
  for (const x of b) r = grow(r, x);
  return r;
}

function twoProduct(a: number, b: number): Exp {
  const p = a * b;
  let c = SPLIT * a;
  const ah = c - (c - a), al = a - ah;
  c = SPLIT * b;
  const bh = c - (c - b), bl = b - bh;
  const err = al * bl - (((p - ah * bh) - al * bh) - ah * bl);
  return err === 0 ? [p] : [err, p];
}

/** The last component dominates a nonoverlapping expansion. */
const signOf = (e: Exp): number => Math.sign(e[e.length - 1]);

/** > 0 when a, b, c turn counter-clockwise, 0 exactly when collinear. */
export function orient2d(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  const l = (ax - cx) * (by - cy), r = (ay - cy) * (bx - cx);
  const det = l - r;
  if (Math.abs(det) > CCW_BOUND * (Math.abs(l) + Math.abs(r))) return Math.sign(det);
  // ax by - ay bx + bx cy - by cx + cx ay - cy ax, with every product exact
  let e = twoProduct(ax, by);
  e = sum(e, twoProduct(-ay, bx));
  e = sum(e, twoProduct(bx, cy));
  e = sum(e, twoProduct(-by, cx));
  e = sum(e, twoProduct(cx, ay));
  e = sum(e, twoProduct(-cy, ax));
  return signOf(e);
}
