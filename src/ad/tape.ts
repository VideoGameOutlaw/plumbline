import { OP, type E, type Graph } from './graph.ts';

/** A flattened set of expression roots, evaluated in one pass without allocation. */
export class Tape {
  private readonly op: Uint8Array;
  private readonly a: Int32Array;
  private readonly b: Int32Array;
  private readonly c: Int32Array;
  private readonly w: Float64Array;
  private readonly roots: Int32Array;
  readonly out: Float64Array;

  constructor(g: Graph, roots: readonly E[]) {
    const order = g.reach(roots);
    const at = new Map<E, number>();
    order.forEach((e, i) => at.set(e, i));
    const n = order.length;
    this.op = new Uint8Array(n);
    this.a = new Int32Array(n); this.b = new Int32Array(n); this.c = new Int32Array(n);
    this.w = new Float64Array(n);
    order.forEach((e, i) => {
      const op = g.op[e];
      this.op[i] = op;
      if (op === OP.CONST) this.w[i] = g.val[e];
      else if (op === OP.VAR) this.a[i] = g.a[e];
      else {
        this.a[i] = at.get(g.a[e]) as number;
        this.b[i] = g.b[e] >= 0 ? at.get(g.b[e]) as number : -1;
        this.c[i] = g.c[e] >= 0 ? at.get(g.c[e]) as number : -1;
      }
    });
    this.roots = Int32Array.from(roots, (e) => at.get(e) as number);
    this.out = new Float64Array(roots.length);
  }

  get length(): number { return this.op.length; }

  run(x: ArrayLike<number>): Float64Array {
    const { op, a, b, c, w, roots, out } = this;
    for (let i = 0; i < op.length; i++) {
      const p = a[i], q = b[i];
      switch (op[i]) {
        case OP.VAR: w[i] = x[p]; break;
        case OP.ADD: w[i] = w[p] + w[q]; break;
        case OP.SUB: w[i] = w[p] - w[q]; break;
        case OP.MUL: w[i] = w[p] * w[q]; break;
        case OP.DIV: w[i] = w[q] === 0 ? 0 : w[p] / w[q]; break; // degenerate lengths give a zero row
        case OP.NEG: w[i] = -w[p]; break;
        case OP.SQRT: w[i] = Math.sqrt(Math.max(0, w[p])); break;
        case OP.SIN: w[i] = Math.sin(w[p]); break;
        case OP.COS: w[i] = Math.cos(w[p]); break;
        case OP.ATAN2: w[i] = Math.atan2(w[p], w[q]); break;
        case OP.EXP: w[i] = Math.exp(w[p]); break;
        case OP.LN: w[i] = Math.log(w[p]); break;
        case OP.FLOOR: w[i] = Math.floor(w[p]); break;
        case OP.SEL: w[i] = w[p] > 0 ? w[q] : w[c[i]]; break;
        default: break;
      }
    }
    for (let i = 0; i < roots.length; i++) out[i] = w[roots[i]];
    return out;
  }

  /**
   * Second-order Taylor propagation along x(s) = x0 + x1 s + x2 s^2.
   * Returns the s and s^2 coefficients of every root.
   */
  jet(x0: ArrayLike<number>, x1: ArrayLike<number>, x2: ArrayLike<number>): { d1: Float64Array; d2: Float64Array } {
    const { op, a, b, c, roots } = this;
    const n = op.length;
    const v = new Float64Array(n), d = new Float64Array(n), e = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const p = a[i], q = b[i];
      switch (op[i]) {
        case OP.CONST: v[i] = this.w[i]; break;
        case OP.VAR: v[i] = x0[p]; d[i] = x1[p]; e[i] = x2[p]; break;
        case OP.ADD: v[i] = v[p] + v[q]; d[i] = d[p] + d[q]; e[i] = e[p] + e[q]; break;
        case OP.SUB: v[i] = v[p] - v[q]; d[i] = d[p] - d[q]; e[i] = e[p] - e[q]; break;
        case OP.MUL:
          v[i] = v[p] * v[q];
          d[i] = v[p] * d[q] + d[p] * v[q];
          e[i] = v[p] * e[q] + d[p] * d[q] + e[p] * v[q];
          break;
        case OP.DIV:
          if (v[q] === 0) break;
          v[i] = v[p] / v[q];
          d[i] = (d[p] - v[i] * d[q]) / v[q];
          e[i] = (e[p] - v[i] * e[q] - d[i] * d[q]) / v[q];
          break;
        case OP.NEG: v[i] = -v[p]; d[i] = -d[p]; e[i] = -e[p]; break;
        case OP.SQRT: {
          const s = Math.sqrt(Math.max(0, v[p]));
          v[i] = s;
          if (s > 0) { d[i] = d[p] / (2 * s); e[i] = (e[p] - d[i] * d[i]) / (2 * s); }
          break;
        }
        case OP.SIN: case OP.COS: {
          const s = Math.sin(v[p]), k = Math.cos(v[p]);
          const f0 = op[i] === OP.SIN ? s : k, f1 = op[i] === OP.SIN ? k : -s;
          v[i] = f0; d[i] = f1 * d[p]; e[i] = f1 * e[p] - f0 * d[p] * d[p] / 2;
          break;
        }
        case OP.ATAN2: {
          const D = v[p] * v[p] + v[q] * v[q];
          v[i] = Math.atan2(v[p], v[q]);
          if (D > 0) {
            const N = v[q] * d[p] - v[p] * d[q];
            const D1 = 2 * (v[p] * d[p] + v[q] * d[q]);
            d[i] = N / D;
            e[i] = (2 * (v[q] * e[p] - v[p] * e[q]) / D - N * D1 / (D * D)) / 2;
          }
          break;
        }
        case OP.EXP:
          v[i] = Math.exp(v[p]); d[i] = v[i] * d[p]; e[i] = v[i] * (e[p] + d[p] * d[p] / 2);
          break;
        case OP.LN:
          v[i] = Math.log(v[p]); d[i] = d[p] / v[p]; e[i] = e[p] / v[p] - d[i] * d[i] / 2;
          break;
        case OP.FLOOR: v[i] = Math.floor(v[p]); break;
        case OP.SEL: { const k = v[p] > 0 ? q : c[i]; v[i] = v[k]; d[i] = d[k]; e[i] = e[k]; break; }
        default: break;
      }
    }
    const d1 = new Float64Array(roots.length), d2 = new Float64Array(roots.length);
    for (let i = 0; i < roots.length; i++) { d1[i] = d[roots[i]]; d2[i] = e[roots[i]]; }
    return { d1, d2 };
  }
}
