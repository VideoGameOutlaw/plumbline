// Structural analysis of a constraint system: which equation may determine which unknown.

/** Hopcroft-Karp maximum matching. adj[e] lists the variables of equation e. */
export function matching(adj: readonly number[][], nVars: number): { eq: Int32Array; va: Int32Array; size: number } {
  const nE = adj.length;
  const eq = new Int32Array(nE).fill(-1), va = new Int32Array(nVars).fill(-1);
  const dist = new Int32Array(nE);
  let size = 0;
  const bfs = (): boolean => {
    const queue: number[] = [];
    for (let e = 0; e < nE; e++) if (eq[e] < 0) { dist[e] = 0; queue.push(e); } else dist[e] = -1;
    let found = false;
    for (let h = 0; h < queue.length; h++) {
      for (const v of adj[queue[h]]) {
        const f = va[v];
        if (f < 0) found = true;
        else if (dist[f] < 0) { dist[f] = dist[queue[h]] + 1; queue.push(f); }
      }
    }
    return found;
  };
  const dfs = (e: number): boolean => {
    for (const v of adj[e]) {
      const f = va[v];
      if (f < 0 || (dist[f] === dist[e] + 1 && dfs(f))) { eq[e] = v; va[v] = e; return true; }
    }
    dist[e] = -1;
    return false;
  };
  while (bfs()) for (let e = 0; e < nE; e++) if (eq[e] < 0 && dfs(e)) size++;
  return { eq, va, size };
}

export interface Decomposition {
  /** structurally over-determined part */
  over: { eqs: number[]; vars: number[] };
  /** square blocks in an order in which they can be solved one after another */
  square: { eqs: number[]; vars: number[] }[];
  /** structurally under-determined part */
  under: { eqs: number[]; vars: number[] };
}

/** Dulmage-Mendelsohn decomposition; the square part is split into strongly connected blocks. */
export function dulmageMendelsohn(adj: readonly number[][], nVars: number): Decomposition {
  const nE = adj.length;
  const m = matching(adj, nVars);
  const radj: number[][] = Array.from({ length: nVars }, () => []);
  adj.forEach((vs, e) => { for (const v of vs) radj[v].push(e); });

  // Over: reached from unmatched equations by alternating paths.
  const inOverE = new Uint8Array(nE), inOverV = new Uint8Array(nVars);
  let stack: number[] = [];
  for (let e = 0; e < nE; e++) if (m.eq[e] < 0) { inOverE[e] = 1; stack.push(e); }
  while (stack.length > 0) {
    const e = stack.pop() as number;
    for (const v of adj[e]) {
      if (inOverV[v]) continue;
      inOverV[v] = 1;
      const f = m.va[v];
      if (f >= 0 && !inOverE[f]) { inOverE[f] = 1; stack.push(f); }
    }
  }
  // Under: reached from unmatched variables.
  const inUnderE = new Uint8Array(nE), inUnderV = new Uint8Array(nVars);
  stack = [];
  for (let v = 0; v < nVars; v++) if (m.va[v] < 0) { inUnderV[v] = 1; stack.push(v); }
  while (stack.length > 0) {
    const v = stack.pop() as number;
    for (const e of radj[v]) {
      if (inUnderE[e]) continue;
      inUnderE[e] = 1;
      const w = m.eq[e];
      if (w >= 0 && !inUnderV[w]) { inUnderV[w] = 1; stack.push(w); }
    }
  }
  const pick = (n: number, f: (i: number) => boolean): number[] => Array.from({ length: n }, (_, i) => i).filter(f);
  const over = { eqs: pick(nE, (e) => inOverE[e] === 1), vars: pick(nVars, (v) => inOverV[v] === 1) };
  const under = { eqs: pick(nE, (e) => inUnderE[e] === 1), vars: pick(nVars, (v) => inUnderV[v] === 1) };
  const rest = pick(nE, (e) => !inOverE[e] && !inUnderE[e]);

  // Tarjan on the equations of the square part: e depends on the equation matched to each of its variables.
  const isRest = new Uint8Array(nE);
  for (const e of rest) isRest[e] = 1;
  const index = new Int32Array(nE).fill(-1), low = new Int32Array(nE), on = new Uint8Array(nE);
  const path: number[] = [];
  const square: Decomposition['square'] = [];
  let counter = 0;
  const visit = (e: number): void => {
    index[e] = low[e] = counter++;
    path.push(e); on[e] = 1;
    for (const v of adj[e]) {
      const f = m.va[v];
      if (f < 0 || f === e || !isRest[f]) continue;
      if (index[f] < 0) { visit(f); low[e] = Math.min(low[e], low[f]); }
      else if (on[f]) low[e] = Math.min(low[e], index[f]);
    }
    if (low[e] === index[e]) {
      const eqs: number[] = [];
      for (;;) {
        const f = path.pop() as number;
        on[f] = 0;
        eqs.push(f);
        if (f === e) break;
      }
      square.push({ eqs, vars: eqs.map((f) => m.eq[f]) });
    }
  };
  for (const e of rest) if (index[e] < 0) visit(e);
  return { over, square, under };
}

/** Connected components of the equation/variable graph. Variables in no equation are left out. */
export function components(adj: readonly number[][], nVars: number): { eqs: number[]; vars: number[] }[] {
  const comp = new Int32Array(nVars).fill(-1);
  const radj: number[][] = Array.from({ length: nVars }, () => []);
  adj.forEach((vs, e) => { for (const v of vs) radj[v].push(e); });
  const doneE = new Uint8Array(adj.length);
  const out: { eqs: number[]; vars: number[] }[] = [];
  for (let e0 = 0; e0 < adj.length; e0++) {
    if (doneE[e0]) continue;
    const eqs: number[] = [], vars: number[] = [];
    const stack = [e0];
    doneE[e0] = 1;
    while (stack.length > 0) {
      const e = stack.pop() as number;
      eqs.push(e);
      for (const v of adj[e]) {
        if (comp[v] >= 0) continue;
        comp[v] = out.length;
        vars.push(v);
        for (const f of radj[v]) if (!doneE[f]) { doneE[f] = 1; stack.push(f); }
      }
    }
    out.push({ eqs, vars });
  }
  return out;
}
