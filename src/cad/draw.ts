// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 CCTVplanner.io. Part of the free CAD tools at
// cctvplanner.io/tools. This program is free software: you can redistribute
// it and/or modify it under the terms of the GNU General Public License,
// version 3 or (at your option) any later version.
/**
 * A drawing made ready for a canvas. Scene units are drawing units measured
 * from the top-left corner of a frame (x right, y down), so a canvas maps
 * them to pixels with one scale and one offset. The scene is cut into a grid
 * of cells, each holding its lines and areas as one path per colour, so a
 * frame draws only the cells on screen, with few calls each.
 */
import { ink } from './aci';
import { type Box, type Drawing, type Label, type Visibility, CAP_OVER_EM, baselines, boxOfLabel, boxOfXY, css, emptyBox, grow, visibleLayers } from './model';

/** Pixel = scene unit * k + offset. */
export interface View { k: number; ox: number; oy: number }

interface Cell {
  /** What the cell's contents cover, in scene units. */
  bounds: Box;
  tints: Map<number, Path2D>;
  solids: Map<number, Path2D>;
  lines: Map<number, Path2D>;
  wide: { rgb: number; width: number; path: Path2D }[];
  labels: Label[];
}

export interface Scene {
  /** The frame, in drawing units. */
  frame: Box;
  width: number;
  height: number;
  cells: Cell[];
}

/** Transparency of a hatch pattern, shown as a tint of its colour. */
export const TINT_ALPHA = 0.2;
export const FONT = 'Arial, Helvetica, sans-serif';

export function buildScene(d: Drawing, visibility: Visibility, frame: Box = d.extent): Scene {
  const show = visibleLayers(d, visibility);
  const width = Math.max(frame.maxX - frame.minX, 1e-9);
  const height = Math.max(frame.maxY - frame.minY, 1e-9);
  const count = d.strokes.length + d.fills.length + d.labels.length;
  const side = Math.max(1, Math.min(40, Math.round(Math.sqrt(count / 400))));
  const cells: Cell[] = Array.from({ length: side * side }, () => ({
    bounds: emptyBox(), tints: new Map(), solids: new Map(), lines: new Map(), wide: [], labels: [],
  }));
  const X = (x: number) => x - frame.minX;
  const Y = (y: number) => frame.maxY - y;
  const cellFor = (b: Box): Cell => {
    const cx = Math.floor(((X(b.minX) + X(b.maxX)) / 2 / width) * side);
    const cy = Math.floor(((Y(b.maxY) + Y(b.minY)) / 2 / height) * side);
    const cell = cells[Math.min(side - 1, Math.max(0, cy)) * side + Math.min(side - 1, Math.max(0, cx))];
    grow(cell.bounds, X(b.minX), Y(b.maxY));
    grow(cell.bounds, X(b.maxX), Y(b.minY));
    return cell;
  };
  const pathIn = (map: Map<number, Path2D>, rgb: number) => {
    let p = map.get(rgb);
    if (!p) { p = new Path2D(); map.set(rgb, p); }
    return p;
  };
  const trace = (p: Path2D, xy: number[], closed: boolean) => {
    p.moveTo(X(xy[0]), Y(xy[1]));
    for (let i = 2; i + 1 < xy.length; i += 2) p.lineTo(X(xy[i]), Y(xy[i + 1]));
    if (closed) p.closePath();
  };

  for (const f of d.fills) {
    if (!show[f.layer]) continue;
    const cell = cellFor(f.rings.reduce((b, ring) => boxOfXY(ring, b), emptyBox()));
    const p = pathIn(f.solid ? cell.solids : cell.tints, f.rgb);
    for (const ring of f.rings) trace(p, ring, true);
  }
  for (const s of d.strokes) {
    if (!show[s.layer]) continue;
    const cell = cellFor(boxOfXY(s.xy));
    if (s.width) {
      const p = new Path2D();
      trace(p, s.xy, s.closed);
      cell.wide.push({ rgb: s.rgb, width: s.width, path: p });
    } else {
      trace(pathIn(cell.lines, s.rgb), s.xy, s.closed);
    }
  }
  for (const l of d.labels) {
    if (show[l.layer]) cellFor(boxOfLabel(l)).labels.push(l);
  }
  return { frame, width, height, cells: cells.filter((c) => Number.isFinite(c.bounds.minX)) };
}

export interface RenderOptions {
  /** Width of a plain line, in pixels. */
  hairline: number;
  /** Labels smaller than this (capital height, pixels) are left out. */
  minText: number;
}

/** Draw the part of `scene` that falls inside a `w` x `h` pixel target. */
export function renderScene(ctx: CanvasRenderingContext2D, scene: Scene, view: View, w: number, h: number, opts: RenderOptions): void {
  const { k, ox, oy } = view;
  const x0 = -ox / k; const y0 = -oy / k; const x1 = (w - ox) / k; const y1 = (h - oy) / k;
  const shown = scene.cells.filter((c) => c.bounds.maxX >= x0 && c.bounds.minX <= x1 && c.bounds.maxY >= y0 && c.bounds.minY <= y1);
  ctx.save();
  ctx.setTransform(k, 0, 0, k, ox, oy);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalAlpha = TINT_ALPHA;
  for (const c of shown) for (const [rgb, p] of c.tints) { ctx.fillStyle = css(rgb); ctx.fill(p, 'evenodd'); }
  ctx.globalAlpha = 1;
  for (const c of shown) for (const [rgb, p] of c.solids) { ctx.fillStyle = css(rgb); ctx.fill(p, 'evenodd'); }
  const hair = opts.hairline / k;
  for (const c of shown) {
    for (const s of c.wide) { ctx.strokeStyle = css(ink(s.rgb)); ctx.lineWidth = Math.max(s.width, hair); ctx.stroke(s.path); }
  }
  ctx.lineWidth = hair;
  for (const c of shown) for (const [rgb, p] of c.lines) { ctx.strokeStyle = css(ink(rgb)); ctx.stroke(p); }

  ctx.textBaseline = 'alphabetic';
  for (const c of shown) {
    for (const l of c.labels) {
      const cap = l.height * k;
      if (cap < opts.minText || cap > 20 * Math.max(w, h)) continue;
      const X = ox + (l.x - scene.frame.minX) * k;
      const Y = oy + (scene.frame.maxY - l.y) * k;
      const cos = Math.cos(-l.angle); const sin = Math.sin(-l.angle);
      ctx.setTransform(cos * l.stretch, sin * l.stretch, -sin, cos, X, Y);
      ctx.font = `${cap / CAP_OVER_EM}px ${FONT}`;
      ctx.textAlign = l.halign === 1 ? 'center' : l.halign === 2 ? 'right' : 'left';
      ctx.fillStyle = css(ink(l.rgb));
      const ys = baselines(l, cap);
      l.lines.forEach((line, i) => { if (line) ctx.fillText(line, 0, ys[i]); });
    }
  }
  ctx.restore();
}
