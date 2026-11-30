import type { V2 } from '../geom/seg.ts';
import { advance, state, type Motion } from '../mech/kinematics.ts';
import { rebuild, type Built } from '../model/geometry.ts';
import { History } from '../model/history.ts';
import { cloneDoc, emptyDoc, type Doc, type Id } from '../model/types.ts';
import { drag, track } from '../solve/continuation.ts';
import { diagnose, type Diagnosis } from '../solve/diagnose.ts';
import { solve } from '../solve/newton.ts';
import { System } from '../solve/system.ts';

export type Tool = 'select' | 'point' | 'line' | 'rect' | 'circle' | 'arc' | 'ellipse' | 'spline' | 'dimension' | 'trim' | 'fillet' | 'chamfer' | 'gear' | 'cam' | 'sketchpath';

export interface Trace { id: Id; pts: V2[] }

/** Document, compiled system and everything derived from them. */
export class Store {
  doc: Doc = emptyDoc();
  sys: System = new System(this.doc);
  x: Float64Array = this.sys.start.slice();
  diag: Diagnosis = diagnose(this.doc, this.sys, this.x);
  built: Built[] = [];
  traces: Trace[] = [];
  /** box swept by all points over a cycle */
  sweep: [number, number, number, number] | undefined;
  readonly sel = new Set<Id>();
  hover: Id | undefined;
  /** ids lit up from a panel */
  lit: ReadonlySet<Id> = new Set();
  tool: Tool = 'select';
  t = 0;
  playing = false;
  speed = 1;
  stuck = false;
  health = 1;
  showDims = true;
  showGlyphs = true;
  showVectors = false;
  message = '';
  readonly history = new History<Doc>();
  private readonly listeners: (() => void)[] = [];
  private dragBefore: Doc | undefined;

  onChange(f: () => void): void { this.listeners.push(f); }
  emit(): void { for (const f of this.listeners) f(); }
  say(text: string): void { this.message = text; this.emit(); }

  load(doc: Doc): void {
    this.history.clear();
    this.doc = doc;
    this.t = doc.time ?? 0; this.playing = false; this.stuck = false; this.message = '';
    this.sel.clear();
    this.lit = new Set();
    this.hover = undefined;
    this.tool = 'select';
    this.refresh('solve');
    this.emit();
  }

  /** Recompiles, brings the sketch to its constraints, and analyses what is left. */
  private refresh(how: 'solve' | 'track'): void {
    this.sys = new System(this.doc);
    this.x = this.sys.read(this.doc, this.t);
    const before = this.x.slice();
    const o = how === 'track' ? track(this.sys, this.x) : solve(this.sys, this.x);
    if (!o.ok) this.x.set(before); // a sketch in conflict stays as it was drawn
    this.sys.write(this.doc, this.x);
    this.analyse();
  }

  private analyse(): void {
    this.diag = diagnose(this.doc, this.sys, this.x);
    this.built = rebuild(this.doc, this.t);
    this.traceAll();
  }

  /** Runs a whole cycle on a copy to draw the paths of traced points. */
  private traceAll(): void {
    this.traces = [];
    this.sweep = undefined;
    if (!this.sys.animated || !this.diag.ok) return;
    const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    const cycles = this.doc.cycles ?? 1, n = 120 * cycles;
    const x = this.x.slice();
    const out = this.doc.traces.map((id): Trace => ({ id, pts: [] }));
    for (let k = 0; k <= n; k++) {
      if (k > 0 && !advance(this.sys, x, this.t + k / 120, { maxStep: 1 / 60 })) break;
      if (k % 5 === 0) this.sys.vars.forEach((v, i) => {
        if (v.field === 'x') { box[0] = Math.min(box[0], x[i]); box[2] = Math.max(box[2], x[i]); }
        if (v.field === 'y') { box[1] = Math.min(box[1], x[i]); box[3] = Math.max(box[3], x[i]); }
      });
      for (const tr of out) {
        const i = this.sys.varOf(tr.id, 'x');
        if (i >= 0) tr.pts.push([x[i], x[i + 1]]);
      }
    }
    this.traces = out;
    this.sweep = box;
  }

  /** Applies an edit, or puts everything back if it throws. */
  commit(edit: (d: Doc) => void, how: 'solve' | 'track' = 'solve'): boolean {
    const before = cloneDoc(this.doc);
    try {
      edit(this.doc);
      this.refresh(how);
    } catch (err) {
      this.doc = before;
      this.refresh('solve');
      this.say(err instanceof Error ? err.message : 'That did not work');
      return false;
    }
    this.history.push(before);
    for (const id of [...this.sel]) if (!this.exists(id)) this.sel.delete(id);
    this.message = '';
    this.emit();
    return true;
  }

  /** Changes the document as part of the edit just recorded. */
  amend(edit: () => void): void {
    edit();
    this.refresh('solve');
    this.emit();
  }

  private exists(id: Id): boolean {
    return this.doc.entities.some((e) => e.id === id) || this.doc.constraints.some((c) => c.id === id);
  }

  private restore(d: Doc | undefined): void {
    if (!d) return;
    this.doc = d;
    this.t = d.time ?? 0;
    this.sel.clear();
    this.refresh('solve');
    this.emit();
  }
  undo(): void { this.restore(this.history.undo(cloneDoc(this.doc))); }
  redo(): void { this.restore(this.history.redo(cloneDoc(this.doc))); }

  beginDrag(): void { this.dragBefore = cloneDoc(this.doc); }

  /** Pulls points towards targets; in a driven mechanism the pull turns the crank instead. */
  dragTo(targets: readonly { id: Id; p: V2 }[]): void {
    if (this.sys.animated && this.diag.ok && this.diag.dof === 0) {
      const i = this.sys.varOf(targets[0].id, 'x');
      if (i < 0) return;
      for (let k = 0; k < 4; k++) {
        const { v } = state(this.sys, this.x);
        const vv = v[i] * v[i] + v[i + 1] * v[i + 1];
        if (vv < 1e-9) return;
        const dt = ((targets[0].p[0] - this.x[i]) * v[i] + (targets[0].p[1] - this.x[i + 1]) * v[i + 1]) / vv;
        this.setTime(this.t + Math.max(-0.04, Math.min(0.04, dt)));
        if (Math.abs(dt) < 1e-4) break;
      }
      return;
    }
    if (!this.diag.ok) {
      // In conflict there is nothing to hold, so points move on their own.
      for (const q of targets) { const e = this.doc.entities.find((w) => w.id === q.id); if (e?.type === 'point') { e.x = q.p[0]; e.y = q.p[1]; } }
      this.x = this.sys.read(this.doc, this.t);
      this.emit();
      return;
    }
    const goals = targets.flatMap((q) => {
      const i = this.sys.varOf(q.id, 'x');
      return i < 0 ? [] : [{ v: i, value: q.p[0] }, { v: i + 1, value: q.p[1] }];
    });
    if (goals.length === 0) return;
    drag(this.sys, this.x, goals);
    this.sys.write(this.doc, this.x);
    this.built = rebuild(this.doc, this.t);
    this.emit();
  }

  /** Drags the radius of a circle. */
  dragRadius(id: Id, r: number): void {
    const i = this.sys.varOf(id, 'r');
    if (i < 0 || !this.diag.ok) return;
    drag(this.sys, this.x, [{ v: i, value: Math.max(0.1, r) }]);
    this.sys.write(this.doc, this.x);
    this.built = rebuild(this.doc, this.t);
    this.emit();
  }

  endDrag(): void {
    if (!this.dragBefore) return;
    if (!(this.sys.animated && this.diag.dof === 0)) {
      this.history.push(this.dragBefore);
      this.analyse();
    }
    this.dragBefore = undefined;
    this.emit();
  }

  setTime(t: number): void {
    if (!this.sys.animated || !this.diag.ok) return;
    const ok = advance(this.sys, this.x, t, { maxStep: 1 / 48 });
    this.t = this.x[this.sys.n];
    this.stuck = !ok;
    if (!ok) this.playing = false;
    this.health = state(this.sys, this.x).health;
    this.sys.write(this.doc, this.x);
    this.doc.time = this.t;
    if (this.doc.features.length > 0) this.built = rebuild(this.doc, this.t);
    this.emit();
  }

  motion(): Motion { return state(this.sys, this.x); }

  /** Freedom of an entity: 0 fixed, more when it can move. */
  freedomOf(id: Id): number { return this.diag.freedom.get(id) ?? 0; }
}
