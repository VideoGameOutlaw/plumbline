import type { E, Graph } from '../ad/graph.ts';
import type { Param } from './types.ts';

// A small arithmetic language for dimensions. Lengths are plain numbers, angles and
// trigonometric arguments are degrees. The parser writes straight into the expression graph.

export class ExprError extends Error {}

const RAD = Math.PI / 180;
const NAME = /^[A-Za-z_][A-Za-z0-9_]*/;
const NUMBER = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/;

export function parseExpr(g: Graph, text: string, lookup: (name: string) => E): E {
  let s = text;
  const skip = (): void => { s = s.replace(/^\s+/, ''); };
  const eat = (c: string): boolean => {
    skip();
    if (!s.startsWith(c)) return false;
    s = s.slice(c.length);
    return true;
  };
  const need = (c: string): void => { if (!eat(c)) throw new ExprError(`expected "${c}" in "${text}"`); };

  const call = (name: string, args: E[]): E => {
    const arity = (k: number): void => { if (args.length !== k) throw new ExprError(`${name} takes ${k} argument${k > 1 ? 's' : ''}`); };
    const deg = (e: E): E => g.mul(g.num(RAD), e);
    const inv = (e: E): E => g.mul(g.num(1 / RAD), e);
    switch (name) {
      case 'sin': arity(1); return g.sin(deg(args[0]));
      case 'cos': arity(1); return g.cos(deg(args[0]));
      case 'tan': arity(1); return g.tan(deg(args[0]));
      case 'asin': arity(1); return inv(g.atan2(args[0], g.sqrt(g.sub(g.one, g.sqr(args[0])))));
      case 'acos': arity(1); return inv(g.atan2(g.sqrt(g.sub(g.one, g.sqr(args[0]))), args[0]));
      case 'atan2': arity(2); return inv(g.atan2(args[0], args[1]));
      case 'sqrt': arity(1); return g.sqrt(args[0]);
      case 'abs': arity(1); return g.abs(args[0]);
      case 'exp': arity(1); return g.exp(args[0]);
      case 'ln': arity(1); return g.ln(args[0]);
      case 'floor': arity(1); return g.floor(args[0]);
      case 'min': arity(2); return g.min(args[0], args[1]);
      case 'max': arity(2); return g.max(args[0], args[1]);
      case 'mod': arity(2); return g.sub(args[0], g.mul(args[1], g.floor(g.div(args[0], args[1]))));
      case 'if': arity(3); return g.sel(args[0], args[1], args[2]);
      default: throw new ExprError(`unknown function "${name}"`);
    }
  };

  const atom = (): E => {
    skip();
    const num = NUMBER.exec(s);
    if (num) { s = s.slice(num[0].length); return g.num(Number(num[0])); }
    const id = NAME.exec(s);
    if (id) {
      s = s.slice(id[0].length);
      if (eat('(')) {
        const args: E[] = [];
        if (!eat(')')) {
          do args.push(sum()); while (eat(','));
          need(')');
        }
        return call(id[0], args);
      }
      return id[0] === 'pi' ? g.num(Math.PI) : lookup(id[0]);
    }
    if (eat('(')) { const e = sum(); need(')'); return e; }
    throw new ExprError(s === '' ? `"${text}" ends early` : `unexpected "${s[0]}" in "${text}"`);
  };
  const unary = (): E => {
    if (eat('-')) return g.neg(unary());
    if (eat('+')) return unary();
    const base = atom();
    return eat('^') ? g.pow(base, unary()) : base;
  };
  const product = (): E => {
    let e = unary();
    for (;;) {
      if (eat('*')) e = g.mul(e, unary());
      else if (eat('/')) e = g.div(e, unary());
      else return e;
    }
  };
  const sum = (): E => {
    let e = product();
    for (;;) {
      if (eat('+')) e = g.add(e, product());
      else if (eat('-')) e = g.sub(e, product());
      else return e;
    }
  };
  const e = sum();
  skip();
  if (s !== '') throw new ExprError(`unexpected "${s[0]}" in "${text}"`);
  return e;
}

/** Resolves parameter names lazily, refusing cycles. `t` is the time variable. */
export function scope(g: Graph, params: readonly Param[], time: E): (name: string) => E {
  const done = new Map<string, E>();
  const open = new Set<string>();
  const find = (name: string): E => {
    if (name === 't') return time;
    const hit = done.get(name);
    if (hit !== undefined) return hit;
    const p = params.find((q) => q.name === name);
    if (!p) throw new ExprError(`no parameter named "${name}"`);
    if (open.has(name)) throw new ExprError(`"${name}" depends on itself`);
    open.add(name);
    const e = parseExpr(g, p.expr, find);
    open.delete(name);
    done.set(name, e);
    return e;
  };
  return find;
}
