/** The resting shape of the open book. Constants must match art/scene.py. */
export const PAGE_W = 2.0;
export const PAGE_H = 2.8;
export const GUTTER_Z = 0.2;
const CURVE = { R: { a: 1.45, l: 0.33 }, L: { a: 1.25, l: 0.25 } };
const DROOP = 0.05;

export type Side = 'L' | 'R';

/** Tangent angle at arc length s, for a page lying to the right (mirror it for the left). */
export function restAngle(side: Side, s: number): number {
  const c = CURVE[side];
  return c.a * Math.exp(-s / c.l) - DROOP * (s / PAGE_W) ** 2;
}

/** Height of an old leaf's cockling; u from the spine, v from the foot. Mirrors page_wave in art/scene.py. */
export function wave(side: Side, u: number, v: number): number {
  const k = side === 'R' ? 0 : 2.1;
  const w =
    0.02 * Math.sin(6.3 * v + 1.1 + k) * Math.sin(3.1 * u + 0.4 * k) +
    0.011 * Math.sin(13 * v - 4 * u + k) +
    0.007 * Math.sin(21 * v + 9 * u + 2 * k);
  const curl = 0.05 * u ** 7 * (side === 'R' ? (1 - v) ** 5 : v ** 5);
  return u ** 1.4 * w + curl;
}

const smooth = (t: number) => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};

/**
 * Tangent angle of a turning sheet. t runs 0 (flat on the right) to 1 (flat on the
 * left); v is 0 at the foot of the page. The free edge is lifted first, foot leading,
 * and the paper near the spine follows.
 */
export function turnAngle(t: number, s: number, v: number): number {
  const u = s / PAGE_W;
  const lag = 0.42 * (1 - u) + 0.1 * v * Math.sin(Math.PI * t);
  const k = smooth(t * 1.42 - lag);
  return restAngle('R', s) * (1 - k) + (Math.PI - restAngle('L', s)) * k;
}

/** Writes nx+1 columns of (x, z) along one row of the sheet. */
export function traceRow(angle: (s: number) => number, nx: number, out: Float32Array, lift = 0): void {
  const sub = 6;
  const ds = PAGE_W / (nx * sub);
  let x = 0;
  let z = GUTTER_Z;
  out[0] = x;
  out[1] = z + lift;
  let a0 = angle(0);
  for (let i = 1; i <= nx * sub; i++) {
    const a1 = angle(i * ds);
    x += ((Math.cos(a0) + Math.cos(a1)) / 2) * ds;
    z += ((Math.sin(a0) + Math.sin(a1)) / 2) * ds;
    a0 = a1;
    if (i % sub === 0) {
      out[(i / sub) * 2] = x;
      out[(i / sub) * 2 + 1] = z + lift;
    }
  }
}
