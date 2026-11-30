import { readShape } from '../io/json.ts';
import { moments, type Region } from '../geom/seg.ts';
import { mergePoints } from '../model/edit.ts';
import { nextId, removeFrom, DIMENSIONS, type Constraint, type Feature, type Id, type SplineEnt } from '../model/types.ts';
import { evalParams } from '../solve/system.ts';
import { plan } from '../solve/newton.ts';
import type { Desk } from './desk.ts';
import { dimText } from './dims.ts';
import { markSvg } from './glyphs.ts';
import { nameOf, offers } from './offer.ts';
import type { Store } from './store.ts';

type Child = Node | string | false | undefined;
type Props = { [k: string]: string | boolean | ((e: Event) => void) | undefined };

/** Minimal element builder. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (typeof v === 'function') el.addEventListener(k, v);
    else if (typeof v === 'string') el.setAttribute(k, v);
    else if (v === true) el.setAttribute(k, '');
  }
  for (const c of kids) if (c !== undefined && c !== false) el.append(c);
  return el;
}

function icon(svg: string): Node { const t = document.createElement('template'); t.innerHTML = svg; return t.content; }

const fmt = (v: number, d = 2): string => v.toFixed(d).replace(/\.?0+$/, '').replace('-', '−');
const n = (k: number, one: string, many = `${one}s`): string => `${k} ${k === 1 ? one : many}`;

export class Panel {
  private tab: 'constraints' | 'parameters' | 'features' = 'constraints';
  private readonly root: HTMLElement;
  private readonly store: Store;
  private readonly desk: Desk;
  private key = '';

  constructor(root: HTMLElement, store: Store, desk: Desk) {
    this.root = root; this.store = store; this.desk = desk;
  }

  /** Rebuilds the notes unless someone is typing in them or nothing they show has changed. */
  render(force = false): void {
    if (!force && this.root.contains(document.activeElement) && document.activeElement instanceof HTMLInputElement) return;
    const st = this.store;
    const key = JSON.stringify([st.doc.constraints, st.doc.params, st.doc.features, st.doc.entities.length, [...st.sel], this.tab === 'parameters' && !st.playing ? st.t : 0, st.diag.dof, st.diag.ok, st.diag.conflict, this.tab, this.desk.face?.ids, st.sys.animated ? 0 : st.x.reduce((a, b) => a + b, 0)]);
    if (!force && key === this.key) return;
    this.key = key;
    const top = this.root.scrollTop;
    this.root.replaceChildren(...[this.title(), this.trouble(), this.selection(), ...this.lists()].filter((e): e is HTMLElement => e !== undefined));
    this.root.scrollTop = top;
  }

  private title(): HTMLElement {
    const st = this.store, d = st.diag;
    const pl = plan(st.sys), blocks = pl.reduce((s, p) => s + p.blocks.length, 0);
    const word = !d.ok ? 'In conflict' : d.dof === 0 ? (st.sys.animated ? 'Driven mechanism' : 'Fully determined') : `${n(d.dof, 'freedom')} left`;
    return h('div', { class: 'block' },
      h('div', { class: 'wide' }, h('strong', { class: !d.ok ? 'bad' : d.dof > 0 ? 'free' : '' }, word), h('p', {}, st.doc.notes ?? '')),
      h('div', {}, h('small', {}, 'Freedom'), h('b', { class: d.ok && d.dof > 0 ? 'free' : '' }, d.ok ? String(d.dof) : '–')),
      h('div', {}, h('small', {}, 'Unknowns'), h('b', {}, String(d.unknowns))),
      h('div', {}, h('small', {}, 'Blocks'), h('b', {}, String(blocks))));
  }

  private light(ids: readonly Id[]): Props {
    return {
      pointerenter: () => { this.store.lit = new Set(ids); this.desk.redraw(); },
      pointerleave: () => { this.store.lit = new Set(); this.desk.redraw(); },
    };
  }

  private value(c: Constraint): string {
    if (!DIMENSIONS.has(c.type)) return '';
    if (this.store.sys.errors.has(c.id)) return '?';
    if (c.type === 'motor' && c.value !== undefined) return c.value;
    const st = this.store;
    const v = (!c.driven && !st.diag.ok ? st.sys.wanted(st.x).get(c.id) : undefined) ?? st.sys.measure(st.x).get(c.id) ?? 0;
    return dimText(st, c, v);
  }

  private row(c: Constraint): HTMLElement {
    const st = this.store, bad = st.diag.conflict.includes(c.id) || st.sys.errors.has(c.id);
    return h('div', { class: `row${st.sel.has(c.id) ? ' on' : ''}${bad ? ' bad' : ''}`, ...this.light([c.id, ...c.refs]) },
      h('button', { class: 'name', click: () => { st.sel.clear(); st.sel.add(c.id); st.emit(); }, dblclick: () => { if (DIMENSIONS.has(c.type)) this.desk.onEdit(c.id); } },
        icon(markSvg(c.type)), h('span', {}, `${nameOf(c.type)} ${c.refs.join(' ')}`)),
      h('button', { class: `val${c.driven ? ' soft' : ''}`, title: 'Edit', click: () => this.desk.onEdit(c.id) }, this.value(c)),
      h('button', { class: 'x', 'aria-label': `Remove ${nameOf(c.type)}`, click: () => st.commit((d) => removeFrom(d, new Set([c.id]))) }, '×'));
  }

  private trouble(): HTMLElement | undefined {
    const st = this.store, d = st.diag, find = (id: Id): Constraint | undefined => st.doc.constraints.find((c) => c.id === id);
    if (!d.ok) {
      const list = d.conflict.map(find).filter((c): c is Constraint => c !== undefined);
      if (list.length === 0) return h('section', {}, h('h2', { class: 'bad' }, 'Not solved'), h('p', {}, `The solver stopped with a residual of ${d.norm.toExponential(1)}. Undo, or move points nearer to what is asked.`));
      const dims = list.filter((c) => DIMENSIONS.has(c.type)).map((c) => this.value(c));
      return h('section', {}, h('h2', { class: 'bad' }, `${n(list.length, 'constraint')} cannot hold together`),
        h('p', {}, `This set is minimal: drop any one of them and the other ${list.length - 1} agree.${dims.length > 1 ? ` The sizes at odds are ${dims.slice(0, -1).join(', ')} and ${dims[dims.length - 1]}.` : ''}`),
        ...list.map((c) => this.row(c)));
    }
    if (d.redundant.length > 0) {
      const g = d.redundant[0];
      return h('section', {}, h('h2', { class: 'bad' }, n(d.redundant.length, 'redundant constraint')),
        h('p', {}, 'These say the same thing more than once. They agree, but one of them could go.'),
        ...g.map(find).filter((c): c is Constraint => c !== undefined).map((c) => this.row(c)));
    }
    return undefined;
  }

  private region(r: Region): HTMLElement {
    const m = moments(r);
    const p = (k: string, v: string): Node[] => [h('dt', {}, k), h('dd', {}, v)];
    return h('dl', { class: 'props' }, ...p('Area', `${fmt(m.area)} mm²`), ...p('Perimeter', `${fmt(m.perimeter)} mm`),
      ...p('Centroid', `${fmt(m.cx)}, ${fmt(m.cy)}`), ...p('Ix', `${fmt(m.ixx, 0)} mm⁴`), ...p('Iy', `${fmt(m.iyy, 0)} mm⁴`), ...p('Ixy', `${fmt(m.ixy, 0)} mm⁴`));
  }

  private selection(): HTMLElement | undefined {
    const st = this.store, desk = this.desk;
    if (desk.face) {
      const f = desk.face;
      return h('section', {}, h('h2', {}, 'Enclosed area'), this.region(f.region),
        h('div', { class: 'acts' }, h('button', { click: () => {
          this.tab = 'features';
          st.commit((d) => { d.features.push({ id: nextId(d, 'f'), name: 'Profile', op: 'profile', inputs: f.ids }); });
        } }, 'Make a part of it')));
    }
    const es = st.doc.entities.filter((e) => st.sel.has(e.id)), c = st.doc.constraints.find((q) => st.sel.has(q.id));
    if (es.length === 0 && !c) return undefined;
    if (c && es.length === 0) {
      const dim = DIMENSIONS.has(c.type);
      return h('section', {}, h('h2', {}, nameOf(c.type)), this.row(c), h('div', { class: 'acts' },
        dim && h('button', { click: () => desk.onEdit(c.id) }, 'Edit value'),
        dim && c.type !== 'motor' && h('button', { click: () => st.commit((d) => {
          const q = d.constraints.find((w) => w.id === c.id);
          if (!q) return;
          if (q.driven) { delete q.driven; q.value = String(Number((st.sys.measure(st.x).get(c.id) ?? 0).toFixed(4))); } else { q.driven = true; delete q.value; }
        }) }, c.driven ? 'Make it drive' : 'Only measure')));
    }
    const list = offers(st.doc, st.sel), e = es[0];
    const host = es.length === 1 ? st.doc.entities.find((q): q is SplineEnt => q.type === 'spline' && q.pts.includes(e.id)) : undefined;
    const points = es.every((q) => q.type === 'point'), curves = es.every((q) => q.type !== 'point' && q.type !== 'body');
    return h('section', {}, h('h2', {}, es.length === 1 ? `${e.type[0].toUpperCase()}${e.type.slice(1)} ${e.id}` : `${es.length} selected`),
      h('div', { class: 'offer' }, ...list.map((o) => h('button', { click: () => desk.impose(o) }, icon(markSvg(o.type)), o.label))),
      ...(e.type === 'body' && es.length === 1 ? Object.entries(e.shape).filter((q): q is [string, number] => typeof q[1] === 'number').map(([k, v]) =>
        h('div', { class: 'row' }, h('span', { class: 'name' }, k[0].toUpperCase() + k.slice(1)), this.input('n', String(v), k, (t) => {
          st.commit((d) => { const q = d.entities.find((w) => w.id === e.id); if (q?.type === 'body') q.shape = readShape({ ...q.shape, [k]: Number(t) }); });
          this.render(true);
        }))) : []),
      host && h('div', { class: 'row' }, h('span', { class: 'name' }, `Weight on ${host.id}`), this.input('n', String(host.weights?.[host.pts.indexOf(e.id)] ?? 1), 'Weight', (t) => {
        const w = Number(t), i = host.pts.indexOf(e.id);
        if (!(w > 0) || w > 1e4) { st.say('A weight is a positive number'); this.render(true); return; }
        st.commit((d) => { const q = d.entities.find((k) => k.id === host.id); if (q?.type === 'spline') { q.weights ??= q.pts.map(() => 1); q.weights[i] = w; } });
        this.render(true);
      })),
      h('div', { class: 'acts' },
        points && h('button', { click: () => desk.toggleFixed() }, e.type === 'point' && e.fixed ? 'Release' : 'Ground'),
        points && es.length === 2 && h('button', { click: () => st.commit((d) => mergePoints(d, es[0].id, es[1].id)) }, 'Join into one'),
        points && st.sys.animated && h('button', { click: () => desk.toggleTrace() }, st.doc.traces.includes(e.id) ? 'Stop tracing' : 'Trace path'),
        curves && h('button', { click: () => desk.flipConstruction() }, 'construction' in e && e.construction ? 'Make outline' : 'Make construction'),
        h('button', { click: () => desk.erase() }, 'Erase')));
  }

  private lists(): HTMLElement[] {
    const st = this.store, d = st.doc;
    const tab = (id: Panel['tab'], text: string): HTMLElement => h('button', { role: 'tab', 'aria-selected': String(this.tab === id), click: () => { this.tab = id; this.render(true); } }, text);
    const body = h('div', { class: 'list' });
    if (this.tab === 'constraints') {
      if (d.constraints.length === 0) body.append(h('p', {}, 'Select curves or points to see what can be imposed on them.'));
      const order = [...d.constraints].sort((a, b) => Number(DIMENSIONS.has(b.type)) - Number(DIMENSIONS.has(a.type)));
      for (const c of order) body.append(this.row(c));
    } else if (this.tab === 'parameters') this.parameters(body);
    else this.features(body);
    return [h('div', { class: 'tabs', role: 'tablist' }, tab('constraints', `Constraints ${d.constraints.length}`), tab('parameters', 'Parameters'), tab('features', 'Features')), body];
  }

  private parameters(body: HTMLElement): void {
    const st = this.store, vals = evalParams(st.doc, st.t);
    st.doc.params.forEach((p, i) => {
      const v = vals.get(p.name);
      const change = (f: (q: { name: string; expr: string }) => void): void => { st.commit((d) => f(d.params[i]), 'track'); this.render(true); };
      body.append(h('div', { class: 'row' },
        this.input('n', p.name, 'Name', (t) => {
          if (!/^[A-Za-z_]\w*$/.test(t) || t === 't' || t === 'pi' || st.doc.params.some((q, k) => k !== i && q.name === t)) { st.say('A name is letters and digits, not taken and not t or pi'); this.render(true); return; }
          const old = p.name, swap = new RegExp(`\\b${old}\\b`, 'g');
          st.commit((d) => {
            d.params[i].name = t;
            for (const q of d.params) q.expr = q.expr.replace(swap, t);
            for (const c of d.constraints) if (c.value !== undefined) c.value = c.value.replace(swap, t);
            for (const f of d.features) { if (f.value) f.value = f.value.replace(swap, t); if (f.count) f.count = f.count.replace(swap, t); }
          });
          this.render(true);
        }),
        this.input('e', p.expr, `Expression of ${p.name}`, (t) => change((q) => { q.expr = t; })),
        h('span', { class: `val${typeof v === 'string' ? '' : ' soft'}`, title: typeof v === 'string' ? v : '' }, typeof v === 'number' ? fmt(v) : '?'),
        h('button', { class: 'x', 'aria-label': `Remove ${p.name}`, click: () => { st.commit((d) => { d.params.splice(i, 1); }); } }, '×')));
    });
    body.append(h('p', { class: 'fail' }, [...st.sys.errors.values()][0] ?? ''),
      h('div', { class: 'acts' }, h('button', { click: () => {
        st.commit((d) => { let k = 1; while (d.params.some((q) => q.name === `d${k}`)) k++; d.params.push({ name: `d${k}`, expr: '10' }); });
        this.render(true);
      } }, 'Add a parameter')),
      h('p', {}, 'Any dimension can be an expression of these, of t, and of sin, cos, sqrt, min, mod, if and the like. Angles are degrees. An expression with t moves.'));
  }

  private input(cls: string, value: string, label: string, done: (t: string) => void): HTMLInputElement {
    const el = h('input', { class: cls, value, 'aria-label': label, spellcheck: 'false', autocomplete: 'off',
      keydown: (e) => { if ((e as KeyboardEvent).key === 'Enter') el.blur(); e.stopPropagation(); },
      blur: () => { if (el.value.trim() !== value) done(el.value.trim()); } });
    return el;
  }

  private features(body: HTMLElement): void {
    const st = this.store;
    const edit = (f: Feature, set: (q: Feature) => void): void => { st.commit((d) => { const q = d.features.find((w) => w.id === f.id); if (q) set(q); }); this.render(true); };
    st.built.forEach(({ feature: f, error }) => {
      body.append(h('div', { class: 'row', ...this.light(f.op === 'profile' ? f.inputs : []) },
        h('button', { class: `name${f.off ? ' off' : ''}`, title: f.off ? 'Bring back' : 'Suppress', click: () => edit(f, (q) => { if (q.off) delete q.off; else q.off = true; }) },
          h('input', { type: 'checkbox', tabindex: '-1', ...(f.off ? {} : { checked: true }), 'aria-label': 'Active' }), h('span', {}, `${f.name} (${f.op})`)),
        f.value !== undefined && this.input('n', f.value, `${f.name} size`, (t) => edit(f, (q) => { q.value = t; })),
        f.count !== undefined && this.input('n', f.count, `${f.name} count`, (t) => edit(f, (q) => { q.count = t; })),
        h('button', { class: 'x', 'aria-label': `Remove ${f.name}`, click: () => { st.commit((d) => removeFrom(d, new Set([f.id]))); this.render(true); } }, '×')));
      if (error) body.append(h('p', { class: 'fail' }, error));
    });
    const open = st.built.filter((b) => !b.consumed && !b.feature.off).map((b) => b.feature.id);
    const push = (name: string, op: Feature['op'], inputs: Id[], more: Partial<Feature> = {}): void => {
      st.commit((d) => { d.features.push({ id: nextId(d, 'f'), name, op, inputs, ...more }); });
      this.render(true);
    };
    const last = open[open.length - 1], prev = open[open.length - 2];
    const curves = [...st.sel].filter((id) => st.doc.entities.some((e) => e.id === id && e.type !== 'point' && e.type !== 'body'));
    const centre = [...st.sel].find((id) => st.doc.entities.some((e) => e.id === id && e.type === 'point'));
    body.append(h('div', { class: 'acts' },
      curves.length > 0 && h('button', { click: () => push('Profile', 'profile', curves) }, 'Profile of selection'),
      last !== undefined && h('button', { click: () => push('Offset', 'offset', [last], { value: '2' }) }, 'Offset'),
      last !== undefined && h('button', { click: () => push('Round', 'round', [last], { value: '2' }) }, 'Round corners'),
      last !== undefined && centre !== undefined && h('button', { click: () => push('Pattern', 'pattern', [last], { count: '6', about: centre }) }, 'Pattern about point'),
      prev !== undefined && last !== undefined && h('button', { click: () => push('Union', 'union', [prev, last]) }, 'Union'),
      prev !== undefined && last !== undefined && h('button', { click: () => push('Cut', 'subtract', [prev, last]) }, 'Subtract'),
      prev !== undefined && last !== undefined && h('button', { click: () => push('Common', 'intersect', [prev, last]) }, 'Intersect')));
    const part = st.built.filter((b) => !b.consumed && !b.error && b.region.length > 0).flatMap((b) => b.region);
    if (part.length > 0) body.append(h('h2', { style: 'font-size:14px;margin:16px 0 8px' }, 'The part'), this.region(part));
    if (st.built.length === 0) body.append(h('p', {}, 'Click inside a closed area of the sketch, or select its curves, to start a part.'));
  }
}
