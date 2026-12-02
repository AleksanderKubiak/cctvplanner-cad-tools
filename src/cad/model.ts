// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 CCTVplanner.io. Part of the free CAD tools at
// cctvplanner.io/tools. This program is free software: you can redistribute
// it and/or modify it under the terms of the GNU General Public License,
// version 3 or (at your option) any later version.
/**
 * A drawing reduced to what a sheet of paper shows: lines, filled areas and
 * labels, all in the drawing's own units with y pointing up. Blocks are
 * already expanded and curves already turned into short straight runs, so
 * everything that shows the drawing (screen, SVG, PDF, image) reads the same
 * three lists. Plain data, so it crosses from the reading worker unchanged.
 */

export interface Box { minX: number; minY: number; maxX: number; maxY: number }

/** A line through x0,y0,x1,y1,... */
export interface Stroke {
  layer: number;
  rgb: number;
  xy: number[];
  closed: boolean;
  /** A polyline drawn with a constant width, in drawing units. */
  width?: number;
}

/** An area, one or more rings of x,y pairs, filled even-odd (inner rings are
 *  holes). A hatch pattern is shown as a light tint of its colour. */
export interface Fill {
  layer: number;
  rgb: number;
  rings: number[][];
  solid: boolean;
}

export interface Label {
  layer: number;
  rgb: number;
  /** The point the text is placed by. */
  x: number;
  y: number;
  /** Direction of the baseline, radians counter-clockwise. */
  angle: number;
  /** Height of a capital letter. */
  height: number;
  /** Width factor of the text style; negative reads mirrored. */
  stretch: number;
  lines: string[];
  /** Where the anchor sits across the text: start, centre, end. */
  halign: 0 | 1 | 2;
  /** Where it sits up and down: baseline, bottom, middle, top. */
  valign: 0 | 1 | 2 | 3;
  /** Paragraph text: valign refers to the whole block of lines. */
  block: boolean;
  /** Baseline to baseline, in text heights. */
  pitch: number;
}

export interface Drawing {
  /** $ACADVER, e.g. AC1032. */
  version: string;
  /** $INSUNITS: 1 inch, 2 foot, 4 mm, 5 cm, 6 m, 0 unitless. */
  units: number;
  /** Layers that carry something, in the order first met. */
  layers: string[];
  /** Of those, the ones the author had switched off or frozen. */
  hidden: string[];
  strokes: Stroke[];
  fills: Fill[];
  labels: Label[];
  /** Where the drawing is. Odd objects far away from everything else (a
   *  stray point, a legend pasted at 0,0) are left out of it, so the view
   *  opens on the drawing rather than on empty space. */
  extent: Box;
  /** Reading stopped early on a drawing too big to show in full. */
  truncated: boolean;
}

/** Average glyph advance for an estimate of text width, in text heights. */
export const GLYPH_ADVANCE = 0.72;
/** Height of a capital over the font size, for the sans-serif faces used. */
export const CAP_OVER_EM = 0.716;

export function emptyBox(): Box {
  return { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
}

export function grow(b: Box, x: number, y: number): void {
  if (x < b.minX) b.minX = x;
  if (x > b.maxX) b.maxX = x;
  if (y < b.minY) b.minY = y;
  if (y > b.maxY) b.maxY = y;
}

export function boxOfXY(xy: number[], into: Box = emptyBox()): Box {
  for (let i = 0; i + 1 < xy.length; i += 2) grow(into, xy[i], xy[i + 1]);
  return into;
}

/** Baselines of a label's lines below its anchor (down positive), for a
 *  capital height `cap` in whatever units the caller draws in. */
export function baselines(l: Label, cap: number): number[] {
  const n = l.lines.length;
  const pitch = cap * l.pitch;
  let first: number;
  if (l.block) first = l.valign === 3 ? cap : l.valign === 2 ? cap - (cap + (n - 1) * pitch) / 2 : l.valign === 1 ? -(n - 1) * pitch : 0;
  else first = l.valign === 3 ? cap : l.valign === 2 ? cap / 2 : l.valign === 1 ? -0.3 * cap : 0;
  return l.lines.map((_, i) => first + i * pitch);
}

/** The ground a label covers: its block of lines turned with it, from an
 *  estimate of letter width (no fonts are measured here). */
export function boxOfLabel(l: Label, into: Box = emptyBox()): Box {
  const longest = l.lines.reduce((m, s) => Math.max(m, s.length), 0);
  const w = longest * l.height * GLYPH_ADVANCE * Math.abs(l.stretch);
  const start = l.halign === 1 ? -w / 2 : l.halign === 2 ? -w : 0;
  const xs = l.stretch < 0 ? [-start, -start - w] : [start, start + w];
  const ys = baselines(l, l.height);
  const top = l.height - ys[0];
  const bottom = -ys[ys.length - 1] - 0.3 * l.height;
  const c = Math.cos(l.angle); const s = Math.sin(l.angle);
  for (const x of xs) {
    for (const y of [top, bottom]) grow(into, l.x + x * c - y * s, l.y + x * s + y * c);
  }
  return into;
}

/** Layer name to "show it" as the person chose; missing means shown. */
export type Visibility = Record<string, boolean>;

export function visibleLayers(d: Drawing, v: Visibility): boolean[] {
  return d.layers.map((name) => v[name] !== false);
}

export const css = (rgb: number) => `#${rgb.toString(16).padStart(6, '0')}`;
