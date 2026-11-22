import type { Vec2 } from './math';

export interface CoverRect {
  ox: number;
  oy: number;
  dw: number;
  dh: number;
}

/** "object-fit: cover" geometry for drawing a video into a canvas. */
export function coverRect(vw: number, vh: number, cw: number, ch: number): CoverRect {
  const s = Math.max(cw / vw, ch / vh);
  const dw = vw * s;
  const dh = vh * s;
  return { ox: (cw - dw) / 2, oy: (ch - dh) / 2, dw, dh };
}

/** Normalized, already-mirrored video coordinate → canvas pixel. */
export function makeMapper(r: CoverRect): (p: Vec2) => Vec2 {
  return (p) => ({ x: r.ox + p.x * r.dw, y: r.oy + p.y * r.dh });
}
