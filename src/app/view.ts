import type { Box, V2 } from '../geom/seg.ts';

/** Model millimetres to screen pixels; y points up in the model. */
export class View {
  scale = 4;
  cx = 0;
  cy = 0;
  width = 1;
  height = 1;

  screen(p: V2): V2 { return [this.width / 2 + (p[0] - this.cx) * this.scale, this.height / 2 - (p[1] - this.cy) * this.scale]; }
  model(p: V2): V2 { return [this.cx + (p[0] - this.width / 2) / this.scale, this.cy - (p[1] - this.height / 2) / this.scale]; }

  zoom(at: V2, f: number): void {
    const m = this.model(at);
    this.scale = Math.min(400, Math.max(0.05, this.scale * f));
    const n = this.model(at);
    this.cx += m[0] - n[0];
    this.cy += m[1] - n[1];
  }

  pan(dx: number, dy: number): void { this.cx -= dx / this.scale; this.cy += dy / this.scale; }

  /** Fits a box inside the sheet, clear of margins given in pixels: left, top, right, bottom. */
  fit(b: Box, m: [number, number, number, number]): void {
    if (!Number.isFinite(b[0])) return;
    const w = Math.max(1, b[2] - b[0]), h = Math.max(1, b[3] - b[1]);
    const W = Math.max(60, this.width - m[0] - m[2]), H = Math.max(60, this.height - m[1] - m[3]);
    this.scale = Math.min(W / w, H / h);
    this.cx = (b[0] + b[2]) / 2 + (this.width / 2 - (m[0] + W / 2)) / this.scale;
    this.cy = (b[1] + b[3]) / 2 - (this.height / 2 - (m[1] + H / 2)) / this.scale;
  }
}

/** Grid spacing in model units that is at least `px` pixels wide: 1, 2, 5 times a power of ten. */
export function niceStep(scale: number, px: number): number {
  const raw = px / scale, p = 10 ** Math.floor(Math.log10(raw));
  return raw / p <= 1 ? p : raw / p <= 2 ? 2 * p : raw / p <= 5 ? 5 * p : 10 * p;
}
