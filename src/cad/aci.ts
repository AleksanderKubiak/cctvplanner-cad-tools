// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 CCTVplanner.io. Part of the free CAD tools at
// cctvplanner.io/tools. This program is free software: you can redistribute
// it and/or modify it under the terms of the GNU General Public License,
// version 3 or (at your option) any later version.
/**
 * AutoCAD Color Index (ACI) and how its colours land on white paper.
 *
 * 1-9 are the named colours, 10-249 run round the colour wheel in 15 degree
 * steps with five shades each (a full one and a paler one per shade), and
 * 250-255 are greys. Colour 7 is "the foreground": white on a CAD screen,
 * black on paper, so it is black here.
 */

const NAMED = [0x000000, 0xff0000, 0xffff00, 0x00ff00, 0x00ffff, 0x0000ff, 0xff00ff, 0x000000, 0x414141, 0x808080];
const GREYS = [0x333333, 0x505050, 0x696969, 0x828282, 0xbebebe, 0xffffff];
const SHADES = [255, 189, 129, 104, 79];

function hsv(hueDeg: number, s: number, v: number): number {
  const h = (hueDeg % 360) / 60;
  const i = Math.floor(h);
  const f = h - i;
  const p = v * (1 - s);
  const q = v * (1 - s * f);
  const t = v * (1 - s * (1 - f));
  const [r, g, b] = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i % 6];
  return (Math.floor(r) << 16) | (Math.floor(g) << 8) | Math.floor(b);
}

const TABLE: number[] = Array.from({ length: 256 }, (_, i) => {
  if (i < 10) return NAMED[i];
  if (i >= 250) return GREYS[i - 250];
  const k = i - 10;
  const step = k % 10;
  return hsv(Math.floor(k / 10) * 15, step % 2 ? 1 / 3 : 1, SHADES[step >> 1]);
});

/** The colour of ACI index `i` as 0xRRGGBB, foreground (7) as black. */
export function aci(i: number): number {
  const n = Math.abs(Math.trunc(i));
  return n >= 1 && n <= 255 ? TABLE[n] : 0x000000;
}

function luma(rgb: number): number {
  return (0.299 * ((rgb >> 16) & 255) + 0.587 * ((rgb >> 8) & 255) + 0.114 * (rgb & 255)) / 255;
}

/** A line's colour on white paper. Colours chosen for a black CAD screen
 *  (yellow, light cyan, light grey) would all but vanish on white, so light
 *  ones are taken down to a readable depth with their hue kept, and white
 *  becomes black. */
export function ink(rgb: number): number {
  const l = luma(rgb);
  if (l <= 0.62) return rgb;
  const r = (rgb >> 16) & 255; const g = (rgb >> 8) & 255; const b = rgb & 255;
  if (Math.max(r, g, b) - Math.min(r, g, b) < 24) return l > 0.9 ? 0x000000 : 0x404040;
  const k = 0.62 / l;
  return (Math.round(r * k) << 16) | (Math.round(g * k) << 8) | Math.round(b * k);
}
