import type { V2 } from '../geom/seg.ts';
import { addArc, addCircle, addLine, addPoint, chamferCorner, constrain, filletCorner, trim } from '../model/edit.ts';
import { indexOf, pos, segsOf } from '../model/geometry.ts';
import { DIMENSIONS, nextId, removeFrom, type Doc, type Id, type Shape } from '../model/types.ts';
import { at, boxOf } from '../geom/seg.ts';
import { bodyRadius } from '../mech/outlines.ts';
import { System } from '../solve/system.ts';
import { offers, present, type Offer } from './offer.ts';
import { enclosing, pick, pickCurve, pickPoint, type Enclosed } from './pick.ts';
import type { Marks, Overlay } from './sheet.ts';
import type { Store, Tool } from './store.ts';
import { niceStep, type View } from './view.ts';

/** A place the pen can land, with what the program infers from it. */
interface Landing { p: V2; kind: string; point?: Id; curve?: Id; mid?: Id; hv?: 'horizontal' | 'vertical'; lined?: { type: 'parallel' | 'perpendicular'; line: Id } }

type Drag =
  | { kind: 'pan' } | { kind: 'points'; ids: Id[]; from: V2; start: V2[]; moved: boolean } | { kind: 'radius'; id: Id; moved: boolean }
  | { kind: 'label'; id: Id; from: V2; off: V2; moved: boolean } | { kind: 'marquee'; from: V2 } | { kind: 'path' };

/** The drawing hand: pointer, tools, snapping. */
export class Desk {
  readonly overlay: Overlay = { ghosts: [], guides: [], stroke: [] };
  marks: Marks = { labels: [], glyphs: [] };
  face: Enclosed | undefined;
  /** opens the editor over a dimension */
  onEdit: (id: Id) => void = () => {};
  onPath: (p: V2[]) => void = () => {};
  redraw: () => void = () => {};
  private readonly store: Store;
  private readonly view: View;
  private picks: Landing[] = [];
  private drag: Drag | undefined;
  private last: V2 = [0, 0];
  private readonly touches = new Map<number, V2>();
  private reach = 9;
  private cursorAt: V2 | undefined;

  constructor(canvas: HTMLCanvasElement, store: Store, view: View) {
    this.store = store; this.view = view;
    // The default action would move focus to the sheet after a tool has opened the value editor.
    canvas.addEventListener('mousedown', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => { canvas.focus(); canvas.setPointerCapture(e.pointerId); this.down(e, this.local(canvas, e)); });
    canvas.addEventListener('pointermove', (e) => this.move(e, this.local(canvas, e)));
    canvas.addEventListener('pointerup', (e) => this.up(e));
    canvas.addEventListener('pointercancel', (e) => { this.touches.delete(e.pointerId); this.drag = undefined; });
    canvas.addEventListener('dblclick', (e) => this.double(this.local(canvas, e)));
    canvas.addEventListener('contextmenu', (e) => { e.preventDefault(); this.finish(); });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const p = this.local(canvas, e);
      if (e.ctrlKey || Math.abs(e.deltaY) > Math.abs(e.deltaX)) this.view.zoom(p, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)));
      else this.view.pan(-e.deltaX, 0);
      this.redraw();
    }, { passive: false });
  }

  private local(c: HTMLCanvasElement, e: MouseEvent): V2 { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }

  setTool(t: Tool): void {
    this.picks = [];
    this.overlay.ghosts = []; this.overlay.guides = []; this.overlay.stroke = [];
    delete this.overlay.snap;
    this.clearFace();
    this.store.tool = t;
    this.store.message = HINTS[t] ?? '';
    this.store.emit();
  }

  private clearFace(): void { this.face = undefined; delete this.overlay.face; }

  // ---- landing -------------------------------------------------------------------------

  private land(s: V2): Landing {
    const doc = this.store.doc, from = this.picks[this.picks.length - 1];
    const pt = pickPoint(doc, this.view, s, this.reach);
    const ix = indexOf(doc);
    this.overlay.guides = [];
    if (pt) return { p: pos(ix, pt), kind: 'point', point: pt };
    const m = this.view.model(s), tol = this.reach * 0.8 / this.view.scale;
    for (const e of doc.entities) {
      if (e.type !== 'line') continue;
      const a = pos(ix, e.p1), b = pos(ix, e.p2), c: V2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (Math.hypot(c[0] - m[0], c[1] - m[1]) < tol) return { p: c, kind: 'midpoint', mid: e.id };
    }
    const cv = pickCurve(doc, this.view, s, this.reach);
    if (cv) {
      const e = ix.get(cv);
      let best = Infinity, p = m;
      if (e) for (const g of segsOf(ix, e)) for (let i = 0; i <= 200; i++) { const q = at(g, i / 200), d = Math.hypot(q[0] - m[0], q[1] - m[1]); if (d < best) { best = d; p = q; } }
      return { p, kind: 'on curve', curve: cv };
    }
    if (from && this.store.tool === 'line') {
      const dx = m[0] - from.p[0], dy = m[1] - from.p[1], n = Math.hypot(dx, dy);
      if (n * this.view.scale > 12) {
        if (Math.abs(dy) < 0.045 * n) return { p: [m[0], from.p[1]], kind: 'horizontal', hv: 'horizontal' };
        if (Math.abs(dx) < 0.045 * n) return { p: [from.p[0], m[1]], kind: 'vertical', hv: 'vertical' };
        for (const e of doc.entities) {
          if (e.type !== 'line' || e.construction) continue;
          const a = pos(ix, e.p1), b = pos(ix, e.p2), l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ux = (b[0] - a[0]) / l, uy = (b[1] - a[1]) / l;
          const along = dx * ux + dy * uy, across = dy * ux - dx * uy;
          if (Math.abs(across) < 0.03 * n) { this.overlay.guides = [[a, b]]; return { p: [from.p[0] + along * ux, from.p[1] + along * uy], kind: 'parallel', lined: { type: 'parallel', line: e.id } }; }
          if (Math.abs(along) < 0.03 * n) { this.overlay.guides = [[a, b]]; return { p: [from.p[0] - across * uy, from.p[1] + across * ux], kind: 'perpendicular', lined: { type: 'perpendicular', line: e.id } }; }
        }
      }
    }
    return { p: m, kind: '' };
  }

  /** Turns a landing into a point of the document, with the constraints it implies. */
  private place(doc: Doc, l: Landing): Id {
    if (l.point) return l.point;
    const id = addPoint(doc, l.p[0], l.p[1]);
    if (l.mid) constrain(doc, 'midpoint', [id, l.mid]);
    else if (l.curve) constrain(doc, 'pointOn', [id, l.curve]);
    return id;
  }

  // ---- pointer -------------------------------------------------------------------------

  private down(e: PointerEvent, s: V2): void {
    this.touches.set(e.pointerId, s);
    this.reach = e.pointerType === 'touch' ? 18 : 9;
    this.last = s;
    if (this.touches.size === 2) { this.drag = undefined; return; }
    if (e.button === 1 || (e.button === 0 && e.altKey)) { this.drag = { kind: 'pan' }; return; }
    if (e.button !== 0) return;
    const tool = this.store.tool;
    if (tool === 'select') this.selectDown(s, e.shiftKey);
    else if (tool === 'sketchpath') { this.overlay.stroke = [this.view.model(s)]; this.drag = { kind: 'path' }; }
    else this.use(s);
    this.redraw();
  }

  private selectDown(s: V2, add: boolean): void {
    const st = this.store, id = pick(st.doc, this.view, this.marks, s, this.reach);
    this.clearFace();
    if (!id) {
      if (add) { this.drag = { kind: 'marquee', from: this.view.model(s) }; return; }
      const had = st.sel.size > 0;
      st.sel.clear();
      const f = had ? undefined : enclosing(st.doc, this.view.model(s));
      if (f) { this.face = f; this.overlay.face = f.region; }
      this.drag = { kind: 'pan' };
      st.emit();
      return;
    }
    if (add) { if (st.sel.has(id)) st.sel.delete(id); else st.sel.add(id); st.emit(); return; }
    if (!st.sel.has(id)) { st.sel.clear(); st.sel.add(id); }
    const ix = indexOf(st.doc), e = ix.get(id), m = this.view.model(s);
    const label = this.marks.labels.find((l) => l.id === id);
    if (label) {
      const c = st.doc.constraints.find((q) => q.id === id);
      this.drag = { kind: 'label', id, from: m, off: c?.off ?? this.defaultOff(id, m), moved: false };
    } else if (e?.type === 'circle') this.drag = { kind: 'radius', id, moved: false };
    else if (e) {
      const ids = e.type === 'point' ? [id] : e.type === 'line' ? [e.p1, e.p2] : e.type === 'arc' ? [e.p1] : e.type === 'body' ? [e.c] : e.type === 'spline' ? e.pts : [e.c, e.a];
      const free = ids.filter((q) => { const p = ix.get(q); return p?.type === 'point' && !p.fixed; });
      if (free.length > 0) this.drag = { kind: 'points', ids: free, from: m, start: free.map((q) => pos(ix, q)), moved: false };
    }
    st.emit();
  }

  /** A label without a stored place starts from where it is drawn. */
  private defaultOff(id: Id, m: V2): V2 {
    const c = this.store.doc.constraints.find((q) => q.id === id), ix = indexOf(this.store.doc);
    if (!c) return [0, 0];
    const e = ix.get(c.refs[0]);
    const a: V2 = e?.type === 'line' ? [(pos(ix, e.p1)[0] + pos(ix, e.p2)[0]) / 2, (pos(ix, e.p1)[1] + pos(ix, e.p2)[1]) / 2]
      : e?.type === 'circle' || e?.type === 'arc' ? pos(ix, e.c)
        : c.refs.length > 1 ? [(pos(ix, c.refs[0])[0] + pos(ix, c.refs[1])[0]) / 2, (pos(ix, c.refs[0])[1] + pos(ix, c.refs[1])[1]) / 2] : m;
    return [m[0] - a[0], m[1] - a[1]];
  }

  private move(e: PointerEvent, s: V2): void {
    const old = this.touches.get(e.pointerId);
    if (old && this.touches.size === 2) {
      const other = [...this.touches].find(([k]) => k !== e.pointerId)?.[1];
      if (other) {
        const d0 = Math.hypot(old[0] - other[0], old[1] - other[1]), d1 = Math.hypot(s[0] - other[0], s[1] - other[1]);
        this.view.pan((s[0] - old[0]) / 2, (s[1] - old[1]) / 2);
        if (d0 > 10) this.view.zoom([(s[0] + other[0]) / 2, (s[1] + other[1]) / 2], d1 / d0);
      }
      this.touches.set(e.pointerId, s);
      this.redraw();
      return;
    }
    if (old) this.touches.set(e.pointerId, s);
    const st = this.store, d = this.drag, m = this.view.model(s);
    this.cursorAt = s;
    if (d) {
      if (d.kind === 'pan') this.view.pan(s[0] - this.last[0], s[1] - this.last[1]);
      else if (d.kind === 'path') this.overlay.stroke.push(m);
      else if (d.kind === 'marquee') this.overlay.marquee = [d.from, m];
      else {
        if (!d.moved && Math.hypot(s[0] - this.last[0], s[1] - this.last[1]) < 4) return;
        if (!d.moved) { d.moved = true; st.beginDrag(); st.playing = false; }
        if (d.kind === 'points') st.dragTo(d.ids.map((id, i) => ({ id, p: [d.start[i][0] + m[0] - d.from[0], d.start[i][1] + m[1] - d.from[1]] as V2 })));
        else if (d.kind === 'radius') {
          const c = st.doc.entities.find((q) => q.id === d.id);
          if (c?.type === 'circle') { const o = pos(indexOf(st.doc), c.c); st.dragRadius(d.id, Math.hypot(m[0] - o[0], m[1] - o[1])); }
        } else {
          const c = st.doc.constraints.find((q) => q.id === d.id);
          if (c) c.off = [d.off[0] + m[0] - d.from[0], d.off[1] + m[1] - d.from[1]];
          st.emit();
        }
      }
      if (d.kind === 'pan' || d.kind === 'marquee' || d.kind === 'path') this.last = s;
      this.redraw();
      return;
    }
    if (e.pointerType === 'touch') return;
    if (st.tool === 'select' || st.tool === 'dimension' || st.tool === 'trim' || st.tool === 'fillet' || st.tool === 'chamfer') {
      const h = st.tool === 'fillet' || st.tool === 'chamfer' ? pickPoint(st.doc, this.view, s, this.reach * 1.5)
        : st.tool === 'trim' ? pickCurve(st.doc, this.view, s, this.reach) : pick(st.doc, this.view, this.marks, s, this.reach);
      if (h !== st.hover) { st.hover = h; st.emit(); }
      return;
    }
    if (st.tool !== 'sketchpath') this.preview(s);
    this.redraw();
  }

  private up(e: PointerEvent): void {
    this.touches.delete(e.pointerId);
    const d = this.drag, st = this.store;
    this.drag = undefined;
    if (!d) return;
    if (d.kind === 'path') {
      const p = this.overlay.stroke;
      this.setTool('select');
      if (p.length > 12) { this.overlay.stroke = p; this.onPath(p); }
    } else if (d.kind === 'marquee') {
      const b = this.overlay.marquee;
      delete this.overlay.marquee;
      if (b) for (const q of st.doc.entities) {
        if (q.type !== 'point') continue;
        if (q.x > Math.min(b[0][0], b[1][0]) && q.x < Math.max(b[0][0], b[1][0]) && q.y > Math.min(b[0][1], b[1][1]) && q.y < Math.max(b[0][1], b[1][1])) st.sel.add(q.id);
      }
      st.emit();
    } else if (d.kind !== 'pan' && d.moved) st.endDrag();
    this.redraw();
  }

  private double(s: V2): void {
    if (this.store.tool === 'spline' || this.store.tool === 'line') { this.finish(); return; }
    const l = this.marks.labels.find((q) => s[0] >= q.box[0] - 3 && s[0] <= q.box[2] + 3 && s[1] >= q.box[1] - 3 && s[1] <= q.box[3] + 3);
    if (l) this.onEdit(l.id);
  }

  // ---- tools ---------------------------------------------------------------------------

  private preview(s: V2): void {
    const l = this.land(s), o = this.overlay, pk = this.picks.map((q) => q.p);
    if (l.kind) o.snap = { p: l.p, kind: l.kind }; else delete o.snap;
    o.ghosts = [];
    if (pk.length === 0) return;
    const p0 = pk[0], r = Math.hypot(l.p[0] - p0[0], l.p[1] - p0[1]);
    const arc = (c: V2, q: number, t0: number, sw: number): V2[] => Array.from({ length: 65 }, (_, i) => [c[0] + q * Math.cos(t0 + sw * i / 64), c[1] + q * Math.sin(t0 + sw * i / 64)]);
    switch (this.store.tool) {
      case 'line': o.ghosts = [[pk[pk.length - 1], l.p]]; break;
      case 'rect': o.ghosts = [[p0, [l.p[0], p0[1]], l.p, [p0[0], l.p[1]], p0]]; break;
      case 'circle': o.ghosts = [arc(p0, r, 0, 2 * Math.PI)]; break;
      case 'arc': {
        if (pk.length === 1) { o.ghosts = [[p0, l.p]]; break; }
        const t0 = Math.atan2(pk[1][1] - p0[1], pk[1][0] - p0[0]);
        let sw = Math.atan2(l.p[1] - p0[1], l.p[0] - p0[0]) - t0;
        if (sw <= 0) sw += 2 * Math.PI;
        o.ghosts = [arc(p0, Math.hypot(pk[1][0] - p0[0], pk[1][1] - p0[1]), t0, sw)];
        break;
      }
      case 'ellipse': {
        if (pk.length === 1) { o.ghosts = [[p0, l.p]]; break; }
        const a = Math.hypot(pk[1][0] - p0[0], pk[1][1] - p0[1]), ux = (pk[1][0] - p0[0]) / a, uy = (pk[1][1] - p0[1]) / a;
        const b = Math.abs((l.p[0] - p0[0]) * -uy + (l.p[1] - p0[1]) * ux);
        o.ghosts = [arc([0, 0], 1, 0, 2 * Math.PI).map(([x, y]): V2 => [p0[0] + a * x * ux - b * y * uy, p0[1] + a * x * uy + b * y * ux])];
        break;
      }
      case 'spline': o.ghosts = [[...pk, l.p]]; break;
      default: break;
    }
  }

  private use(s: V2): void {
    const st = this.store, tool = st.tool;
    if (tool === 'trim') {
      const id = pickCurve(st.doc, this.view, s, this.reach);
      if (id) st.commit((d) => trim(d, id, this.view.model(s)));
      return;
    }
    if (tool === 'fillet' || tool === 'chamfer') {
      const p = pickPoint(st.doc, this.view, s, this.reach * 1.5);
      if (!p) return;
      const size = Math.max(1, Math.round(36 / this.view.scale));
      let made: Id | undefined;
      if (st.commit((d) => { made = tool === 'fillet' ? filletCorner(d, p, size) : chamferCorner(d, p, size); })) {
        const c = st.doc.constraints.find((q) => (tool === 'fillet' ? q.type === 'radius' && q.refs[0] === made : q.type === 'distance' && q.refs[0] === p));
        if (c) this.onEdit(c.id);
      }
      return;
    }
    if (tool === 'dimension') { this.dimension(s); return; }
    const l = this.land(s);
    this.picks.push(l);
    const k = this.picks;
    const done = (edit: (d: Doc) => void): void => { this.picks = []; this.overlay.ghosts = []; st.commit(edit); };
    switch (tool) {
      case 'point': done((d) => { this.place(d, l); }); break;
      case 'line':
        if (k.length >= 2) {
          const a = k[0];
          let end: Id | undefined;
          const ok = st.commit((d) => {
            const p = this.place(d, a);
            end = this.place(d, l);
            if (p === end) throw new Error('A line needs two different ends');
            const id = addLine(d, p, end);
            if (l.hv) constrain(d, l.hv, [id]);
            else if (l.lined) constrain(d, l.lined.type, [l.lined.line, id]);
          });
          // Closing onto an existing point ends the chain; otherwise it goes on from here.
          this.picks = ok && end && !l.point ? [{ p: pos(indexOf(st.doc), end), kind: 'point', point: end }] : [];
          this.overlay.ghosts = [];
        }
        break;
      case 'rect':
        if (k.length === 2) done((d) => {
          const [a, b] = k;
          const p = [this.place(d, a), addPoint(d, b.p[0], a.p[1]), this.place(d, b), addPoint(d, a.p[0], b.p[1])];
          p.forEach((q, i) => { const id = addLine(d, q, p[(i + 1) % 4]); constrain(d, i % 2 === 0 ? 'horizontal' : 'vertical', [id]); });
        });
        break;
      case 'circle':
        if (k.length === 2) done((d) => {
          const c = this.place(d, k[0]), r = Math.hypot(k[1].p[0] - k[0].p[0], k[1].p[1] - k[0].p[1]);
          if (r * this.view.scale < 2) throw new Error('A circle needs a radius');
          const id = addCircle(d, c, r);
          if (k[1].point) constrain(d, 'pointOn', [k[1].point, id]);
        });
        break;
      case 'arc':
        if (k.length === 3) done((d) => {
          const c = this.place(d, k[0]), a = this.place(d, k[1]), r = Math.hypot(k[1].p[0] - k[0].p[0], k[1].p[1] - k[0].p[1]);
          const t = Math.atan2(k[2].p[1] - k[0].p[1], k[2].p[0] - k[0].p[0]);
          const b = k[2].point ?? this.place(d, { p: [k[0].p[0] + r * Math.cos(t), k[0].p[1] + r * Math.sin(t)], kind: '' });
          addArc(d, c, a, b);
        });
        break;
      case 'ellipse':
        if (k.length === 3) done((d) => {
          const c = this.place(d, k[0]), a = this.place(d, k[1]);
          const n = Math.hypot(k[1].p[0] - k[0].p[0], k[1].p[1] - k[0].p[1]), ux = (k[1].p[0] - k[0].p[0]) / n, uy = (k[1].p[1] - k[0].p[1]) / n;
          const b = Math.abs((k[2].p[0] - k[0].p[0]) * -uy + (k[2].p[1] - k[0].p[1]) * ux);
          if (!(b > 0) || !(n > 0)) throw new Error('An ellipse needs two radii');
          d.entities.push({ id: nextId(d, 'e'), type: 'ellipse', c, a, b });
        });
        break;
      case 'gear': case 'cam': {
        const u = niceStep(this.view.scale, 12);
        const shape: Shape = tool === 'gear' ? { kind: 'gear', module: u, teeth: 20, pressure: 20, spokes: 5 } : { kind: 'cam', base: 8 * u, lift: 4 * u, lobes: 1, power: 2, roller: 2 * u };
        let id: Id | undefined;
        done((d) => { id = nextId(d, 'b'); d.entities.push({ id, type: 'body', c: this.place(d, l), angle: 0, shape }); });
        if (id) { st.sel.clear(); st.sel.add(id); this.setTool('select'); }
        break;
      }
      default: break;
    }
    if (this.cursorAt && st.tool === tool) this.preview(this.cursorAt);
  }

  private dimension(s: V2): void {
    const st = this.store, id = pick(st.doc, this.view, this.marks, s, this.reach);
    const c = st.doc.constraints.find((q) => q.id === id);
    if (c && DIMENSIONS.has(c.type)) { this.onEdit(c.id); return; }
    if (id && !c) {
      if (st.sel.size >= 2) st.sel.clear();
      st.sel.add(id);
      const two = st.sel.size === 2;
      st.emit();
      if (two) this.dimensionSelection();
    } else if (!id && st.sel.size > 0) this.dimensionSelection();
  }

  /** Adds the natural dimension of the selection and opens it for typing. */
  dimensionSelection(): void {
    const o = offers(this.store.doc, this.store.sel).find((q) => DIMENSIONS.has(q.type) && q.type !== 'motor');
    if (!o) { this.store.say('Pick a line, a circle, an arc, or two things to dimension'); return; }
    this.impose(o);
  }

  /** Imposes an offered constraint; dimensions start at their present value, or measured when redundant. */
  impose(o: Offer): void {
    const st = this.store;
    if (present(st.doc, o)) { st.say(`Already ${o.label.toLowerCase()}`); return; }
    let id: Id | undefined, spacing: Id | undefined;
    const ok = st.commit((d) => {
      if (o.refs.length > 2 && o.type !== 'symmetric') {
        for (let i = 1; i < o.refs.length; i++) id = constrain(d, o.type, [o.refs[0], o.refs[i]], o.value, o.extra);
        return;
      }
      id = constrain(d, o.type, o.refs, o.value, o.extra);
      if (o.type === 'mesh') spacing = this.spaceGears(d, o.refs);
      const c = d.constraints[d.constraints.length - 1];
      if (DIMENSIONS.has(o.type) && o.type !== 'motor') this.adopt(d, c.id);
    });
    if (!ok || !id) return;
    const extra = spacing;
    if (extra && (!st.diag.ok || st.diag.redundant.length > 0)) st.amend(() => { st.doc.constraints = st.doc.constraints.filter((c) => c.id !== extra); });
    const made = id;
    const c = st.doc.constraints.find((q) => q.id === made);
    if (!c) return;
    if (DIMENSIONS.has(c.type) && c.type !== 'motor') {
      if (st.diag.redundant.some((g) => g.includes(made))) {
        st.amend(() => { c.driven = true; delete c.value; });
        st.say('Already determined, so this one only measures');
      } else { st.sel.clear(); st.sel.add(made); this.onEdit(made); }
    } else if (st.diag.redundant.some((g) => g.includes(made))) st.say('That already follows from the other constraints');
  }

  /** Sets the centres of two gears the sum, or for a ring the difference, of their pitch radii apart. */
  private spaceGears(d: Doc, refs: readonly Id[]): Id | undefined {
    const [a, b] = refs.map((r) => d.entities.find((e) => e.id === r));
    if (a?.type !== 'body' || b?.type !== 'body' || a.shape.kind !== 'gear' || b.shape.kind !== 'gear') return undefined;
    const ra = a.shape.module * a.shape.teeth / 2, rb = b.shape.module * b.shape.teeth / 2;
    const inside = a.shape.internal === true || b.shape.internal === true;
    return constrain(d, 'distance', [a.c, b.c], String(Number((inside ? Math.abs(ra - rb) : ra + rb).toFixed(6))));
  }

  /** Gives a new dimension the value it measures now, positive. */
  private adopt(d: Doc, id: Id): void {
    const c = d.constraints.find((q) => q.id === id);
    if (!c) return;
    c.driven = true;
    const sys = new System(d);
    let v = sys.measure(sys.read(d, this.store.t)).get(id) ?? 0;
    if ((c.type === 'distanceX' || c.type === 'distanceY') && v < 0) { c.branch = -1; v = -v; }
    if (c.type === 'distance' && c.refs.length === 2 && d.entities.find((e) => e.id === c.refs[1])?.type === 'line' && v < 0) v = -v;
    delete c.driven;
    c.value = String(Number(v.toFixed(3)));
  }

  /** Ends a chain of lines or a spline, or drops the tool. */
  finish(): void {
    const st = this.store;
    if (st.tool === 'spline' && this.picks.length >= 3) {
      const k = this.picks.filter((q, i, all) => i === 0 || Math.hypot(q.p[0] - all[i - 1].p[0], q.p[1] - all[i - 1].p[1]) * this.view.scale > 3);
      this.picks = []; this.overlay.ghosts = [];
      if (k.length >= 3) st.commit((d) => { const pts = k.map((q) => this.place(d, q)); d.entities.push({ id: nextId(d, 's'), type: 'spline', pts, degree: Math.min(3, pts.length - 1) }); });
    } else if (this.picks.length > 0) { this.picks = []; this.overlay.ghosts = []; delete this.overlay.snap; } else this.setTool('select');
    this.redraw();
  }

  escape(): void {
    if (this.picks.length > 0) { this.picks = []; this.overlay.ghosts = []; this.redraw(); return; }
    if (this.store.tool !== 'select') { this.setTool('select'); return; }
    this.clearFace();
    this.overlay.stroke = [];
    delete this.overlay.fitCurve; delete this.overlay.fitBars;
    this.store.sel.clear();
    this.store.emit();
  }

  erase(): void {
    const ids = new Set(this.store.sel);
    if (ids.size > 0) this.store.commit((d) => removeFrom(d, ids));
  }

  flipConstruction(): void {
    const ids = this.store.sel;
    this.store.commit((d) => { for (const e of d.entities) if (e.type !== 'point' && ids.has(e.id)) { if (e.construction) delete e.construction; else e.construction = true; } });
  }

  toggleFixed(): void {
    const ids = this.store.sel;
    this.store.commit((d) => { for (const e of d.entities) if (e.type === 'point' && ids.has(e.id)) { if (e.fixed) delete e.fixed; else e.fixed = true; } });
  }

  toggleTrace(): void {
    const ids = [...this.store.sel].filter((id) => this.store.doc.entities.some((e) => e.id === id && e.type === 'point'));
    this.store.commit((d) => { for (const id of ids) { const i = d.traces.indexOf(id); if (i >= 0) d.traces.splice(i, 1); else d.traces.push(id); } });
  }
}

const HINTS: Partial<Record<Tool, string>> = {
  line: 'Click to lay lines end to end. Close on a point, or press Escape to lift the pencil.',
  rect: 'Two opposite corners.', circle: 'Centre, then a point of the circle.', arc: 'Centre, start, end; counter-clockwise.',
  ellipse: 'Centre, end of the long axis, then the width.', spline: 'Lay control points; double-click or right-click to end.',
  dimension: 'Pick a line, circle or arc and click beside it, or pick two things.', trim: 'Click the part to remove.',
  fillet: 'Click a corner of two lines.', chamfer: 'Click a corner of two lines.', point: 'Click to place points.', gear: 'Click the centre of the gear.', cam: 'Click the axis of the cam.',
  sketchpath: 'Draw a closed path in one stroke; a four-bar will be fitted to it.',
};

/** Extent of everything drawn. */
export function extent(st: Store): [number, number, number, number] {
  const ix = indexOf(st.doc), segs = st.doc.entities.flatMap((e) => segsOf(ix, e));
  const b = segs.length > 0 ? boxOf(segs) : [Infinity, Infinity, -Infinity, -Infinity] as [number, number, number, number];
  const grow = (x: number, y: number, r: number): void => { b[0] = Math.min(b[0], x - r); b[1] = Math.min(b[1], y - r); b[2] = Math.max(b[2], x + r); b[3] = Math.max(b[3], y + r); };
  for (const e of st.doc.entities) {
    if (e.type === 'body') { const c = pos(ix, e.c); grow(c[0], c[1], e.shape.kind === 'blade' ? e.shape.pivot * 0.2 : bodyRadius(e.shape)); }
    if (e.type === 'point') grow(e.x, e.y, 0);
  }
  if (st.sweep && Number.isFinite(st.sweep[0])) { grow(st.sweep[0], st.sweep[1], 0); grow(st.sweep[2], st.sweep[3], 0); }
  for (const t of st.traces) for (const p of t.pts) grow(p[0], p[1], 0);
  return b;
}
