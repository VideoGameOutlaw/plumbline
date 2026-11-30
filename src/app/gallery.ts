import { outline, type V2 } from '../geom/seg.ts';
import { placed } from '../mech/outlines.ts';
import { indexOf, pos, segsOf } from '../model/geometry.ts';
import type { Doc } from '../model/types.ts';
import { INK, path } from './ink.ts';
import { View } from './view.ts';

/** Small pencil picture of a document, unsolved, as it was laid out. */
export function thumbnail(doc: Doc): HTMLCanvasElement {
  const c = document.createElement('canvas'), k = 2;
  c.width = 150 * k; c.height = 100 * k;
  const g = c.getContext('2d');
  if (!g) return c;
  const ix = indexOf(doc), view = new View();
  view.width = 150; view.height = 100;
  const shapes: { pts: V2[]; w: number; close: boolean }[] = [];
  for (const e of doc.entities) {
    if (e.type === 'point') continue;
    if (e.type === 'body') { for (const l of placed(e, pos(ix, e.c))) shapes.push({ pts: l, w: 0.7, close: true }); continue; }
    shapes.push({ pts: outline(segsOf(ix, e), 0.2), w: e.construction ? 0.4 : 1.1, close: false });
  }
  const all = shapes.flatMap((s) => s.pts);
  view.fit([Math.min(...all.map((p) => p[0])), Math.min(...all.map((p) => p[1])), Math.max(...all.map((p) => p[0])), Math.max(...all.map((p) => p[1]))], [6, 6, 6, 6]);
  g.scale(k, k);
  g.lineJoin = g.lineCap = 'round';
  g.strokeStyle = INK.graphite;
  for (const s of shapes) { g.lineWidth = s.w; path(g, s.pts.map((p) => view.screen(p)), s.close); g.stroke(); }
  return c;
}
