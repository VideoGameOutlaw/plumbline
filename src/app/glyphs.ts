import type { ConstraintType } from '../model/types.ts';

// Constraint marks as strokes on an 10 x 10 grid, y down. Arcs: "@cx,cy,r,a0,a1" in degrees.
const MARKS: Partial<Record<ConstraintType, string>> = {
  horizontal: '1,5 9,5', vertical: '5,1 5,9', parallel: '2,9 5,1|5,9 8,1', perpendicular: '1,9 9,9|5,9 5,1', equal: '1,3.5 9,3.5|1,6.5 9,6.5',
  tangent: '1,8.6 9,8.6|@5,5,3.4,0,360', concentric: '@5,5,4,0,360|@5,5,1.7,0,360', coincident: '@5,5,2.6,0,360', symmetric: '5,0.5 5,9.5|1,2.5 3.4,5 1,7.5|9,2.5 6.6,5 9,7.5',
  midpoint: '1,8.5 9,8.5|5,8.5 5,3|3,5 5,2.4 7,5', pointOn: '1,8.5 9,2|@5,5.2,1.7,0,360', curvature: '@3,9,7,-90,-10|@3,9,4.2,-90,-10', mesh: '@2.6,5,2.4,0,360|@7.4,5,2.4,0,360',
  onCam: '@4,6,3.4,0,360|@8,2.2,1.6,0,360', bodyLine: '@5,5,3.6,0,360|5,5 8.6,5', motor: '@5,5,3.6,-60,200|7.2,0.6 6.9,2.2 8.6,2.5',
};

export function mark(ctx: CanvasRenderingContext2D, type: ConstraintType, x: number, y: number, size: number): void {
  const def = MARKS[type];
  if (!def) return;
  const k = size / 10;
  ctx.beginPath();
  for (const s of def.split('|')) {
    if (s[0] === '@') {
      const [cx, cy, r, a0, a1] = s.slice(1).split(',').map(Number);
      ctx.moveTo(x + (cx - 5 + r * Math.cos(a0 * Math.PI / 180)) * k, y + (cy - 5 + r * Math.sin(a0 * Math.PI / 180)) * k);
      ctx.arc(x + (cx - 5) * k, y + (cy - 5) * k, r * k, a0 * Math.PI / 180, a1 * Math.PI / 180);
    } else {
      s.split(' ').forEach((q, i) => {
        const [u, v] = q.split(',').map(Number);
        if (i === 0) ctx.moveTo(x + (u - 5) * k, y + (v - 5) * k); else ctx.lineTo(x + (u - 5) * k, y + (v - 5) * k);
      });
    }
  }
  ctx.stroke();
}

/** The same marks for the panels. */
export function markSvg(type: ConstraintType): string {
  const def = MARKS[type] ?? '1,2 1,8|9,2 9,8|1,5 9,5';
  const d = def.split('|').map((s) => {
    if (s[0] !== '@') return `M${s.split(' ').join('L')}`;
    const [cx, cy, r, a0, a1] = s.slice(1).split(',').map(Number);
    const at = (t: number): string => `${(cx + r * Math.cos(t * Math.PI / 180)).toFixed(2)},${(cy + r * Math.sin(t * Math.PI / 180)).toFixed(2)}`;
    const mid = (a0 + a1) / 2;
    return `M${at(a0)}A${r} ${r} 0 0 1 ${at(mid)}A${r} ${r} 0 0 1 ${at(a1)}`;
  }).join('');
  return `<svg viewBox="-0.5 -0.5 11 11" aria-hidden="true"><path d="${d}"/></svg>`;
}
