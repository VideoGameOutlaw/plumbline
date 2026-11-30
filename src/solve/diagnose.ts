import { qr, rowsToCols, type SparseCol } from '../num/qr.ts';
import { cloneDoc, type Doc, type Id } from '../model/types.ts';
import { columnScales, levenberg, solve } from './newton.ts';
import { System } from './system.ts';

export interface Diagnosis {
  ok: boolean;
  norm: number;
  unknowns: number;
  equations: number;
  rank: number;
  /** remaining degrees of freedom */
  dof: number;
  /** per entity owning unknowns: how many independent ways it can move (points: 0..2) */
  freedom: Map<Id, number>;
  /** groups of constraints that say the same thing; the first id is one that could go */
  redundant: Id[][];
  /** a minimal set that cannot hold together, empty when all is well */
  conflict: Id[];
  /** free motions, one vector per degree of freedom */
  motions: Float64Array[];
}

/** Rows scaled to unit norm in step units, so that lengths and angles compare. */
function unitRows(rows: readonly SparseCol[], scale: Float64Array): SparseCol[] {
  return rows.map((r) => {
    let s = 0;
    const val = r.val.map((v, q) => { const w = v / scale[r.idx[q]]; s += w * w; return w; });
    const n = Math.sqrt(s);
    return { idx: r.idx, val: n > 1e-12 ? val.map((v) => v / n) : val.map(() => 0) };
  });
}

const RANK_TOL = 1e-7;

function rankAt(sys: System, x: Float64Array, scale: Float64Array): number {
  return qr(sys.eqs.length, rowsToCols(unitRows(sys.linearize(x).rows, scale), sys.n), { tol: RANK_TOL }).rank;
}

/**
 * A configuration on the same solution set where the Jacobian rank is not accidentally low.
 * At a singular position (a dead centre, two collinear bars) some rows are dependent only there.
 */
function generic(sys: System, x: Float64Array, scale: Float64Array, motions: readonly Float64Array[], rank: number): Float64Array {
  let best = x, top = rank, seed = 12345;
  const rnd = (): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff - 0.5; };
  for (let k = 0; k < 2 && motions.length > 0; k++) {
    const y = x.slice();
    let size = 0;
    const d = new Float64Array(sys.n);
    for (const z of motions) { const f = rnd(); for (let j = 0; j < sys.n; j++) d[j] += f * z[j]; }
    for (let j = 0; j < sys.n; j++) size = Math.max(size, Math.abs(d[j]));
    if (size === 0) continue;
    for (let j = 0; j < sys.n; j++) y[j] += 0.8 * d[j] / size / scale[j];
    if (!solve(sys, y, {}).ok) continue;
    const r = rankAt(sys, y, scale);
    if (r > top) { top = r; best = y; }
  }
  return best;
}

export function diagnose(doc: Doc, sys: System, x: Float64Array): Diagnosis {
  const scale = columnScales(sys, x);
  const r = sys.residual(x);
  let norm = 0;
  for (const v of r) norm = Math.max(norm, Math.abs(v));
  const m = sys.eqs.length, n = sys.n;
  const analyse = (at: Float64Array): { rank: number; motions: Float64Array[]; rows: SparseCol[] } => {
    const rows = unitRows(sys.linearize(at).rows, scale);
    const f = qr(m, rowsToCols(rows, n), { tol: RANK_TOL });
    return { rank: f.rank, motions: f.nullspace(), rows };
  };
  let here = analyse(x);
  if (norm < 1e-7 && here.rank < m && here.motions.length > 0) {
    const y = generic(sys, x, scale, here.motions, here.rank);
    if (y !== x) here = analyse(y);
  }

  const freedom = new Map<Id, number>();
  const byOwner = new Map<Id, number[]>();
  sys.vars.forEach((v, i) => { const l = byOwner.get(v.owner); if (l) l.push(i); else byOwner.set(v.owner, [i]); });
  for (const [owner, vs] of byOwner) freedom.set(owner, spread(here.motions, vs));

  const ok = norm < 1e-7;
  // Dependent rows are dependent columns of the transpose. Their null vectors name the group.
  const groups: Id[][] = [];
  if (ok && here.rank < m) {
    const f = qr(n, here.rows, { tol: RANK_TOL });
    const seen = new Set<string>();
    f.nullspace().forEach((z, k) => {
      const lead = sys.eqs[f.dead[k]].cid;
      const ids = [...new Set([lead, ...sys.eqs.filter((_, i) => Math.abs(z[i]) > 1e-6).map((q) => q.cid)])];
      const visible = ids.filter((id) => !id.startsWith('arc:'));
      const key = [...visible].sort().join();
      if (visible.length > 0 && !seen.has(key)) { seen.add(key); groups.push(visible); }
    });
  }
  return {
    ok, norm, unknowns: n, equations: m, rank: here.rank, dof: n - here.rank, freedom, redundant: groups,
    conflict: ok ? [] : minimalConflict(doc, sys, x),
    motions: here.motions,
  };
}

/** Rank of the motions seen through a few unknowns. */
function spread(motions: readonly Float64Array[], vs: readonly number[]): number {
  const cols: SparseCol[] = vs.map(() => ({ idx: [], val: [] }));
  let any = false;
  motions.forEach((z, i) => vs.forEach((v, j) => {
    if (Math.abs(z[v]) > 1e-7) { cols[j].idx.push(i); cols[j].val.push(z[v]); any = true; }
  }));
  return any ? qr(motions.length, cols, { tol: 1e-6, tau: 1 }).rank : 0;
}

/** Whether the sketch can be solved with only these constraints, starting from where it is. */
export function satisfiable(doc: Doc, ids: ReadonlySet<Id>, t: number): boolean {
  const d = cloneDoc(doc);
  const sys = new System(d, ids);
  const start = sys.read(d, t);
  const x = start.slice();
  if (solve(sys, x, {}).ok) return true;
  // A second start, nudged off any symmetric position where the gradient vanishes.
  const y = start.slice();
  for (let i = 0; i < sys.n; i++) y[i] += 0.37 * Math.sin(1 + 7.3 * i);
  return solve(sys, y, {}).ok;
}

/**
 * A set of constraints that cannot hold together although any of them alone could be dropped to mend it.
 * At the least-squares optimum the residual is a left null vector of the Jacobian, so its support is
 * already a certificate of conflict; a deletion filter then makes the set minimal.
 */
function minimalConflict(doc: Doc, sys: System, x0: Float64Array): Id[] {
  const t = x0[sys.n];
  const x = x0.slice();
  levenberg(sys, x, sys.eqs.map((_, i) => i), sys.vars.map((_, i) => i), { scale: columnScales(sys, x), maxIter: 200 });
  const r = sys.residual(x);
  let top = 0;
  for (const v of r) top = Math.max(top, Math.abs(v));
  const order = doc.constraints.filter((c) => !c.driven && !sys.errors.has(c.id)).map((c) => c.id);
  const support = new Set(sys.eqs.filter((_, i) => Math.abs(r[i]) > 1e-5 * top).map((q) => q.cid));
  let set = order.filter((id) => support.has(id));
  if (set.length === 0 || satisfiable(doc, new Set(set), t)) set = order;
  if (satisfiable(doc, new Set(set), t)) return [];
  // Halving first keeps the number of solves low on large sketches.
  for (let size = set.length >> 1; size >= 1; size >>= 1) {
    for (let i = 0; i < set.length && set.length > 1;) {
      const rest = set.filter((_, k) => k < i || k >= i + size);
      if (rest.length < set.length && rest.length > 0 && !satisfiable(doc, new Set(rest), t)) set = rest;
      else i += size;
    }
  }
  return set;
}
