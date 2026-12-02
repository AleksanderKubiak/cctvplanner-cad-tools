// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 CCTVplanner.io. Part of the free CAD tools at
// cctvplanner.io/tools. This program is free software: you can redistribute
// it and/or modify it under the terms of the GNU General Public License,
// version 3 or (at your option) any later version.
/**
 * A drawing written out as SVG, PDF, PNG or JPG: what the viewer shows
 * (same colours, areas and labels, same layers switched off), framed either
 * to the whole drawing or to the window that was on screen.
 */
import {
  PDFDocument, PDFOperator, PDFOperatorNames, type PDFFont, type PDFName,
  pushGraphicsState, popGraphicsState, setLineWidth, setLineCap, setLineJoin, setGraphicsState,
  setStrokingRgbColor, setFillingRgbColor, moveTo, lineTo, closePath, stroke, rectangle, clip, endPath,
  beginText, endText, setFontAndSize, setTextMatrix, showText, LineCapStyle, LineJoinStyle,
} from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { ink } from './aci';
import { type Box, type Drawing, type Label, type Visibility, CAP_OVER_EM, baselines, boxOfLabel, boxOfXY, css, emptyBox, visibleLayers } from './model';
import { TINT_ALPHA, buildScene, renderScene } from './draw';

/** A window onto the drawing, in drawing units. Null is the whole drawing. */
export type Area = Box | null;

/** The whole drawing gets a 2% margin, since its extent counts where a
 *  label starts but not how far its letters reach. */
function frameOf(d: Drawing, area: Area): Box {
  if (area) return area;
  const b = d.extent;
  const m = 0.02 * Math.max(b.maxX - b.minX, b.maxY - b.minY);
  return { minX: b.minX - m, minY: b.minY - m, maxX: b.maxX + m, maxY: b.maxY + m };
}

const meets = (a: Box, b: Box) => a.maxX >= b.minX && a.minX <= b.maxX && a.maxY >= b.minY && a.minY <= b.maxY;

/** What is drawn: visible layers, and inside the frame when it is a window. */
function selection(d: Drawing, visibility: Visibility, frame: Box, window: boolean) {
  const show = visibleLayers(d, visibility);
  const fits = (layer: number, b: () => Box) => show[layer] && (!window || meets(b(), frame));
  return {
    fills: d.fills.filter((f) => fits(f.layer, () => f.rings.reduce((acc, ring) => boxOfXY(ring, acc), emptyBox()))),
    strokes: d.strokes.filter((s) => fits(s.layer, () => boxOfXY(s.xy))),
    labels: d.labels.filter((l) => fits(l.layer, () => boxOfLabel(l))),
  };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const r2 = (v: number) => String(Math.round(v * 100) / 100);

// ------------------------------------------------------------------- SVG

/** SVG, 4000 units on the long side, one group per layer. */
export function toSvg(d: Drawing, visibility: Visibility, area: Area = null): string {
  const frame = frameOf(d, area);
  const fw = frame.maxX - frame.minX; const fh = frame.maxY - frame.minY;
  const s = 4000 / Math.max(fw, fh);
  const W = Math.max(1, Math.round(fw * s)); const H = Math.max(1, Math.round(fh * s));
  const X = (x: number) => r2((x - frame.minX) * s);
  const Y = (y: number) => r2((frame.maxY - y) * s);
  const path = (xy: number[], closed: boolean) => {
    let out = `M${X(xy[0])} ${Y(xy[1])}`;
    for (let i = 2; i + 1 < xy.length; i += 2) out += `L${X(xy[i])} ${Y(xy[i + 1])}`;
    return closed ? `${out}Z` : out;
  };
  const sel = selection(d, visibility, frame, Boolean(area));
  const groups = new Map<number, string[]>();
  const into = (layer: number) => { let g = groups.get(layer); if (!g) { g = []; groups.set(layer, g); } return g; };

  for (const f of sel.fills) {
    into(f.layer).push(`<path d="${f.rings.map((ring) => path(ring, true)).join('')}" fill="${css(f.rgb)}"${f.solid ? '' : ` fill-opacity="${TINT_ALPHA}"`} fill-rule="evenodd"/>`);
  }
  const plain = new Map<number, Map<number, string[]>>();
  for (const st of sel.strokes) {
    if (st.width && st.width * s > 1) {
      into(st.layer).push(`<path d="${path(st.xy, st.closed)}" fill="none" stroke="${css(ink(st.rgb))}" stroke-width="${r2(st.width * s)}"/>`);
      continue;
    }
    let byColor = plain.get(st.layer);
    if (!byColor) { byColor = new Map(); plain.set(st.layer, byColor); }
    const list = byColor.get(st.rgb) ?? [];
    list.push(path(st.xy, st.closed));
    byColor.set(st.rgb, list);
  }
  for (const [layer, byColor] of plain) {
    for (const [rgb, ds] of byColor) into(layer).push(`<path d="${ds.join('')}" fill="none" stroke="${css(ink(rgb))}" stroke-width="1" vector-effect="non-scaling-stroke"/>`);
  }
  for (const l of sel.labels) {
    const cap = l.height * s;
    if (cap <= 0) continue;
    const cos = Math.cos(-l.angle); const sin = Math.sin(-l.angle);
    const ys = baselines(l, cap);
    const anchor = l.halign === 1 ? 'middle' : l.halign === 2 ? 'end' : 'start';
    const spans = l.lines.map((line, i) => `<tspan x="0" y="${r2(ys[i])}">${esc(line)}</tspan>`).join('');
    const m = [cos * l.stretch, sin * l.stretch, -sin, cos].map((v) => String(Math.round(v * 1e6) / 1e6));
    into(l.layer).push(`<text transform="matrix(${m.join(' ')} ${X(l.x)} ${Y(l.y)})" font-size="${r2(cap / CAP_OVER_EM)}" text-anchor="${anchor}" fill="${css(ink(l.rgb))}">${spans}</text>`);
  }
  const body = [...groups.keys()].sort((a, b) => a - b)
    .map((layer) => `<g id="layer-${layer}" data-layer="${esc(d.layers[layer])}">\n${groups.get(layer)!.join('\n')}\n</g>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="Arial, Helvetica, sans-serif" stroke-linecap="round" stroke-linejoin="round">
<rect width="100%" height="100%" fill="#ffffff"/>
${body}
</svg>
`;
}

// ----------------------------------------------------------------- image

/** PNG or JPG, `longSide` pixels on the long side, kept under the 16 M
 *  pixel canvas iOS Safari allows. */
export async function toImage(d: Drawing, visibility: Visibility, longSide: number, type: 'image/png' | 'image/jpeg', area: Area = null): Promise<Blob> {
  const frame = frameOf(d, area);
  const fw = frame.maxX - frame.minX; const fh = frame.maxY - frame.minY;
  let w = fw >= fh ? longSide : Math.max(1, Math.round((longSide * fw) / fh));
  let h = fw >= fh ? Math.max(1, Math.round((longSide * fh) / fw)) : longSide;
  if (w * h > 16_000_000) { const f = Math.sqrt(16_000_000 / (w * h)); w = Math.floor(w * f); h = Math.floor(h * f); }
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  const k = Math.min(w / fw, h / fh);
  renderScene(ctx, buildScene(d, visibility, frame), { k, ox: (w - fw * k) / 2, oy: (h - fh * k) / 2 }, w, h,
    { hairline: Math.max(1, longSide / 4000), minText: 3 });
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode'))), type, 0.92));
}

// ------------------------------------------------------------------- PDF

/** ISO paper in points, portrait. */
export const PAPER: Record<string, [number, number]> = {
  A4: [595.28, 841.89], A3: [841.89, 1190.55], A2: [1190.55, 1683.78], A1: [1683.78, 2383.94], A0: [2383.94, 3370.39],
};

const rgb01 = (c: number) => [((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255] as const;

/** Vector PDF on one ISO sheet, turned to suit the drawing, 10 mm margins. */
export async function toPdf(d: Drawing, visibility: Visibility, paper: string, title: string, area: Area = null): Promise<Uint8Array> {
  const frame = frameOf(d, area);
  const fw = frame.maxX - frame.minX; const fh = frame.maxY - frame.minY;
  const sel = selection(d, visibility, frame, Boolean(area));
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(title);
  doc.setCreator('CCTVplanner.io CAD tools');
  doc.setProducer('cctvplanner.io/tools');
  const fontBytes = await fetch(new URL('/tools/fonts/Roboto-Regular.ttf', location.href)).then((r) => r.arrayBuffer());
  const font = await doc.embedFont(fontBytes, { subset: true });
  // pdf-lib draws a character the font lacks as an empty box without any
  // complaint, so coverage is checked here and such a line is left out.
  const face = fontkit.create(new Uint8Array(fontBytes)) as unknown as { hasGlyphForCodePoint(c: number): boolean };
  const covers = (text: string) => [...text].every((ch) => /\s/.test(ch) || face.hasGlyphForCodePoint(ch.codePointAt(0)!));

  const [pw0, ph0] = PAPER[paper] ?? PAPER.A3;
  const landscape = fw >= fh;
  const pw = landscape ? ph0 : pw0; const ph = landscape ? pw0 : ph0;
  const page = doc.addPage([pw, ph]);
  const margin = 28.35;
  const s = Math.min((pw - 2 * margin) / fw, (ph - 2 * margin) / fh);
  const ox = (pw - fw * s) / 2; const oy = (ph - fh * s) / 2;
  // Paper and drawing both have y pointing up.
  const PX = (x: number) => ox + (x - frame.minX) * s;
  const PY = (y: number) => oy + (y - frame.minY) * s;

  const ops: PDFOperator[] = [
    pushGraphicsState(), rectangle(ox, oy, fw * s, fh * s), clip(), endPath(),
    setLineCap(LineCapStyle.Round), setLineJoin(LineJoinStyle.Round),
  ];
  const trace = (xy: number[], closed: boolean) => {
    ops.push(moveTo(PX(xy[0]), PY(xy[1])));
    for (let i = 2; i + 1 < xy.length; i += 2) ops.push(lineTo(PX(xy[i]), PY(xy[i + 1])));
    if (closed) ops.push(closePath());
  };
  const tint = page.node.newExtGState('Tint', doc.context.obj({ Type: 'ExtGState', ca: TINT_ALPHA, CA: TINT_ALPHA }));
  for (const f of sel.fills) {
    ops.push(pushGraphicsState());
    if (!f.solid) ops.push(setGraphicsState(tint));
    ops.push(setFillingRgbColor(...rgb01(f.rgb)));
    for (const ring of f.rings) trace(ring, true);
    ops.push(PDFOperator.of(PDFOperatorNames.FillEvenOdd), popGraphicsState());
  }
  const hair = 0.25;
  for (const st of sel.strokes) {
    if (st.xy.length < 4) continue;
    ops.push(setStrokingRgbColor(...rgb01(ink(st.rgb))), setLineWidth(st.width && st.width * s > hair ? st.width * s : hair));
    trace(st.xy, st.closed);
    ops.push(stroke());
  }
  const key = page.node.newFontDictionary(font.name, font.ref);
  writeLabels(ops, sel.labels, font, key, covers, s, PX, PY);
  ops.push(popGraphicsState());
  // In slices: a large drawing is hundreds of thousands of operators, more
  // than one call takes as arguments.
  for (let i = 0; i < ops.length; i += 4096) page.pushOperators(...ops.slice(i, i + 4096));
  return doc.save();
}

function writeLabels(ops: PDFOperator[], labels: Label[], font: PDFFont, key: PDFName, covers: (t: string) => boolean,
  s: number, PX: (x: number) => number, PY: (y: number) => number): void {
  for (const l of labels) {
    const cap = l.height * s;
    if (cap < 0.6) continue;
    const size = cap / CAP_OVER_EM;
    const cos = Math.cos(l.angle); const sin = Math.sin(l.angle);
    const ys = baselines(l, cap);
    const ax = PX(l.x); const ay = PY(l.y);
    l.lines.forEach((line, i) => {
      if (!line.trim() || !covers(line)) return;
      let w: number;
      try { w = font.widthOfTextAtSize(line, size); } catch { return; }
      // Text space: x along the baseline (stretched), y up across it.
      const tx = l.halign === 1 ? -w / 2 : l.halign === 2 ? -w : 0;
      const ty = -ys[i];
      const e = ax + tx * cos * l.stretch - ty * sin;
      const f = ay + tx * sin * l.stretch + ty * cos;
      ops.push(
        beginText(), setFillingRgbColor(...rgb01(ink(l.rgb))), setFontAndSize(key, size),
        setTextMatrix(cos * l.stretch, sin * l.stretch, -sin, cos, e, f),
        showText(font.encodeText(line)), endText(),
      );
    });
  }
}
