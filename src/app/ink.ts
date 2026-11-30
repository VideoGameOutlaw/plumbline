import type { V2 } from '../geom/seg.ts';

export const INK = {
  film: '#eef3f6', graphite: '#262c31', mid: '#5d686f', light: '#9aa7ae', faint: '#c9d3d8', red: '#c4332a', blue: '#1f66b0',
} as const;

/** The three line weights of the sheet. */
export const WEIGHT = { heavy: 2.1, medium: 1.15, fine: 0.65 } as const;

const patterns = new Map<string, CanvasPattern>();

/** A pencil: solid colour broken by the tooth of the film. */
export function pencil(ctx: CanvasRenderingContext2D, color: string, tooth = 0.38): string | CanvasPattern {
  const key = `${color}/${tooth}`, hit = patterns.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  if (!g) return color;
  g.fillStyle = color;
  g.fillRect(0, 0, 128, 128);
  const img = g.getImageData(0, 0, 128, 128);
  let seed = 7;
  for (let i = 3; i < img.data.length; i += 4) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const v = seed / 4294967296;
    img.data[i] = 255 * (1 - tooth * v * v);
  }
  g.putImageData(img, 0, 0);
  const p = ctx.createPattern(c, 'repeat');
  if (!p) return color;
  patterns.set(key, p);
  return p;
}

export function path(ctx: CanvasRenderingContext2D, pts: readonly V2[], close = false): void {
  ctx.beginPath();
  pts.forEach((p, i) => { if (i === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]); });
  if (close) ctx.closePath();
}

/** Slender filled arrowhead with its tip at p, pointing along d. */
export function arrow(ctx: CanvasRenderingContext2D, p: V2, d: V2, size = 9): void {
  const n = Math.hypot(d[0], d[1]) || 1, ux = d[0] / n, uy = d[1] / n, w = size * 0.17;
  ctx.beginPath();
  ctx.moveTo(p[0], p[1]);
  ctx.lineTo(p[0] - ux * size - uy * w, p[1] - uy * size + ux * w);
  ctx.lineTo(p[0] - ux * size + uy * w, p[1] - uy * size - ux * w);
  ctx.closePath();
  ctx.fill();
}

/** Hand-drawn ring round a spot, as one circles a mistake. */
export function ring(ctx: CanvasRenderingContext2D, c: V2, rx: number, ry: number): void {
  ctx.beginPath();
  for (let i = 0; i <= 46; i++) {
    const t = -2.2 + i / 46 * 2 * Math.PI * 1.07, k = 1 + 0.045 * Math.sin(2.3 * t + c[0]) + 0.03 * (i / 46);
    const x = c[0] + rx * k * Math.cos(t), y = c[1] + ry * k * Math.sin(t);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

export function lettering(ctx: CanvasRenderingContext2D, px: number, bold = false): void {
  ctx.font = `${bold ? 700 : 400} ${px}px Plumbline, sans-serif`;
}
