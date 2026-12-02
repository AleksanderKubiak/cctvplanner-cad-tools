// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 CCTVplanner.io. Part of the free CAD tools at
// cctvplanner.io/tools. This program is free software: you can redistribute
// it and/or modify it under the terms of the GNU General Public License,
// version 3 or (at your option) any later version.
/**
 * Reads an ASCII DXF file into a Drawing (see model.ts).
 *
 * The file is a list of (group code, value) pairs. It is cut into records at
 * every code 0, the header, layer table and block definitions are read, and
 * model space is turned into lines, areas and labels. Each block is turned
 * into geometry once, in its own coordinates, and every reference to it then
 * copies that geometry through the reference's placement. Inside a block,
 * layer "0" and the colour ByBlock mean "whatever the reference has", which
 * is settled when the block is placed.
 */
import { aci } from './aci';
import {
  type Affine, IDENTITY, compose, translate, scale, rotate, mapXY, mapVec, planeToPlan,
  arc, ccwTurn, bulgePolyline, ellipse, nurbs,
} from './curves';
import { type Box, type Drawing, type Stroke, type Fill, type Label, GLYPH_ADVANCE, emptyBox, grow, boxOfXY, boxOfLabel } from './model';
import { CENTRAL_EUROPEAN_LETTERS, centralEuropean, singleLine, paragraphLines, wrap } from './text';

// ---------------------------------------------------------------- decoding

const CODE_PAGES: Record<string, string> = {
  ANSI_874: 'windows-874', ANSI_932: 'shift_jis', ANSI_936: 'gbk', ANSI_949: 'euc-kr', ANSI_950: 'big5',
  ANSI_1250: 'windows-1250', ANSI_1251: 'windows-1251', ANSI_1252: 'windows-1252', ANSI_1253: 'windows-1253',
  ANSI_1254: 'windows-1254', ANSI_1255: 'windows-1255', ANSI_1256: 'windows-1256', ANSI_1257: 'windows-1257',
  ANSI_1258: 'windows-1258', DOS866: 'ibm866', ANSI_866: 'ibm866',
};

/** The file's text. AutoCAD 2007 and later write UTF-8; older files name a
 *  Windows code page in $DWGCODEPAGE (Polish drawings: ANSI_1250). */
export function decodeDxf(bytes: Uint8Array): string {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 1 << 16)));
  if (head.startsWith('AutoCAD Binary DXF')) throw new Error('binary DXF is not supported');
  const version = /\$ACADVER\s*\r?\n\s*1\s*\r?\n\s*(AC\d{4})/.exec(head)?.[1] ?? '';
  if (version >= 'AC1021') return new TextDecoder('utf-8').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    const page = /\$DWGCODEPAGE\s*\r?\n\s*3\s*\r?\n\s*(\S+)/.exec(head)?.[1]?.toUpperCase() ?? '';
    try { return new TextDecoder(CODE_PAGES[page] ?? 'windows-1252').decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
  }
}

// ------------------------------------------------------------------ pairs

interface Pairs { code: Int32Array; val: string[]; n: number }

function pairs(text: string): Pairs {
  const lines = text.split('\n');
  const max = lines.length >> 1;
  const code = new Int32Array(max);
  const val = new Array<string>(max);
  let n = 0;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const c = parseInt(lines[i], 10);
    if (Number.isNaN(c)) break;
    let v = lines[i + 1];
    if (v.endsWith('\r')) v = v.slice(0, -1);
    code[n] = c;
    val[n] = v;
    n++;
  }
  return { code, val, n };
}

/** One record: the pairs after its "0 TYPE" up to the next code 0, plus the
 *  vertices of a POLYLINE or the attributes of an INSERT that follow it. */
interface Rec { type: string; s: number; e: number; kids: Rec[] }

let P: Pairs;

function num(r: Rec, c: number, d = 0): number {
  for (let i = r.s; i < r.e; i++) if (P.code[i] === c) { const v = parseFloat(P.val[i]); return Number.isFinite(v) ? v : d; }
  return d;
}
function has(r: Rec, c: number): boolean {
  for (let i = r.s; i < r.e; i++) if (P.code[i] === c) return true;
  return false;
}
function str(r: Rec, c: number, d = ''): string {
  for (let i = r.s; i < r.e; i++) if (P.code[i] === c) return P.val[i];
  return d;
}
/** Every value of code `c`, in order. */
function all(r: Rec, c: number): number[] {
  const out: number[] = [];
  for (let i = r.s; i < r.e; i++) if (P.code[i] === c) out.push(parseFloat(P.val[i]));
  return out;
}
/** x,y pairs from codes `cx` and `cx + 10`, in order. */
function points(r: Rec, cx: number): number[] {
  const out: number[] = [];
  for (let i = r.s; i < r.e; i++) {
    if (P.code[i] === cx) out.push(parseFloat(P.val[i]), 0);
    else if (P.code[i] === cx + 10 && out.length) out[out.length - 1] = parseFloat(P.val[i]);
  }
  return out;
}
function normalOf(r: Rec): [number, number, number] {
  return [num(r, 210, 0), num(r, 220, 0), num(r, 230, 1)];
}
function planeOf(r: Rec, elevation = 0): Affine {
  const [nx, ny, nz] = normalOf(r);
  return planeToPlan(nx, ny, nz, elevation);
}

/** Cut a run of code-0 records into entities, folding VERTEX and ATTRIB
 *  records into the POLYLINE or INSERT they belong to. */
function entities(list: Rec[], from: number, stop: string[]): { recs: Rec[]; next: number } {
  const recs: Rec[] = [];
  let i = from;
  while (i < list.length && !stop.includes(list[i].type)) {
    const r = list[i++];
    if (r.type === 'POLYLINE' || r.type === 'INSERT') {
      const child = r.type === 'POLYLINE' ? 'VERTEX' : 'ATTRIB';
      while (i < list.length && list[i].type === child) r.kids.push(list[i++]);
      if (i < list.length && list[i].type === 'SEQEND' && (r.kids.length || r.type === 'POLYLINE')) i++;
    }
    recs.push(r);
  }
  return { recs, next: i };
}

// ------------------------------------------------------------- primitives

/** A colour: 0xRRGGBB, or BY_LAYER / BY_BLOCK still to be settled by the
 *  reference a block is placed with. */
const BY_LAYER = -1;
const BY_BLOCK = -2;

type Prim =
  | { k: 0; layer: string | null; color: number; xy: number[]; closed: boolean; width: number }
  | { k: 1; layer: string | null; color: number; rings: number[][]; solid: boolean }
  | {
    k: 2; layer: string | null; color: number; x: number; y: number;
    /** Baseline direction scaled by height x width factor, and the "up"
     *  direction scaled by height: they carry rotation, size, stretch and
     *  mirroring through any placement. */
    ux: number; uy: number; vx: number; vy: number;
    lines: string[]; halign: 0 | 1 | 2; valign: 0 | 1 | 2 | 3; block: boolean; pitch: number;
  };

interface Layer { rgb: number; hidden: boolean }

const LINE_PITCH = 5 / 3;
/** Points kept in the drawing at most (x and y count as two). */
const BUDGET = 12_000_000;
const MAX_DEPTH = 24;

class Reader {
  layers = new Map<string, Layer>();
  blocks = new Map<string, { base: [number, number]; recs: Rec[]; xref: boolean }>();
  compiled = new Map<string, Prim[]>();
  busy = new Set<string>();
  used = 0;
  truncated = false;

  layerRgb(name: string): number {
    return this.layers.get(name)?.rgb ?? 0x000000;
  }

  /** Layer and colour of an entity in model space (`inBlock` false) or in a
   *  block, where layer 0 and ByLayer on it are left open. */
  style(r: Rec, inBlock: boolean): { layer: string | null; color: number } {
    const name = str(r, 8, '0').trim() || '0';
    const layer = inBlock && name === '0' ? null : name;
    let color: number;
    if (has(r, 420)) color = num(r, 420) & 0xffffff;
    else {
      const c = Math.abs(Math.trunc(num(r, 62, 256)));
      if (c === 0) color = BY_BLOCK;
      else if (c === 256) color = layer === null ? BY_LAYER : this.layerRgb(layer);
      else color = aci(c);
    }
    return { layer, color };
  }

  spend(n: number): boolean {
    if (this.used + n > BUDGET) { this.truncated = true; return false; }
    this.used += n;
    return true;
  }

  stroke(out: Prim[], st: { layer: string | null; color: number }, xy: number[], closed: boolean, width = 0): void {
    if (xy.length < 4 || !this.spend(xy.length)) return;
    for (const v of xy) if (!Number.isFinite(v)) return;
    out.push({ k: 0, ...st, xy, closed, width });
  }

  fill(out: Prim[], st: { layer: string | null; color: number }, rings: number[][], solid: boolean): void {
    const kept = rings.filter((ring) => ring.length >= 6 && ring.every(Number.isFinite));
    if (!kept.length || !this.spend(kept.reduce((s, ring) => s + ring.length, 0))) return;
    out.push({ k: 1, ...st, rings: kept, solid });
  }

  // ---------------------------------------------------------- entities

  compile(recs: Rec[], inBlock: boolean, depth: number): Prim[] {
    const out: Prim[] = [];
    for (const r of recs) {
      if (this.truncated) break;
      if (!inBlock && num(r, 67) === 1) continue; // paper space: the print layout, not the drawing
      if (num(r, 60) === 1) continue; // invisible
      try {
        this.entity(r, inBlock, depth, out);
      } catch {
        /* one malformed entity does not stop the drawing */
      }
    }
    return out;
  }

  entity(r: Rec, inBlock: boolean, depth: number, out: Prim[]): void {
    const st = this.style(r, inBlock);
    switch (r.type) {
      case 'LINE':
        this.stroke(out, st, [num(r, 10), num(r, 20), num(r, 11), num(r, 21)], false);
        return;
      case 'LWPOLYLINE': return this.lwpolyline(r, st, out);
      case 'POLYLINE': return this.polyline(r, st, out);
      case 'CIRCLE': {
        const pts = arc(num(r, 10), num(r, 20), num(r, 40), 0, 2 * Math.PI);
        pts.length -= 2;
        this.stroke(out, st, mapXY(planeOf(r), pts), true);
        return;
      }
      case 'ARC': {
        const a0 = (num(r, 50) * Math.PI) / 180;
        const a1 = (num(r, 51) * Math.PI) / 180;
        this.stroke(out, st, mapXY(planeOf(r), arc(num(r, 10), num(r, 20), num(r, 40), a0, ccwTurn(a0, a1))), false);
        return;
      }
      case 'ELLIPSE': return this.ellipseEntity(r, st, out);
      case 'SPLINE': return this.spline(r, st, out);
      case 'SOLID': case 'TRACE': {
        const q = [num(r, 10), num(r, 20), num(r, 11), num(r, 21), num(r, 13, num(r, 12)), num(r, 23, num(r, 22)), num(r, 12), num(r, 22)];
        this.fill(out, st, [mapXY(planeOf(r), q)], true);
        return;
      }
      case '3DFACE': {
        const q = [num(r, 10), num(r, 20), num(r, 11), num(r, 21), num(r, 12), num(r, 22), num(r, 13, num(r, 12)), num(r, 23, num(r, 22))];
        this.stroke(out, st, q, true);
        return;
      }
      case 'LEADER':
        this.stroke(out, st, points(r, 10), false);
        return;
      case 'HATCH': return this.hatch(r, st, out);
      case 'TEXT': return this.text(r, st, out, 73);
      case 'MTEXT': return this.mtext(r, st, out);
      case 'INSERT': return this.insert(r, st, inBlock, depth, out);
      case 'DIMENSION': {
        const name = str(r, 2);
        if (name) this.place(out, this.block(name, depth + 1), IDENTITY, st);
        return;
      }
      default:
        // POINT, ATTDEF (a template, not shown), VIEWPORT, IMAGE, WIPEOUT,
        // 3D solids and regions: nothing to draw on a plan sheet.
    }
  }

  lwpolyline(r: Rec, st: { layer: string | null; color: number }, out: Prim[]): void {
    const xy: number[] = []; const bulges: number[] = [];
    for (let i = r.s; i < r.e; i++) {
      const c = P.code[i];
      if (c === 10) { xy.push(parseFloat(P.val[i]), 0); bulges.push(0); } else if (c === 20 && xy.length) xy[xy.length - 1] = parseFloat(P.val[i]);
      else if (c === 42 && bulges.length) bulges[bulges.length - 1] = parseFloat(P.val[i]);
    }
    const closed = (num(r, 70) & 1) === 1;
    const pts = bulgePolyline(xy, bulges, closed);
    this.stroke(out, st, mapXY(planeOf(r, num(r, 38)), pts), closed, num(r, 43));
  }

  polyline(r: Rec, st: { layer: string | null; color: number }, out: Prim[]): void {
    const flags = num(r, 70);
    const verts = r.kids.map((v) => ({ x: num(v, 10), y: num(v, 20), b: num(v, 42), f: num(v, 70) }));
    if (flags & 64) {
      // Polyface mesh: corner vertices, then faces naming them by number.
      const corners = verts.filter((v) => v.f & 64);
      for (const face of r.kids.filter((v) => (num(v, 70) & 192) === 128)) {
        const ids = [71, 72, 73, 74].map((c) => Math.abs(num(face, c))).filter((i) => i > 0 && i <= corners.length);
        if (ids.length >= 2) this.stroke(out, st, ids.flatMap((i) => [corners[i - 1].x, corners[i - 1].y]), true);
      }
      return;
    }
    if (flags & 16) {
      // Polygon mesh: an m by n grid of vertices, drawn as its grid lines.
      const m = num(r, 71); const n = num(r, 72);
      if (m * n !== verts.length || m < 1 || n < 1) return;
      for (let i = 0; i < m; i++) this.stroke(out, st, verts.slice(i * n, i * n + n).flatMap((v) => [v.x, v.y]), (flags & 32) === 32);
      for (let j = 0; j < n; j++) this.stroke(out, st, Array.from({ length: m }, (_, i) => verts[i * n + j]).flatMap((v) => [v.x, v.y]), (flags & 1) === 1);
      return;
    }
    // Curve-fit and spline polylines keep their frame vertices too (flag 16
    // on the vertex); only the curve is drawn.
    const keep = verts.filter((v) => !(v.f & 16));
    const closed = (flags & 1) === 1;
    const xy = keep.flatMap((v) => [v.x, v.y]);
    const width = num(r, 40) > 0 && num(r, 40) === num(r, 41) ? num(r, 40) : 0;
    if (flags & 8) { this.stroke(out, st, xy, closed); return; } // 3D polyline: world coordinates, straight segments
    const pts = bulgePolyline(xy, keep.map((v) => v.b), closed);
    this.stroke(out, st, mapXY(planeOf(r, num(r, 30)), pts), closed, width);
  }

  ellipseEntity(r: Rec, st: { layer: string | null; color: number }, out: Prim[]): void {
    const ux = num(r, 11); const uy = num(r, 21);
    const ratio = num(r, 40, 1);
    const nz = normalOf(r)[2];
    // Minor axis = normal x major axis, scaled: counter-clockwise for a
    // normal pointing up, clockwise for one pointing down.
    const s = nz < 0 ? -1 : 1;
    const vx = -uy * ratio * s; const vy = ux * ratio * s;
    const t0 = num(r, 41, 0); const t1 = num(r, 42, 2 * Math.PI);
    const full = Math.abs(t1 - t0 - 2 * Math.PI) < 1e-9 || Math.abs(t1 - t0) < 1e-12;
    const pts = ellipse(num(r, 10), num(r, 20), ux, uy, vx, vy, t0, full ? 2 * Math.PI : ccwTurn(t0, t1));
    if (full) pts.length -= 2;
    this.stroke(out, st, pts, full);
  }

  spline(r: Rec, st: { layer: string | null; color: number }, out: Prim[]): void {
    const ctrl = points(r, 10);
    const fit = points(r, 11);
    const curve = nurbs(num(r, 71, 3), all(r, 40), ctrl, all(r, 41));
    const closed = (num(r, 70) & 1) === 1;
    if (curve) this.stroke(out, st, curve, false);
    else if (fit.length >= 4) this.stroke(out, st, fit, closed);
    else this.stroke(out, st, ctrl, closed);
  }

  // ------------------------------------------------------------ hatches

  hatch(r: Rec, st: { layer: string | null; color: number }, out: Prim[]): void {
    const { code, val } = P;
    let i = r.s;
    let solid = false; let paths = 0;
    // Header: pattern, solid flag, then the number of boundary paths.
    for (; i < r.e; i++) {
      if (code[i] === 70) solid = parseInt(val[i], 10) === 1;
      if (code[i] === 91) { paths = parseInt(val[i], 10); i++; break; }
    }
    const at = (c: number) => i < r.e && code[i] === c;
    const read = (c: number): number => {
      while (i < r.e && code[i] !== c) i++;
      return i < r.e ? parseFloat(val[i++]) : 0;
    };
    const rings: number[][] = [];
    for (let p = 0; p < paths && i < r.e; p++) {
      const flags = read(92);
      const ring: number[] = [];
      const add = (pts: number[]) => {
        let j = 0;
        if (ring.length >= 2 && pts.length >= 2 && Math.abs(ring[ring.length - 2] - pts[0]) < 1e-9 && Math.abs(ring[ring.length - 1] - pts[1]) < 1e-9) j = 2;
        for (; j < pts.length; j++) ring.push(pts[j]);
      };
      if (flags & 2) {
        // Polyline path.
        const withBulge = read(72) !== 0;
        if (at(73)) i++;
        const n = read(93);
        const xy: number[] = []; const b: number[] = [];
        for (let k = 0; k < n; k++) {
          xy.push(read(10), read(20));
          b.push(withBulge && at(42) ? parseFloat(val[i++]) : 0);
        }
        add(bulgePolyline(xy, b, true));
      } else {
        const edges = read(93);
        for (let k = 0; k < edges && i < r.e; k++) {
          const type = read(72);
          if (type === 1) add([read(10), read(20), read(11), read(21)]);
          else if (type === 2) {
            const cx = read(10); const cy = read(20); const rad = read(40);
            const a0 = (read(50) * Math.PI) / 180; const a1 = (read(51) * Math.PI) / 180;
            const ccw = read(73) !== 0;
            // A clockwise edge stores its angles mirrored.
            add(ccw ? arc(cx, cy, rad, a0, ccwTurn(a0, a1)) : arc(cx, cy, rad, -a0, -ccwTurn(a0, a1)));
          } else if (type === 3) {
            const cx = read(10); const cy = read(20); const ux = read(11); const uy = read(21);
            const ratio = read(40);
            const t0 = (read(50) * Math.PI) / 180; const t1 = (read(51) * Math.PI) / 180;
            const ccw = read(73) !== 0;
            const vx = -uy * ratio; const vy = ux * ratio;
            add(ccw ? ellipse(cx, cy, ux, uy, vx, vy, t0, ccwTurn(t0, t1)) : ellipse(cx, cy, ux, uy, vx, vy, -t0, -ccwTurn(t0, t1)));
          } else if (type === 4) {
            const degree = read(94);
            const rational = read(73) !== 0;
            if (at(74)) i++;
            const nk = read(95); const nc = read(96);
            const knots: number[] = []; const ctrl: number[] = []; const w: number[] = [];
            for (let q = 0; q < nk; q++) knots.push(read(40));
            for (let q = 0; q < nc; q++) {
              ctrl.push(read(10), read(20));
              if (rational && at(42)) w.push(parseFloat(val[i++]));
            }
            // Newer files add fit points and end tangents.
            const fit: number[] = [];
            if (at(97) && i + 1 < r.e && [11, 12, 13, 72, 97].includes(code[i + 1])) {
              const nf = parseInt(val[i++], 10);
              for (let q = 0; q < nf; q++) fit.push(read(11), read(21));
              if (at(12)) i += 2;
              if (at(13)) i += 2;
            }
            add(nurbs(degree, knots, ctrl, w) ?? (fit.length >= 4 ? fit : ctrl));
          } else break;
        }
      }
      // The objects the boundary was picked from.
      if (at(97)) { const n = parseInt(val[i++], 10); for (let q = 0; q < n && at(330); q++) i++; }
      if (ring.length >= 6) rings.push(ring);
    }
    let gradient = false;
    for (let j = i; j < r.e; j++) if (code[j] === 450 && parseInt(val[j], 10) === 1) gradient = true;
    // Elevation and normal of the hatch's plane.
    const plane = planeOf(r, (() => { for (let j = r.s; j < r.e; j++) if (code[j] === 30) return parseFloat(val[j]); return 0; })());
    this.fill(out, st, rings.map((ring) => mapXY(plane, ring)), solid || gradient);
  }

  // -------------------------------------------------------------- text

  label(out: Prim[], st: { layer: string | null; color: number }, plane: Affine, x: number, y: number,
    dir: number, height: number, stretch: number, flipX: boolean, flipY: boolean,
    lines: string[], halign: 0 | 1 | 2, valign: 0 | 1 | 2 | 3, block: boolean, pitch: number): void {
    if (!(height > 0) || !lines.some((l) => l.trim())) return;
    const c = Math.cos(dir); const s = Math.sin(dir);
    const w = height * (stretch || 1) * (flipX ? -1 : 1);
    const h = height * (flipY ? -1 : 1);
    const [px, py] = mapXY(plane, [x, y]);
    const [ux, uy] = mapVec(plane, c * w, s * w);
    const [vx, vy] = mapVec(plane, -s * h, c * h);
    if (!this.spend(2)) return;
    out.push({ k: 2, ...st, x: px, y: py, ux, uy, vx, vy, lines, halign, valign, block, pitch });
  }

  /** TEXT, and ATTRIB (vertical alignment under code 74 there). */
  text(r: Rec, st: { layer: string | null; color: number }, out: Prim[], vCode: number): void {
    const value = singleLine(str(r, 1));
    let height = num(r, 40);
    let stretch = num(r, 41, 1) || 1;
    let dir = (num(r, 50) * Math.PI) / 180;
    const hj = num(r, 72); const vj = num(r, vCode);
    const gen = num(r, 71);
    let x = num(r, 10); let y = num(r, 20);
    let halign: 0 | 1 | 2 = 0; let valign: 0 | 1 | 2 | 3 = 0;
    if (hj || vj) {
      // Some writers leave out the second point when it equals the first.
      const x2 = has(r, 11) ? num(r, 11) : x; const y2 = has(r, 11) ? num(r, 21) : y;
      if (hj === 3 || hj === 5) {
        // Aligned / fit: the text runs from the first point to the second.
        const run = Math.hypot(x2 - x, y2 - y);
        const natural = Math.max(1, value.length) * GLYPH_ADVANCE;
        if (run > 0) {
          dir = Math.atan2(y2 - y, x2 - x);
          if (hj === 3) height = run / natural; else stretch = run / (natural * height || 1);
        }
      } else {
        x = x2; y = y2;
        if (hj === 4) { halign = 1; valign = 2; } else { halign = Math.min(2, Math.max(0, hj)) as 0 | 1 | 2; valign = Math.min(3, Math.max(0, vj)) as 0 | 1 | 2 | 3; }
      }
    }
    this.label(out, st, planeOf(r), x, y, dir, height, stretch, (gen & 2) === 2, (gen & 4) === 4, [value], halign, valign, false, LINE_PITCH);
  }

  mtext(r: Rec, st: { layer: string | null; color: number }, out: Prim[]): void {
    let raw = '';
    for (let i = r.s; i < r.e; i++) if (P.code[i] === 3 || P.code[i] === 1) raw += P.val[i];
    const height = num(r, 40);
    const [nx, ny, nz] = normalOf(r);
    let dx: number; let dy: number;
    if (has(r, 11)) { dx = num(r, 11); dy = num(r, 21); } else {
      const a = (num(r, 50) * Math.PI) / 180;
      [dx, dy] = mapVec(planeToPlan(nx, ny, nz), Math.cos(a), Math.sin(a));
    }
    const len = Math.hypot(dx, dy) || 1;
    dx /= len; dy /= len;
    // Insertion point and direction are in world coordinates already; the
    // text reads mirrored when its plane faces down.
    const mirrored = nz < 0;
    const att = Math.min(9, Math.max(1, num(r, 71, 1)));
    const lines = wrap(paragraphLines(raw), num(r, 41), height);
    const valign = (3 - Math.floor((att - 1) / 3)) as 1 | 2 | 3;
    this.label(out, st, IDENTITY, num(r, 10), num(r, 20), Math.atan2(dy, dx), height, 1, false, mirrored, lines,
      ((att - 1) % 3) as 0 | 1 | 2, valign, true, LINE_PITCH * (num(r, 44, 1) || 1));
  }

  // ------------------------------------------------------------- blocks

  block(name: string, depth: number): Prim[] {
    const done = this.compiled.get(name);
    if (done) return done;
    const def = this.blocks.get(name);
    if (!def || def.xref || this.busy.has(name) || depth > MAX_DEPTH) return [];
    this.busy.add(name);
    const prims = this.compile(def.recs, true, depth);
    this.busy.delete(name);
    // Block geometry is stored relative to the block's base point.
    if (def.base[0] || def.base[1]) {
      const m = translate(-def.base[0], -def.base[1]);
      for (const p of prims) moveInPlace(p, m);
    }
    this.compiled.set(name, prims);
    return prims;
  }

  insert(r: Rec, st: { layer: string | null; color: number }, inBlock: boolean, depth: number, out: Prim[]): void {
    const prims = this.block(str(r, 2), depth + 1);
    const sx = num(r, 41, 1) || 1; const sy = num(r, 42, 1) || 1;
    const rot = (num(r, 50) * Math.PI) / 180;
    const cols = Math.max(1, Math.trunc(num(r, 70, 1))); const rows = Math.max(1, Math.trunc(num(r, 71, 1)));
    const dc = num(r, 44); const dr = num(r, 45);
    const base = compose(planeOf(r), compose(translate(num(r, 10), num(r, 20)), rotate(rot)));
    if (prims.length && cols * rows <= 10_000) {
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          const m = compose(base, compose(translate(col * dc, row * dr), scale(sx, sy)));
          this.place(out, prims, m, st);
          if (this.truncated) return;
        }
      }
    }
    // Attribute values sit in the space the reference is in, not the block.
    for (const a of r.kids) {
      if (num(a, 70) & 1) continue; // invisible attribute
      try { this.text(a, this.style(a, inBlock), out, 74); } catch { /* skip */ }
    }
  }

  /** Copies of block geometry through `m`, with layer 0 and ByBlock taking
   *  the reference's layer and colour. */
  place(out: Prim[], prims: Prim[], m: Affine, ref: { layer: string | null; color: number }): void {
    const widthScale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
    for (const p of prims) {
      const layer = p.layer ?? ref.layer;
      const color = p.color === BY_BLOCK ? ref.color : p.color === BY_LAYER ? (ref.layer === null ? BY_LAYER : this.layerRgb(ref.layer)) : p.color;
      if (p.k === 0) {
        if (!this.spend(p.xy.length)) return;
        out.push({ ...p, layer, color, xy: mapXY(m, p.xy.slice()), width: p.width * widthScale });
      } else if (p.k === 1) {
        if (!this.spend(p.rings.reduce((s, ring) => s + ring.length, 0))) return;
        out.push({ ...p, layer, color, rings: p.rings.map((ring) => mapXY(m, ring.slice())) });
      } else {
        if (!this.spend(2)) return;
        const [x, y] = mapXY(m, [p.x, p.y]);
        const [ux, uy] = mapVec(m, p.ux, p.uy);
        const [vx, vy] = mapVec(m, p.vx, p.vy);
        out.push({ ...p, layer, color, x, y, ux, uy, vx, vy });
      }
    }
  }
}

function moveInPlace(p: Prim, m: Affine): void {
  if (p.k === 0) mapXY(m, p.xy);
  else if (p.k === 1) for (const ring of p.rings) mapXY(m, ring);
  else { const [x, y] = mapXY(m, [p.x, p.y]); p.x = x; p.y = y; }
}

// ------------------------------------------------------------------- main

export function readDxf(text: string): Drawing {
  P = pairs(text);
  const list: Rec[] = [];
  for (let i = 0; i < P.n; i++) {
    if (P.code[i] !== 0) continue;
    if (list.length) list[list.length - 1].e = i;
    list.push({ type: P.val[i].trim(), s: i + 1, e: P.n, kids: [] });
  }

  const reader = new Reader();
  let version = ''; let units = 0; let codePage = '';
  let model: Rec[] = [];
  for (let i = 0; i < list.length; i++) {
    if (list[i].type !== 'SECTION') continue;
    const name = str(list[i], 2).trim();
    if (name === 'HEADER') {
      const h = list[i];
      for (let j = h.s; j < h.e; j++) {
        if (P.code[j] !== 9) continue;
        const v = P.val[j].trim();
        if (v === '$ACADVER' && P.code[j + 1] === 1) version = P.val[j + 1].trim();
        if (v === '$INSUNITS' && P.code[j + 1] === 70) units = parseInt(P.val[j + 1], 10) || 0;
        if (v === '$DWGCODEPAGE' && P.code[j + 1] === 3) codePage = P.val[j + 1].trim();
      }
    } else if (name === 'TABLES') {
      for (let j = i + 1; j < list.length && list[j].type !== 'ENDSEC'; j++) {
        const t = list[j];
        if (t.type !== 'LAYER') continue;
        const layer = str(t, 2).trim();
        const c = Math.trunc(num(t, 62, 7));
        const rgb = has(t, 420) ? num(t, 420) & 0xffffff : aci(Math.abs(c) || 7);
        const off = c < 0; const frozen = (num(t, 70) & 1) === 1;
        reader.layers.set(layer, { rgb, hidden: off || frozen || layer.toLowerCase() === 'defpoints' });
      }
    } else if (name === 'BLOCKS') {
      let j = i + 1;
      while (j < list.length && list[j].type !== 'ENDSEC') {
        const b = list[j];
        if (b.type !== 'BLOCK') { j++; continue; }
        const { recs, next } = entities(list, j + 1, ['ENDBLK', 'ENDSEC']);
        const blockName = str(b, 2) || str(b, 3);
        reader.blocks.set(blockName, { base: [num(b, 10), num(b, 20)], recs, xref: (num(b, 70) & 4) === 4 });
        j = next + 1;
      }
    } else if (name === 'ENTITIES') {
      model = entities(list, i + 1, ['ENDSEC']).recs;
    }
  }

  const prims = reader.compile(model, false, 0);
  return assemble(prims, reader, version, units, codePage);
}

/** Final lists, layers numbered in the order met, and the extent. */
function assemble(prims: Prim[], reader: Reader, version: string, units: number, codePage: string): Drawing {
  const index = new Map<string, number>();
  const layers: string[] = [];
  const idx = (name: string) => {
    let k = index.get(name);
    if (k === undefined) { k = layers.length; layers.push(name); index.set(name, k); }
    return k;
  };
  const strokes: Stroke[] = []; const fills: Fill[] = []; const labels: Label[] = [];
  for (const p of prims) {
    const layer = idx(p.layer ?? '0');
    const rgb = p.color < 0 ? (p.color === BY_LAYER ? reader.layerRgb(p.layer ?? '0') : 0x000000) : p.color;
    if (p.k === 0) strokes.push(p.width > 0 ? { layer, rgb, xy: p.xy, closed: p.closed, width: p.width } : { layer, rgb, xy: p.xy, closed: p.closed });
    else if (p.k === 1) fills.push({ layer, rgb, rings: p.rings, solid: p.solid });
    else {
      const height = Math.hypot(p.vx, p.vy);
      const across = Math.hypot(p.ux, p.uy);
      if (!(height > 0) || !(across > 0)) continue;
      const mirrored = p.ux * p.vy - p.uy * p.vx < 0;
      labels.push({
        layer, rgb, x: p.x, y: p.y, angle: Math.atan2(p.uy, p.ux), height,
        stretch: (across / height) * (mirrored ? -1 : 1), lines: p.lines,
        halign: p.halign, valign: p.valign, block: p.block, pitch: p.pitch,
      });
    }
  }
  // A drawing in a Central European language (by its code page, or by
  // letters written correctly elsewhere in it) gets its misread letters
  // back: survey maps often carry "Dzia³ka" for "Działka".
  if (/1250/.test(codePage) || labels.some((l) => l.lines.some((s) => CENTRAL_EUROPEAN_LETTERS.test(s)))) {
    for (const l of labels) l.lines = l.lines.map(centralEuropean);
  }
  const hidden = layers.filter((l) => reader.layers.get(l)?.hidden);
  const d: Drawing = { version, units, layers, hidden, strokes, fills, labels, extent: emptyBox(), truncated: reader.truncated };
  d.extent = extentOf(d);
  return d;
}

/**
 * Where the drawing is: the box around everything on the layers that show,
 * unless a few objects lie far from the rest, in which case those are left
 * out. "Far" is judged from where most of the drawing lies: the middle 98%
 * of objects, widened by half its size on every side.
 */
function extentOf(d: Drawing): Box {
  const hidden = new Set(d.hidden.map((l) => d.layers.indexOf(l)));
  const boxes: Box[] = [];
  const take = (layer: number, b: Box) => { if (!hidden.has(layer) && Number.isFinite(b.minX)) boxes.push(b); };
  for (const s of d.strokes) take(s.layer, boxOfXY(s.xy));
  for (const f of d.fills) take(f.layer, f.rings.reduce((b, ring) => boxOfXY(ring, b), emptyBox()));
  for (const l of d.labels) take(l.layer, boxOfLabel(l));
  if (!boxes.length && (hidden.size || d.strokes.length)) {
    // Everything is on switched-off layers: frame it all anyway.
    for (const s of d.strokes) boxes.push(boxOfXY(s.xy));
    for (const l of d.labels) boxes.push(boxOfLabel(l));
  }
  const full = emptyBox();
  for (const b of boxes) { grow(full, b.minX, b.minY); grow(full, b.maxX, b.maxY); }
  if (!Number.isFinite(full.minX)) return { minX: 0, minY: 0, maxX: 1, maxY: 1 };
  let box = full;
  if (boxes.length >= 20) {
    const cx = boxes.map((b) => (b.minX + b.maxX) / 2).sort((a, b) => a - b);
    const cy = boxes.map((b) => (b.minY + b.maxY) / 2).sort((a, b) => a - b);
    const q = (arr: number[], f: number) => arr[Math.min(arr.length - 1, Math.max(0, Math.round(f * (arr.length - 1))))];
    const x0 = q(cx, 0.01); const x1 = q(cx, 0.99); const y0 = q(cy, 0.01); const y1 = q(cy, 0.99);
    const w = Math.max(x1 - x0, y1 - y0, 1e-9);
    const lo = { x: x0 - w / 2, y: y0 - w / 2 }; const hi = { x: x1 + w / 2, y: y1 + w / 2 };
    const core = emptyBox();
    for (const b of boxes) {
      const mx = (b.minX + b.maxX) / 2; const my = (b.minY + b.maxY) / 2;
      if (mx >= lo.x && mx <= hi.x && my >= lo.y && my <= hi.y) { grow(core, b.minX, b.minY); grow(core, b.maxX, b.maxY); }
    }
    if (Number.isFinite(core.minX)) box = core;
  }
  if (box.maxX - box.minX < 1e-9) { box.minX -= 0.5; box.maxX += 0.5; }
  if (box.maxY - box.minY < 1e-9) { box.minY -= 0.5; box.maxY += 0.5; }
  return box;
}
