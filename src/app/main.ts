import type { Region, V2 } from '../geom/seg.ts';
import { readDxf, writeDxf } from '../io/dxf.ts';
import { fromShare, readDoc, toShare, writeDoc } from '../io/json.ts';
import { readSvg, writeSvg } from '../io/svg.ts';
import { couplerCurve, place, position, type Synthesis } from '../mech/fourbar.ts';
import type { SynthReply, SynthRequest } from '../mech/synth.worker.ts';
import { Build, SAMPLES } from '../model/samples.ts';
import { cloneDoc, DIMENSIONS, emptyDoc, type Doc, type Id } from '../model/types.ts';
import { indexOf, pos } from '../model/geometry.ts';
import { Desk, extent } from './desk.ts';
import { thumbnail } from './gallery.ts';
import { loadLettering } from './lettering.ts';
import { h, Panel } from './panel.ts';
import { drawSheet } from './sheet.ts';
import { Store, type Tool } from './store.ts';
import { View } from './view.ts';

function need<T extends HTMLElement>(id: string, kind: new () => T): T {
  const e = document.getElementById(id);
  if (!(e instanceof kind)) throw new Error(`missing #${id}`);
  return e;
}

const canvas = need('sheet', HTMLCanvasElement), panelEl = need('panel', HTMLElement), motion = need('motion', HTMLElement);
const hint = need('hint', HTMLElement), editBox = need('edit', HTMLInputElement), fileBox = need('file', HTMLInputElement);
const gallery = need('gallery', HTMLElement), drawings = need('drawings', HTMLButtonElement), notes = need('notes', HTMLButtonElement);
const context = canvas.getContext('2d', { alpha: false });
if (!context) throw new Error('Canvas 2D is not available');
const ctx: CanvasRenderingContext2D = context;

const store = new Store(), view = new View(), desk = new Desk(canvas, store, view), panel = new Panel(panelEl, store, desk);
let dirty = true, current = '';
desk.redraw = (): void => { dirty = true; };
store.onChange(() => { dirty = true; panel.render(); chrome(); });

// ---- tools ------------------------------------------------------------------------------

const TOOLS: { tool: Tool; name: string; key: string; d: string }[] = [
  { tool: 'select', name: 'Select', key: 'v', d: 'M6 3l13 9-6 1.5L9.5 19z' },
  { tool: 'line', name: 'Line', key: 'l', d: 'M4 19 19 4' },
  { tool: 'rect', name: 'Rectangle', key: 'r', d: 'M4 6h15v11H4z' },
  { tool: 'circle', name: 'Circle', key: 'c', d: 'M19.5 11.5a8 8 0 1 1-16 0 8 8 0 0 1 16 0zM11.5 11v1' },
  { tool: 'arc', name: 'Arc', key: 'a', d: 'M4 17A13 13 0 0 1 19 6M4 17v.1M19 6v.1' },
  { tool: 'ellipse', name: 'Ellipse', key: 'e', d: 'M20 11.5c0 3-3.8 5.4-8.5 5.4S3 14.5 3 11.5s3.8-5.4 8.5-5.4S20 8.5 20 11.5z' },
  { tool: 'spline', name: 'Spline', key: 's', d: 'M3 17C7 1 13 24 20 5' },
  { tool: 'point', name: 'Point', key: 'p', d: 'M11.5 5v13M5 11.5h13' },
  { tool: 'dimension', name: 'Dimension', key: 'd', d: 'M4 4v15M19 4v15M4 12h15M7.5 10 4 12l3.5 2M15.5 10 19 12l-3.5 2' },
  { tool: 'trim', name: 'Trim', key: 't', d: 'M4 4l6 6M13 13l6 6M19 4 4 19' },
  { tool: 'fillet', name: 'Fillet', key: 'f', d: 'M4 19V12A8 8 0 0 1 12 4h7' },
  { tool: 'chamfer', name: 'Chamfer', key: 'k', d: 'M4 19v-8l7-7h8' },
  { tool: 'gear', name: 'Gear', key: 'h', d: 'M9.8 3h3.4l.6 2.6 2.3-1.4 2.4 2.4-1.4 2.3 2.6.6v3.4l-2.6.6 1.4 2.3-2.4 2.4-2.3-1.4-.6 2.6H9.8l-.6-2.6-2.3 1.4-2.4-2.4 1.4-2.3-2.6-.6V9.5l2.6-.6-1.4-2.3 2.4-2.4 2.3 1.4zM11.5 9.2v4M9.5 11.2h4' },
  { tool: 'cam', name: 'Cam', key: 'n', d: 'M15.5 15.5a6.5 6.5 0 1 1-8-8C10 5 13 2.5 16.5 6S18 13 15.5 15.5zM9.5 13.5h.1' },
  { tool: 'sketchpath', name: 'Synthesis', key: 'y', d: 'M12 4c6 0 8 4 6 8s-4 1-7 4-7 1-7-4 3-8 8-8z' },
];
const toolButtons = new Map<Tool, HTMLButtonElement>();
for (const t of TOOLS) {
  const b = h('button', { title: `${t.name} (${t.key.toUpperCase()})`, click: () => desk.setTool(store.tool === t.tool ? 'select' : t.tool) });
  b.innerHTML = `<svg viewBox="0 0 23 23" aria-hidden="true"><path d="${t.d}"/></svg>`;
  b.append(t.name);
  toolButtons.set(t.tool, b);
  need('tools', HTMLElement).append(b);
}

const undo = h('button', { title: 'Undo', click: () => store.undo() }, 'Undo'), redo = h('button', { title: 'Redo', click: () => store.redo() }, 'Redo');
need('edits', HTMLElement).append(undo, redo);

function save(name: string, text: string, type: string): void {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const fileName = (ext: string): string => `${store.doc.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'drawing'}.${ext}`;
const parts = (): Region[] => store.built.filter((b) => !b.consumed && !b.error).map((b) => b.region);

async function share(): Promise<void> {
  const url = `${location.href.split('#')[0]}#d=${await toShare(store.doc)}`;
  history.replaceState(null, '', url);
  try { await navigator.clipboard.writeText(url); store.say('Link copied'); } catch { store.say('The link is in the address bar'); }
}

need('files', HTMLElement).append(
  h('button', { click: () => open(emptyDoc(), '') }, 'New'),
  h('button', { click: () => fileBox.click() }, 'Open'),
  h('button', { click: () => save(fileName('json'), writeDoc(store.doc), 'application/json') }, 'JSON'),
  h('button', { click: () => save(fileName('svg'), writeSvg(store.doc, parts()), 'image/svg+xml') }, 'SVG'),
  h('button', { click: () => save(fileName('dxf'), writeDxf(store.doc, parts()), 'application/dxf') }, 'DXF'),
  h('button', { click: () => { void share(); } }, 'Share link'));

async function read(f: File): Promise<void> {
  try {
    const text = await f.text(), ext = f.name.toLowerCase().split('.').pop();
    const d = ext === 'dxf' ? readDxf(text) : ext === 'svg' ? readSvg(text) : readDoc(JSON.parse(text));
    if (ext !== 'json') d.name = f.name.replace(/\.\w+$/, '');
    open(d, '');
  } catch (err) { store.say(`Could not read ${f.name}: ${err instanceof Error ? err.message : 'unknown format'}`); }
}
fileBox.addEventListener('change', () => { const f = fileBox.files?.[0]; if (f) void read(f); fileBox.value = ''; });
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer?.files[0]; if (f) void read(f); });

// ---- sheet ------------------------------------------------------------------------------

function fit(): void {
  const narrow = innerWidth <= 760;
  const bottom = (narrow ? 64 : 0) + (store.sys.animated ? 56 : 0);
  const m: [number, number, number, number] = narrow ? [34, 92, 34, bottom + 40] : [60 + 74, 46 + 74, panelEl.offsetWidth + 74, bottom + (store.sys.animated ? 70 : 104)];
  view.fit(extent(store), m);
  dirty = true;
}

function open(doc: Doc, key: string): void {
  current = key;
  toggleGallery(false);
  closeEdit();
  desk.overlay.stroke = [];
  delete desk.overlay.fitCurve; delete desk.overlay.fitBars; delete desk.overlay.face;
  desk.face = undefined;
  store.load(doc);
  fit();
  if (store.sys.animated && !matchMedia('(prefers-reduced-motion: reduce)').matches) store.playing = true;
  chrome();
  panel.render(true);
}

function resize(): void {
  const dpr = Math.min(3, devicePixelRatio || 1);
  view.width = innerWidth; view.height = innerHeight;
  canvas.width = Math.round(innerWidth * dpr); canvas.height = Math.round(innerHeight * dpr);
  dirty = true;
}
addEventListener('resize', () => { resize(); fit(); });

// ---- dimension editing --------------------------------------------------------------------

let editing: Id | undefined;
function closeEdit(): void { editing = undefined; editBox.hidden = true; }
desk.onEdit = (id: Id): void => {
  const c = store.doc.constraints.find((q) => q.id === id);
  if (!c || !DIMENSIONS.has(c.type) && c.type !== 'bodyLine') return;
  if (c.driven) { store.say('This one only measures. Select it and make it drive to set it.'); return; }
  store.playing = false;
  dirty = true;
  frame(performance.now(), false);
  const l = desk.marks.labels.find((q) => q.id === id);
  editing = id;
  editBox.value = c.value ?? '';
  editBox.hidden = false;
  const x = l ? l.at[0] : innerWidth / 2, y = l ? l.at[1] : 120;
  editBox.style.left = `${Math.min(innerWidth - 80, Math.max(80, x))}px`;
  editBox.style.top = `${Math.min(innerHeight - 40, Math.max(70, y))}px`;
  editBox.focus();
  editBox.select();
};
function applyEdit(): void {
  const id = editing, text = editBox.value.trim();
  if (!id) return;
  const c = store.doc.constraints.find((q) => q.id === id);
  closeEdit();
  if (!c || text === '' || text === c.value) return;
  store.commit((d) => { const q = d.constraints.find((w) => w.id === id); if (q) q.value = text; }, 'track');
  const bad = store.sys.errors.get(id);
  if (bad) store.say(bad);
}
editBox.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Enter') { applyEdit(); canvas.focus(); } else if (e.key === 'Escape') { closeEdit(); canvas.focus(); }
});
editBox.addEventListener('blur', applyEdit);

// ---- motion -------------------------------------------------------------------------------

const PLAY = '<svg viewBox="0 0 20 20"><path d="M5 3l12 7-12 7z"/></svg>', PAUSE = '<svg viewBox="0 0 20 20"><path d="M6 3v14M14 3v14"/></svg>';
const playBtn = h('button', { class: 'play', 'aria-label': 'Play', click: () => { store.playing = !store.playing; store.emit(); panel.render(true); } });
const scrub = h('input', { type: 'range', min: '0', max: '1', step: '0.001', 'aria-label': 'Time in the cycle' });
const readout = h('span', { class: 'num' }, '0');
const speed = h('input', { type: 'range', min: '-2', max: '2', step: '0.1', value: '1', 'aria-label': 'Speed', style: 'width:84px;flex:none' });
const vec = h('input', { type: 'checkbox', 'aria-label': 'Show velocities and accelerations' });
const bar = h('i', {});
scrub.addEventListener('input', () => { store.playing = false; const whole = Math.floor(store.t); store.setTime(whole + Number(scrub.value)); });
speed.addEventListener('input', () => { store.speed = Number(speed.value); });
vec.addEventListener('change', () => { store.showVectors = vec.checked; dirty = true; });
motion.append(playBtn, scrub, readout, h('label', { class: 'speed' }, 'Speed', speed), h('label', { class: 'opt' }, vec, 'Velocity, acceleration'),
  h('span', { id: 'health', title: 'Distance from a singular position, as the ratio of the least to the largest pivot of the Jacobian' }, h('span', {}, 'Clear of singular'), bar));

function chrome(): void {
  for (const [t, b] of toolButtons) b.setAttribute('aria-pressed', String(store.tool === t));
  canvas.classList.toggle('select', store.tool === 'select');
  undo.disabled = !store.history.canUndo; redo.disabled = !store.history.canRedo;
  const name = need('docname', HTMLElement);
  if (name.textContent !== store.doc.name) name.textContent = store.doc.name;
  const text = store.message || (store.stuck ? 'The mechanism cannot pass this position' : '');
  if (hint.textContent !== text) hint.textContent = text;
  motion.hidden = !(store.sys.animated && store.diag.ok);
  if (motion.hidden) return;
  const want = store.playing ? PAUSE : PLAY;
  if (playBtn.dataset.state !== String(store.playing)) { playBtn.innerHTML = want; playBtn.dataset.state = String(store.playing); playBtn.setAttribute('aria-label', store.playing ? 'Pause' : 'Play'); }
  const f = store.t - Math.floor(store.t);
  scrub.value = String(f);
  readout.textContent = store.t.toFixed(2);
  // The scale is logarithmic: full above 0.1, empty at 1e-5.
  bar.style.setProperty('--h', String(Math.max(0, Math.min(1, (Math.log10(Math.max(1e-9, store.health)) + 5) / 4))));
}

let then = performance.now();
function frame(now: number, next = true): void {
  const dt = Math.min(0.05, (now - then) / 1000);
  then = now;
  if (store.playing) {
    if (store.sys.animated && store.diag.ok) store.setTime(store.t + dt * store.speed / store.doc.period);
    else store.playing = false;
  }
  if (dirty) {
    dirty = false;
    desk.marks = drawSheet(ctx, store, view, desk.overlay, canvas.width / view.width);
  }
  if (next) requestAnimationFrame(frame);
}

// ---- synthesis ----------------------------------------------------------------------------

let worker: Worker | undefined;
function showFit(s: Synthesis): void {
  desk.overlay.fitCurve = couplerCurve(s.bar, 180)?.map((p) => place(s.fit, p));
  const q = position(s.bar, 0.8);
  if (q) desk.overlay.fitBars = [[[0, 0], q.A, q.B, [s.bar.d, 0]], [q.A, q.P, q.B]].map((l) => l.map((p) => place(s.fit, p as V2)));
  dirty = true;
}

function adopt(s: Synthesis): Doc {
  const b = new Build('Synthesised four-bar', `Fitted to the drawn path: root-mean-square distance ${(100 * s.fit.error).toFixed(1)} percent of the path's spread, after ${s.evals} trial linkages.`, 4);
  const q = position(s.bar, 0.8);
  if (!q) throw new Error('the fitted linkage does not assemble');
  const w = (p: V2): V2 => place(s.fit, p), k = s.fit.scale;
  const [O, A, B, D, P] = [w([0, 0]), w(q.A), w(q.B), w([s.bar.d, 0]), w(q.P)];
  const o = b.fix(O[0], O[1]), d = b.fix(D[0], D[1]), a = b.p(A[0], A[1]), c = b.p(B[0], B[1]), p = b.p(P[0], P[1]);
  const crank = b.bar(o, a, (s.bar.a * k).toFixed(4));
  b.bar(a, c, (s.bar.b * k).toFixed(4)); b.bar(c, d, (s.bar.c * k).toFixed(4));
  const len = (u: V2, v: V2): string => Math.hypot(u[0] - v[0], u[1] - v[1]).toFixed(4);
  b.bar(a, p, len(A, P)); b.bar(p, c, len(P, B));
  b.k('motor', [crank], `${(Math.atan2(A[1] - O[1], A[0] - O[0]) * 180 / Math.PI).toFixed(4)} + 360 * t`);
  b.doc.traces = [p];
  return b.doc;
}

desk.onPath = (path: V2[]): void => {
  worker?.terminate();
  const w = new Worker(new URL('../mech/synth.worker.ts', import.meta.url), { type: 'module' });
  worker = w;
  store.say('Searching for a four-bar that draws this');
  w.onmessage = (ev: MessageEvent<SynthReply>): void => {
    const { done, result, error } = ev.data;
    if (error) { store.say(`No linkage found: ${error}`); w.terminate(); return; }
    if (!result) return;
    showFit(result);
    store.say(`Within ${(100 * result.fit.error).toFixed(1)} percent of the path after ${result.evals} linkages`);
    if (!done) return;
    w.terminate();
    const before = cloneDoc(store.doc), drawn = [...desk.overlay.stroke];
    try { open(adopt(result), ''); } catch (err) { store.load(before); store.say(err instanceof Error ? err.message : 'failed'); return; }
    desk.overlay.stroke = drawn;
    store.say(`A four-bar within ${(100 * result.fit.error).toFixed(1)} percent of the drawn path`);
  };
  w.postMessage({ path, seed: 1 + Math.floor(Math.random() * 1e9) } satisfies SynthRequest);
};

// ---- gallery, keys, start -----------------------------------------------------------------

function toggleGallery(show: boolean): void {
  gallery.hidden = !show;
  drawings.setAttribute('aria-expanded', String(show));
  document.body.classList.toggle('browsing', show);
  if (!show) return;
  if (gallery.childElementCount === 0) {
    for (const s of SAMPLES) {
      const doc = s.make(), c = thumbnail(doc);
      gallery.append(h('button', { 'data-key': s.key, click: () => { toggleGallery(false); history.replaceState(null, '', `#${s.key}`); open(s.make(), s.key); } }, c, doc.name));
    }
  }
  for (const b of gallery.children) b.setAttribute('aria-current', String(b.getAttribute('data-key') === current));
}
drawings.addEventListener('click', () => toggleGallery(gallery.hidden));
document.addEventListener('pointerdown', (e) => { if (!gallery.hidden && e.target instanceof Node && !gallery.contains(e.target) && !need('files', HTMLElement).contains(e.target) && !drawings.contains(e.target)) toggleGallery(false); });
notes.addEventListener('click', () => { const on = panelEl.classList.toggle('open'); notes.setAttribute('aria-expanded', String(on)); panel.render(true); });

document.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement && e.target.type !== 'range' && e.target.type !== 'checkbox') return;
  const k = e.key.toLowerCase();
  if (e.metaKey || e.ctrlKey) {
    if (k === 'z') { e.preventDefault(); if (e.shiftKey) store.redo(); else store.undo(); } else if (k === 'y') { e.preventDefault(); store.redo(); }
    return;
  }
  if (e.altKey) return;
  if (k === 'escape') { if (!gallery.hidden) toggleGallery(false); else desk.escape(); } else if (k === 'delete' || k === 'backspace') { e.preventDefault(); desk.erase(); } else if (k === 'enter') desk.finish();
  else if (k === ' ') { if (store.sys.animated && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); store.playing = !store.playing; store.emit(); panel.render(true); } } else if (k === '0') fit();
  else if (k === 'g') { store.showGlyphs = !store.showGlyphs; dirty = true; } else if (k === 'm') { store.showDims = !store.showDims; dirty = true; } else if (k === 'x' && store.sel.size > 0) desk.flipConstruction();
  else if (k === 'd' && store.sel.size > 0 && store.tool === 'select') desk.dimensionSelection();
  else { const t = TOOLS.find((q) => q.key === k); if (t) desk.setTool(t.tool); }
});

async function fromAddress(): Promise<void> {
  const tag = location.hash.slice(1), s = SAMPLES.find((q) => q.key === tag);
  if (tag.startsWith('d=')) {
    try { open(await fromShare(tag.slice(2)), ''); } catch { open(SAMPLES[0].make(), SAMPLES[0].key); store.say('That link holds no drawing that can be read'); }
  } else open((s ?? SAMPLES[0]).make(), (s ?? SAMPLES[0]).key);
}

async function start(): Promise<void> {
  try { await loadLettering(); } catch { /* the fallback face is legible */ }
  resize();
  await fromAddress();
  addEventListener('hashchange', () => { void fromAddress(); });
  requestAnimationFrame(frame);
}
void start();

/** A window for the browser check; it only reads and places the pointer. */
declare global { interface Window { plumbline?: { store: Store; screen: (id: Id) => V2; labels: () => { id: Id; at: V2 }[] } } }
window.plumbline = { store, screen: (id) => view.screen(pos(indexOf(store.doc), id)), labels: () => desk.marks.labels };
