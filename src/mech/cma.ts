// CMA-ES (Hansen): rank-one and rank-mu covariance adaptation with cumulative step-size control.

function gaussian(rand: () => number): () => number {
  return () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
}

/** Eigen decomposition of a symmetric matrix by cyclic Jacobi rotations. Columns of V are the vectors. */
export function jacobiEigen(A: readonly number[][]): { values: number[]; V: number[][] } {
  const n = A.length, M = A.map((r) => r.slice());
  const V: number[][] = M.map((_, i) => M.map((__, j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = 0, diag = 0;
    for (let i = 0; i < n; i++) { diag += M[i][i] ** 2; for (let j = 0; j < i; j++) off += M[i][j] ** 2; }
    if (off <= 1e-28 * diag) break;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
      if (M[p][q] === 0) continue;
      const th = (M[q][q] - M[p][p]) / (2 * M[p][q]);
      const t = (th >= 0 ? 1 : -1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < n; k++) { const a = M[k][p], b = M[k][q]; M[k][p] = c * a - s * b; M[k][q] = s * a + c * b; }
      for (let k = 0; k < n; k++) { const a = M[p][k], b = M[q][k]; M[p][k] = c * a - s * b; M[q][k] = s * a + c * b; }
      for (let k = 0; k < n; k++) { const a = V[k][p], b = V[k][q]; V[k][p] = c * a - s * b; V[k][q] = s * a + c * b; }
    }
  }
  return { values: M.map((r, i) => r[i]), V };
}

export interface CmaResult { x: number[]; f: number; evals: number }

export function cma(
  f: (x: number[]) => number, x0: readonly number[], sigma0: number, rand: () => number,
  opt: { maxEvals?: number; target?: number; lambda?: number; report?: (best: CmaResult) => void } = {},
): CmaResult {
  const n = x0.length, gauss = gaussian(rand);
  const lambda = opt.lambda ?? 4 + Math.floor(3 * Math.log(n)), mu = lambda >> 1;
  const raw = Array.from({ length: mu }, (_, i) => Math.log((lambda + 1) / 2) - Math.log(i + 1));
  const total = raw.reduce((a, b) => a + b, 0), w = raw.map((q) => q / total);
  const mueff = 1 / w.reduce((a, b) => a + b * b, 0);
  const cs = (mueff + 2) / (n + mueff + 5), ds = 1 + 2 * Math.max(0, Math.sqrt((mueff - 1) / (n + 1)) - 1) + cs;
  const cc = (4 + mueff / n) / (n + 4 + 2 * mueff / n), c1 = 2 / ((n + 1.3) ** 2 + mueff);
  const cmu = Math.min(1 - c1, 2 * (mueff - 2 + 1 / mueff) / ((n + 2) ** 2 + mueff));
  const chi = Math.sqrt(n) * (1 - 1 / (4 * n) + 1 / (21 * n * n));
  let mean = [...x0], sigma = sigma0, pc = mean.map(() => 0), ps = mean.map(() => 0);
  let C: number[][] = mean.map((_, i) => mean.map((__, j) => (i === j ? 1 : 0)));
  const best: CmaResult = { x: [...x0], f: f([...x0]), evals: 1 };
  for (let gen = 1; best.evals < (opt.maxEvals ?? 4000) && best.f > (opt.target ?? -Infinity); gen++) {
    const { values, V } = jacobiEigen(C);
    const D = values.map((q) => Math.sqrt(Math.max(1e-30, q)));
    const pop = Array.from({ length: lambda }, () => {
      const z = mean.map(gauss);
      const y = mean.map((_, i) => V[i].reduce((s, v, k) => s + v * D[k] * z[k], 0));
      const x = mean.map((m, i) => m + sigma * y[i]);
      return { x, y, f: f(x) };
    });
    best.evals += lambda;
    pop.sort((a, b) => a.f - b.f);
    if (pop[0].f < best.f) { best.f = pop[0].f; best.x = pop[0].x; }
    const yw = mean.map((_, i) => w.reduce((s, q, k) => s + q * pop[k].y[i], 0));
    mean = mean.map((m, i) => m + sigma * yw[i]);
    // C^(-1/2) yw
    const proj = D.map((d, k) => V.reduce((s, row, i) => s + row[k] * yw[i], 0) / d);
    const inv = mean.map((_, i) => V[i].reduce((s, v, k) => s + v * proj[k], 0));
    ps = ps.map((p, i) => (1 - cs) * p + Math.sqrt(cs * (2 - cs) * mueff) * inv[i]);
    const len = Math.hypot(...ps);
    const hs = len / Math.sqrt(1 - (1 - cs) ** (2 * gen)) < (1.4 + 2 / (n + 1)) * chi ? 1 : 0;
    pc = pc.map((p, i) => (1 - cc) * p + hs * Math.sqrt(cc * (2 - cc) * mueff) * yw[i]);
    C = C.map((row, i) => row.map((c, j) => (1 - c1 - cmu) * c + c1 * (pc[i] * pc[j] + (1 - hs) * cc * (2 - cc) * c)
      + cmu * w.reduce((s, q, k) => s + q * pop[k].y[i] * pop[k].y[j], 0)));
    sigma *= Math.exp(cs / ds * (len / chi - 1));
    if (gen % 20 === 0) opt.report?.(best);
    if (!(sigma > 1e-14) || sigma > 1e8 || sigma * Math.max(...D) < 1e-12) break;
  }
  return best;
}
