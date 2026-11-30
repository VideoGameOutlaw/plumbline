// A hash-consed expression graph. Every constructor simplifies before it interns,
// so equal subexpressions share one node and reverse-mode adjoints stay small.

export type E = number;

export const OP = {
  CONST: 0, VAR: 1, ADD: 2, SUB: 3, MUL: 4, DIV: 5, NEG: 6, SQRT: 7, SIN: 8, COS: 9,
  ATAN2: 10, EXP: 11, LN: 12, FLOOR: 13, SEL: 14,
} as const;

export class Graph {
  readonly op: number[] = [];
  readonly a: number[] = [];
  readonly b: number[] = [];
  readonly c: number[] = [];
  readonly val: number[] = [];
  private table = new Map<string, E>();
  readonly zero: E;
  readonly one: E;

  constructor() {
    this.zero = this.num(0);
    this.one = this.num(1);
  }

  get size(): number { return this.op.length; }

  private intern(op: number, a: number, b: number, c: number, v: number): E {
    const key = op === OP.CONST ? `#${Object.is(v, -0) ? 0 : v}` : `${op},${a},${b},${c}`;
    const hit = this.table.get(key);
    if (hit !== undefined) return hit;
    const id = this.op.length;
    this.op.push(op); this.a.push(a); this.b.push(b); this.c.push(c); this.val.push(v);
    this.table.set(key, id);
    return id;
  }

  num(v: number): E { return this.intern(OP.CONST, -1, -1, -1, v); }
  variable(i: number): E { return this.intern(OP.VAR, i, -1, -1, 0); }
  isNum(e: E): boolean { return this.op[e] === OP.CONST; }
  isVal(e: E, v: number): boolean { return this.op[e] === OP.CONST && this.val[e] === v; }

  add(a: E, b: E): E {
    if (this.isNum(a) && this.isNum(b)) return this.num(this.val[a] + this.val[b]);
    if (this.isVal(a, 0)) return b;
    if (this.isVal(b, 0)) return a;
    if (this.op[b] === OP.NEG) return this.sub(a, this.a[b]);
    if (this.op[a] === OP.NEG) return this.sub(b, this.a[a]);
    if (a === b) return this.mul(this.num(2), a);
    // Keep constants on the left so that c1 + (c2 + x) folds.
    if (this.isNum(b) || (!this.isNum(a) && a > b)) { const t = a; a = b; b = t; }
    if (this.isNum(a) && this.op[b] === OP.ADD && this.isNum(this.a[b])) {
      return this.add(this.num(this.val[a] + this.val[this.a[b]]), this.b[b]);
    }
    return this.intern(OP.ADD, a, b, -1, 0);
  }

  sub(a: E, b: E): E {
    if (this.isNum(a) && this.isNum(b)) return this.num(this.val[a] - this.val[b]);
    if (this.isVal(b, 0)) return a;
    if (this.isVal(a, 0)) return this.neg(b);
    if (a === b) return this.zero;
    if (this.op[b] === OP.NEG) return this.add(a, this.a[b]);
    if (this.isNum(b)) return this.add(this.num(-this.val[b]), a);
    return this.intern(OP.SUB, a, b, -1, 0);
  }

  neg(a: E): E {
    if (this.isNum(a)) return this.num(-this.val[a]);
    if (this.op[a] === OP.NEG) return this.a[a];
    if (this.op[a] === OP.SUB) return this.sub(this.b[a], this.a[a]);
    return this.intern(OP.NEG, a, -1, -1, 0);
  }

  mul(a: E, b: E): E {
    if (this.isNum(a) && this.isNum(b)) return this.num(this.val[a] * this.val[b]);
    if (this.isVal(a, 0) || this.isVal(b, 0)) return this.zero;
    if (this.isVal(a, 1)) return b;
    if (this.isVal(b, 1)) return a;
    if (this.isVal(a, -1)) return this.neg(b);
    if (this.isVal(b, -1)) return this.neg(a);
    if (this.op[a] === OP.NEG && this.op[b] === OP.NEG) return this.mul(this.a[a], this.a[b]);
    if (this.op[a] === OP.NEG) return this.neg(this.mul(this.a[a], b));
    if (this.op[b] === OP.NEG) return this.neg(this.mul(a, this.a[b]));
    if (this.isNum(b) || (!this.isNum(a) && a > b)) { const t = a; a = b; b = t; }
    if (this.isNum(a) && this.op[b] === OP.MUL && this.isNum(this.a[b])) {
      return this.mul(this.num(this.val[a] * this.val[this.a[b]]), this.b[b]);
    }
    return this.intern(OP.MUL, a, b, -1, 0);
  }

  div(a: E, b: E): E {
    if (this.isNum(a) && this.isNum(b) && this.val[b] !== 0) return this.num(this.val[a] / this.val[b]);
    if (this.isVal(a, 0)) return this.zero;
    if (this.isVal(b, 1)) return a;
    if (a === b) return this.one;
    if (this.isNum(b) && this.val[b] !== 0) return this.mul(this.num(1 / this.val[b]), a);
    if (this.op[a] === OP.NEG) return this.neg(this.div(this.a[a], b));
    if (this.op[b] === OP.NEG) return this.neg(this.div(a, this.a[b]));
    return this.intern(OP.DIV, a, b, -1, 0);
  }

  sqr(a: E): E { return this.mul(a, a); }

  sqrt(a: E): E {
    if (this.isNum(a) && this.val[a] >= 0) return this.num(Math.sqrt(this.val[a]));
    return this.intern(OP.SQRT, a, -1, -1, 0);
  }

  sin(a: E): E {
    if (this.isNum(a)) return this.num(Math.sin(this.val[a]));
    if (this.op[a] === OP.NEG) return this.neg(this.sin(this.a[a]));
    return this.intern(OP.SIN, a, -1, -1, 0);
  }

  cos(a: E): E {
    if (this.isNum(a)) return this.num(Math.cos(this.val[a]));
    if (this.op[a] === OP.NEG) return this.cos(this.a[a]);
    return this.intern(OP.COS, a, -1, -1, 0);
  }

  atan2(y: E, x: E): E {
    if (this.isNum(y) && this.isNum(x)) return this.num(Math.atan2(this.val[y], this.val[x]));
    return this.intern(OP.ATAN2, y, x, -1, 0);
  }

  exp(a: E): E {
    if (this.isNum(a)) return this.num(Math.exp(this.val[a]));
    return this.intern(OP.EXP, a, -1, -1, 0);
  }

  ln(a: E): E {
    if (this.isNum(a)) return this.num(Math.log(this.val[a]));
    return this.intern(OP.LN, a, -1, -1, 0);
  }

  floor(a: E): E {
    if (this.isNum(a)) return this.num(Math.floor(this.val[a]));
    return this.intern(OP.FLOOR, a, -1, -1, 0);
  }

  /** c > 0 ? x : y. The derivative follows the chosen side. */
  sel(c: E, x: E, y: E): E {
    if (this.isNum(c)) return this.val[c] > 0 ? x : y;
    if (x === y) return x;
    return this.intern(OP.SEL, c, x, y, 0);
  }

  abs(a: E): E { return this.sel(a, a, this.neg(a)); }
  min(a: E, b: E): E { return this.sel(this.sub(a, b), b, a); }
  max(a: E, b: E): E { return this.sel(this.sub(a, b), a, b); }
  tan(a: E): E { return this.div(this.sin(a), this.cos(a)); }
  hypot(a: E, b: E): E { return this.sqrt(this.add(this.sqr(a), this.sqr(b))); }

  pow(a: E, b: E): E {
    if (this.isNum(b)) {
      const k = this.val[b];
      if (Number.isInteger(k) && Math.abs(k) <= 16) {
        let r = this.one;
        for (let i = 0; i < Math.abs(k); i++) r = this.mul(r, a);
        return k < 0 ? this.div(this.one, r) : r;
      }
      if (k === 0.5) return this.sqrt(a);
    }
    if (this.isNum(a) && this.isNum(b)) return this.num(Math.pow(this.val[a], this.val[b]));
    return this.exp(this.mul(b, this.ln(a)));
  }

  /** Ids reachable from the roots, ascending. Children always have smaller ids than parents. */
  reach(roots: readonly E[]): E[] {
    const seen = new Set<E>();
    const stack = [...roots];
    while (stack.length > 0) {
      const e = stack.pop() as E;
      if (seen.has(e)) continue;
      seen.add(e);
      const op = this.op[e];
      if (op === OP.CONST || op === OP.VAR) continue;
      stack.push(this.a[e]);
      if (this.b[e] >= 0) stack.push(this.b[e]);
      if (this.c[e] >= 0) stack.push(this.c[e]);
    }
    return [...seen].sort((p, q) => p - q);
  }

  /** Reverse-mode differentiation. Returns d(root)/d(var i) as expressions, zero entries omitted. */
  gradient(root: E): Map<number, E> {
    const order = this.reach([root]);
    const adj = new Map<E, E>([[root, this.one]]);
    const bump = (e: E, v: E): void => {
      if (this.isVal(v, 0)) return;
      const old = adj.get(e);
      adj.set(e, old === undefined ? v : this.add(old, v));
    };
    const out = new Map<number, E>();
    for (let k = order.length - 1; k >= 0; k--) {
      const e = order[k];
      const w = adj.get(e);
      if (w === undefined) continue;
      const a = this.a[e], b = this.b[e], c = this.c[e];
      switch (this.op[e]) {
        case OP.VAR: if (!this.isVal(w, 0)) out.set(a, w); break;
        case OP.ADD: bump(a, w); bump(b, w); break;
        case OP.SUB: bump(a, w); bump(b, this.neg(w)); break;
        case OP.MUL: bump(a, this.mul(w, b)); bump(b, this.mul(w, a)); break;
        case OP.DIV: {
          const q = this.div(w, b);
          bump(a, q);
          bump(b, this.neg(this.mul(q, e)));
          break;
        }
        case OP.NEG: bump(a, this.neg(w)); break;
        case OP.SQRT: bump(a, this.div(this.mul(this.num(0.5), w), e)); break;
        case OP.SIN: bump(a, this.mul(w, this.cos(a))); break;
        case OP.COS: bump(a, this.neg(this.mul(w, this.sin(a)))); break;
        case OP.ATAN2: {
          const q = this.div(w, this.add(this.sqr(a), this.sqr(b)));
          bump(a, this.mul(q, b));
          bump(b, this.neg(this.mul(q, a)));
          break;
        }
        case OP.EXP: bump(a, this.mul(w, e)); break;
        case OP.LN: bump(a, this.div(w, a)); break;
        case OP.SEL:
          bump(b, this.sel(a, w, this.zero));
          bump(c, this.sel(a, this.zero, w));
          break;
        default: break; // constants and floor have zero derivative
      }
    }
    return out;
  }
}
