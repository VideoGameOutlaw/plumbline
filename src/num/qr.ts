// Rank-revealing sparse QR by right-looking Householder reflections.
// Columns stay sparse. Among the columns whose remaining norm is within `tau` of the
// largest, the sparsest is taken as pivot; a column whose remaining norm falls under
// `tol` times the largest original norm is numerically dependent.

export interface SparseCol { idx: number[]; val: number[] }

export interface QR {
  rank: number;
  /** pivot order of the independent columns */
  live: number[];
  /** columns found dependent on the live ones */
  dead: number[];
  /** |R(k,k)| in pivot order */
  diag: Float64Array;
  /** solves min |A x - b| with dependent unknowns set to zero (needs a rhs) */
  solve: () => Float64Array;
  /** for every dead column, a vector z with A z = 0 and z[dead] = 1 */
  nullspace: () => Float64Array[];
  nnzR: number;
}

export function qr(m: number, cols: readonly SparseCol[], opt: { tau?: number; tol?: number; rhs?: Float64Array } = {}): QR {
  const n = cols.length;
  const tau = opt.tau ?? 0.1, tol = opt.tol ?? 1e-9;
  const idx = cols.map((c) => c.idx.slice());
  const val = cols.map((c) => c.val.slice());
  const norm = new Float64Array(n);
  let big = 0;
  for (let j = 0; j < n; j++) {
    let s = 0;
    for (const v of val[j]) s += v * v;
    norm[j] = Math.sqrt(s);
    big = Math.max(big, norm[j]);
  }
  const rhs = opt.rhs ? opt.rhs.slice() : new Float64Array(m);
  const rIdx: number[][] = cols.map(() => []);
  const rVal: number[][] = cols.map(() => []);
  const diagOf = new Float64Array(n);
  const c: number[] = [];
  const live: number[] = [];
  const open = new Set<number>();
  for (let j = 0; j < n; j++) open.add(j);
  const dead: number[] = [];
  const work = new Float64Array(m);
  const mark = new Int32Array(m);

  while (open.size > 0 && live.length < m) {
    let top = 0;
    for (const j of open) {
      if (norm[j] <= tol * big || norm[j] === 0) { open.delete(j); dead.push(j); continue; }
      if (norm[j] > top) top = norm[j];
    }
    if (open.size === 0) break;
    let p = -1, best = Infinity;
    for (const j of open) {
      if (norm[j] < tau * top) continue;
      const score = idx[j].length;
      if (score < best || (score === best && norm[j] > norm[p])) { best = score; p = j; }
    }
    open.delete(p);
    const k = live.length;
    live.push(p);
    const vi = idx[p], vv = val[p];
    let at = 0;
    for (let q = 1; q < vv.length; q++) if (Math.abs(vv[q]) > Math.abs(vv[at])) at = q;
    const row = vi[at];
    const alpha = vv[at] > 0 ? -norm[p] : norm[p];
    // v = a - alpha e_row, beta = 2 / (v.v) = 1 / (alpha (alpha - a_row))
    const beta = 1 / (alpha * (alpha - vv[at]));
    vv[at] -= alpha;
    diagOf[p] = alpha;
    for (let q = 0; q < vi.length; q++) work[vi[q]] = vv[q];
    for (const j of open) {
      const xi = idx[j], xv = val[j];
      let dot = 0;
      for (let q = 0; q < xi.length; q++) dot += work[xi[q]] * xv[q];
      if (dot === 0) {
        const z = xi.indexOf(row);
        if (z < 0) continue;
      } else {
        const f = -beta * dot;
        for (let q = 0; q < xi.length; q++) mark[xi[q]] = q + 1;
        for (let q = 0; q < vi.length; q++) {
          const r = vi[q];
          if (mark[r] > 0) xv[mark[r] - 1] += f * vv[q];
          else { xi.push(r); xv.push(f * vv[q]); mark[r] = xi.length; }
        }
        for (const r of xi) mark[r] = 0;
      }
      let s = 0;
      for (let q = 0; q < xi.length; q++) {
        if (xi[q] === row) {
          rIdx[j].push(k); rVal[j].push(xv[q]);
          const last = xi.length - 1;
          xi[q] = xi[last]; xv[q] = xv[last];
          xi.pop(); xv.pop();
          q--;
        } else s += xv[q] * xv[q];
      }
      norm[j] = Math.sqrt(s);
    }
    let dot = 0;
    for (let q = 0; q < vi.length; q++) dot += vv[q] * rhs[vi[q]];
    const f = -beta * dot;
    for (let q = 0; q < vi.length; q++) { rhs[vi[q]] += f * vv[q]; work[vi[q]] = 0; }
    c.push(rhs[row]);
    rhs[row] = 0;
  }
  for (const j of open) dead.push(j);
  const rank = live.length;
  const diag = Float64Array.from(live, (j) => Math.abs(diagOf[j]));
  let nnzR = rank;
  for (const r of rIdx) nnzR += r.length;

  /** Back substitution with R, whose columns are stored per original column. */
  const back = (y: Float64Array): Float64Array => {
    const x = new Float64Array(n);
    for (let k = rank - 1; k >= 0; k--) {
      const j = live[k];
      const z = y[k] / diagOf[j];
      x[j] = z;
      if (z === 0) continue;
      const ri = rIdx[j], rv = rVal[j];
      for (let q = 0; q < ri.length; q++) y[ri[q]] -= z * rv[q];
    }
    return x;
  };

  return {
    rank, live, dead, diag, nnzR,
    solve: () => back(Float64Array.from(c)),
    nullspace: () => dead.map((d) => {
      const y = new Float64Array(rank);
      const ri = rIdx[d], rv = rVal[d];
      for (let q = 0; q < ri.length; q++) y[ri[q]] = -rv[q];
      const x = back(y);
      x[d] = 1;
      return x;
    }),
  };
}

/** Transposes a list of sparse rows into sparse columns. */
export function rowsToCols(rows: readonly SparseCol[], n: number): SparseCol[] {
  const out: SparseCol[] = [];
  for (let j = 0; j < n; j++) out.push({ idx: [], val: [] });
  rows.forEach((r, i) => {
    for (let q = 0; q < r.idx.length; q++) {
      if (r.val[q] === 0) continue;
      out[r.idx[q]].idx.push(i);
      out[r.idx[q]].val.push(r.val[q]);
    }
  });
  return out;
}
