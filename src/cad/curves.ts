// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 CCTVplanner.io. Part of the free CAD tools at
// cctvplanner.io/tools. This program is free software: you can redistribute
// it and/or modify it under the terms of the GNU General Public License,
// version 3 or (at your option) any later version.
/**
 * Plane geometry for drawing CAD entities: 2D affine maps, the object
 * coordinate system (OCS) of planar entities, and curves (circular arcs,
 * polyline bulges, ellipses, NURBS) as runs of points.
 */

/** x' = a x + c y + e, y' = b x + d y + f */
export type Affine = readonly [number, number, number, number, number, number];

export const IDENTITY: Affine = [1, 0, 0, 1, 0, 0];

/** `outer` applied after `inner`. */
export function compose(outer: Affine, inner: Affine): Affine {
  const [a, b, c, d, e, f] = outer;
  const [A, B, C, D, E, F] = inner;
  return [a * A + c * B, b * A + d * B, a * C + c * D, b * C + d * D, a * E + c * F + e, b * E + d * F + f];
}

export const translate = (x: number, y: number): Affine => [1, 0, 0, 1, x, y];
export const scale = (sx: number, sy: number): Affine => [sx, 0, 0, sy, 0, 0];
export function rotate(rad: number): Affine {
  const c = Math.cos(rad); const s = Math.sin(rad);
  return [c, s, -s, c, 0, 0];
}

/** Map a flat list x0,y0,x1,y1,... in place. */
export function mapXY(m: Affine, xy: number[]): number[] {
  const [a, b, c, d, e, f] = m;
  for (let i = 0; i + 1 < xy.length; i += 2) {
    const x = xy[i]; const y = xy[i + 1];
    xy[i] = a * x + c * y + e;
    xy[i + 1] = b * x + d * y + f;
  }
  return xy;
}

/** A direction (no translation). */
export function mapVec(m: Affine, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y, m[1] * x + m[3] * y];
}

/**
 * From a planar entity's own coordinates to the plan view (world X and Y),
 * for an entity whose plane has normal (nx, ny, nz) and lies `elevation`
 * along it. This is the DXF "arbitrary axis algorithm"; for the usual normal
 * (0, 0, 1) it is the identity, for (0, 0, -1) a mirror in X.
 */
export function planeToPlan(nx: number, ny: number, nz: number, elevation = 0): Affine {
  const len = Math.hypot(nx, ny, nz) || 1;
  nx /= len; ny /= len; nz /= len;
  // The usual case; elevation then only lifts the plane, which a plan view
  // does not show.
  if (Math.abs(nx) < 1e-12 && Math.abs(ny) < 1e-12 && nz > 0) return IDENTITY;
  // Ax = (Wy or Wz) x N, Ay = N x Ax
  let ax: number; let ay: number; let az: number;
  if (Math.abs(nx) < 1 / 64 && Math.abs(ny) < 1 / 64) { ax = nz; ay = 0; az = -nx; } else { ax = -ny; ay = nx; az = 0; }
  const la = Math.hypot(ax, ay, az);
  ax /= la; ay /= la; az /= la;
  const bx = ny * az - nz * ay; const by = nz * ax - nx * az;
  return [ax, ay, bx, by, elevation * nx, elevation * ny];
}

/**
 * Steps for a turn of `sweep` radians: 144 to the full turn, so a circle
 * looks round however far one zooms in on a plan. Given `tolerance`, the
 * furthest a chord may stray from the arc, a small arc gets fewer: a
 * polyline of thousands of tiny arcs (lettering, ornament) would otherwise
 * become hundreds of thousands of points.
 */
function steps(sweep: number, r = 0, tolerance = 0): number {
  const fine = Math.min(1024, Math.max(2, Math.ceil(Math.abs(sweep) / (Math.PI / 72))));
  if (!(tolerance > 0) || !(r > 0)) return fine;
  if (tolerance >= r) return 2;
  return Math.min(fine, Math.max(2, Math.ceil(Math.abs(sweep) / (2 * Math.acos(1 - tolerance / r)))));
}

/** Points on a circle from angle `a0` turning by `sweep` (both radians,
 *  positive = counter-clockwise), both ends included. */
export function arc(cx: number, cy: number, r: number, a0: number, sweep: number, tolerance = 0): number[] {
  const n = steps(sweep, r, tolerance);
  const out: number[] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + (sweep * i) / n;
    out.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
  return out;
}

/** Counter-clockwise turn from `a0` to `a1` (radians), in (0, 2 pi]. */
export function ccwTurn(a0: number, a1: number): number {
  const t = (a1 - a0) % (2 * Math.PI);
  return t <= 1e-12 ? t + 2 * Math.PI : t;
}

/**
 * The points after (x0, y0) up to and including (x1, y1) on a polyline
 * segment with this bulge: the tangent of a quarter of the arc's angle,
 * positive for a counter-clockwise arc, 0 for a straight segment.
 */
export function bulgeTo(x0: number, y0: number, x1: number, y1: number, bulge: number, tolerance = 0): number[] {
  const dx = x1 - x0; const dy = y1 - y0;
  const chord = Math.hypot(dx, dy);
  if (!bulge || Math.abs(bulge) < 1e-9 || chord < 1e-12) return [x1, y1];
  const angle = 4 * Math.atan(bulge);
  // Distance from the chord's middle to the centre, signed to the left.
  const h = (chord * (1 - bulge * bulge)) / (4 * bulge);
  const cx = (x0 + x1) / 2 - (dy / chord) * h;
  const cy = (y0 + y1) / 2 + (dx / chord) * h;
  const r = Math.hypot(x0 - cx, y0 - cy);
  const pts = arc(cx, cy, r, Math.atan2(y0 - cy, x0 - cx), angle, tolerance);
  pts.splice(0, 2);
  pts[pts.length - 2] = x1;
  pts[pts.length - 1] = y1;
  return pts;
}

/** A polyline with per-vertex bulges as plain points. Its arcs keep within
 *  a ten-thousandth of the polyline's own size of the true curve. */
export function bulgePolyline(xy: number[], bulges: number[], closed: boolean): number[] {
  const n = xy.length / 2;
  if (n === 0) return [];
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (let i = 0; i + 1 < xy.length; i += 2) {
    x0 = Math.min(x0, xy[i]); x1 = Math.max(x1, xy[i]); y0 = Math.min(y0, xy[i + 1]); y1 = Math.max(y1, xy[i + 1]);
  }
  const tolerance = Math.hypot(x1 - x0, y1 - y0) * 1e-4;
  const out = [xy[0], xy[1]];
  const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const j = (i + 1) % n;
    const seg = bulgeTo(xy[2 * i], xy[2 * i + 1], xy[2 * j], xy[2 * j + 1], bulges[i] ?? 0, tolerance);
    for (const v of seg) out.push(v);
  }
  if (closed && out.length > 2) out.length -= 2;
  return out;
}

/** Points on an ellipse with centre (cx, cy), semi-axis vectors (ux, uy)
 *  and (vx, vy), for parameters t0 to t0 + sweep. */
export function ellipse(cx: number, cy: number, ux: number, uy: number, vx: number, vy: number, t0: number, sweep: number): number[] {
  const n = steps(sweep);
  const out: number[] = [];
  for (let i = 0; i <= n; i++) {
    const t = t0 + (sweep * i) / n;
    const c = Math.cos(t); const s = Math.sin(t);
    out.push(cx + ux * c + vx * s, cy + uy * c + vy * s);
  }
  return out;
}

/**
 * A NURBS curve evaluated by de Boor's algorithm in homogeneous
 * coordinates. `ctrl` is x,y pairs, `weights` empty for a plain B-spline.
 * Returns null when the knot vector does not fit the control points.
 */
export function nurbs(degree: number, knots: number[], ctrl: number[], weights: number[]): number[] | null {
  const n = ctrl.length / 2;
  const p = degree;
  if (p < 1 || n < p + 1 || knots.length !== n + p + 1) return null;
  const lo = knots[p]; const hi = knots[n];
  if (!(hi > lo)) return null;
  const w = (i: number) => (weights.length === n && weights[i] > 0 ? weights[i] : 1);
  const samples = Math.min(4000, Math.max(24, n * 12));
  const hx = new Float64Array(p + 1); const hy = new Float64Array(p + 1); const hw = new Float64Array(p + 1);
  const out: number[] = [];
  let k = p;
  for (let s = 0; s <= samples; s++) {
    const u = s === samples ? hi : lo + ((hi - lo) * s) / samples;
    while (k < n - 1 && u >= knots[k + 1]) k++;
    for (let j = 0; j <= p; j++) {
      const i = k - p + j;
      const wi = w(i);
      hx[j] = ctrl[2 * i] * wi; hy[j] = ctrl[2 * i + 1] * wi; hw[j] = wi;
    }
    for (let r = 1; r <= p; r++) {
      for (let j = p; j >= r; j--) {
        const i = k - p + j;
        const den = knots[i + p - r + 1] - knots[i];
        const a = den > 0 ? (u - knots[i]) / den : 0;
        hx[j] = (1 - a) * hx[j - 1] + a * hx[j];
        hy[j] = (1 - a) * hy[j - 1] + a * hy[j];
        hw[j] = (1 - a) * hw[j - 1] + a * hw[j];
      }
    }
    const ww = hw[p] || 1;
    out.push(hx[p] / ww, hy[p] / ww);
  }
  return out;
}
