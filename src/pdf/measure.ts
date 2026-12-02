// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 CCTVplanner.io. Part of the free CAD tools at
// cctvplanner.io/tools. This program is free software: you can redistribute
// it and/or modify it under the terms of the GNU General Public License,
// version 3 or (at your option) any later version.
/**
 * Measuring on a PDF plan: set the scale (the drawing's 1:N, or two clicks on
 * a known length), then measure distances and areas or write notes, and save
 * the PDF with everything drawn on it. The file stays in the browser.
 */
import type { PDFDocumentProxy, PageViewport } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { $, M, LOCALE, PAGE, show, escHtml, setStatus, save, wireDrop, resetSheet, ZOOM_ICONS } from '../ui';

/** PDF.js loads when a file is chosen, pdf-lib when the PDF is saved. */
async function loadPdfjs() {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  return pdfjs;
}

type Pt = { x: number; y: number };
type Item =
  | { kind: 'distance'; pts: Pt[] }
  | { kind: 'area'; pts: Pt[] }
  | { kind: 'text'; at: Pt; text: string };
type Mode = 'pan' | 'distance' | 'area' | 'text' | 'calibrate';

const SCALES = [10, 20, 25, 50, 75, 100, 200, 250, 500, 1000, 2000];
/** One PDF point on paper, in metres. */
const PT_M = 0.0254 / 72;
const SIGNUP = `${PAGE.lang === 'en' ? '' : `/${PAGE.lang}`}/auth?mode=signup&redirect=/cctv-design&utm_source=cad-tools&utm_medium=referral&utm_campaign=measure-pdf&utm_content=panel`;
const COLOR = '#d0263f';
const FONT = '"IBM Plex Sans", system-ui, sans-serif';

export function initMeasure(): void {
  let fileBytes: ArrayBuffer | null = null;
  let fileName = 'plan';
  let doc: PDFDocumentProxy | null = null;
  let pageNo = 1;
  let viewport: PageViewport | null = null;
  let bitmap: HTMLCanvasElement | null = null;
  /** device px = page pt * k + o */
  let k = 1; let ox = 0; let oy = 0;
  let metresPerPt: number | null = null;
  let mode: Mode = 'pan';
  let draft: Pt[] = [];
  let cursor: Pt | null = null;
  let pendingText: Pt | null = null;
  const items = new Map<number, Item[]>();
  const pageItems = () => { if (!items.has(pageNo)) items.set(pageNo, []); return items.get(pageNo)!; };
  let canvas: HTMLCanvasElement;
  let ctx: CanvasRenderingContext2D;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  let keysWired = false;

  const unit = () => (($('unit') as HTMLSelectElement | null)?.value === 'ft' ? 'ft' : 'm');
  // Latin digits everywhere: the numbers also go into the saved PDF, whose
  // font has no Arabic-Indic or other native digits.
  const NUM = `${LOCALE}-u-nu-latn`;
  const len = (m: number) => (unit() === 'ft' ? `${(m / 0.3048).toLocaleString(NUM, { maximumFractionDigits: 2 })} ft` : `${m.toLocaleString(NUM, { maximumFractionDigits: 2 })} m`);
  const area = (m2: number) => (unit() === 'ft' ? `${(m2 / 0.09290304).toLocaleString(NUM, { maximumFractionDigits: 1 })} ft²` : `${m2.toLocaleString(NUM, { maximumFractionDigits: 2 })} m²`);
  const dist = (a: Pt, b: Pt) => Math.hypot(b.x - a.x, b.y - a.y);
  const pathLen = (pts: Pt[], closed = false) => pts.reduce((s, p, i) => (i ? s + dist(pts[i - 1], p) : s), 0) + (closed && pts.length > 2 ? dist(pts[pts.length - 1], pts[0]) : 0);
  const polyArea = (pts: Pt[]) => Math.abs(pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p.x * q.y - q.x * p.y; }, 0) / 2);
  const label = (it: Item): string => {
    if (it.kind === 'text') return it.text;
    if (!metresPerPt) return '';
    if (it.kind === 'distance') return len(pathLen(it.pts) * metresPerPt);
    return `${area(polyArea(it.pts) * metresPerPt * metresPerPt)} (${M.perimeter} ${len(pathLen(it.pts, true) * metresPerPt)})`;
  };
  /** The same label with numbers only, for a PDF font without the page's script. */
  const plainLabel = (it: Item): string => (it.kind === 'area' && metresPerPt
    ? `${area(polyArea(it.pts) * metresPerPt * metresPerPt)} (${len(pathLen(it.pts, true) * metresPerPt)})`
    : label(it));

  const local = (e: { clientX: number; clientY: number }): Pt => {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) * dpr, y: (e.clientY - r.top) * dpr };
  };
  const toPage = (p: Pt): Pt => ({ x: (p.x - ox) / k, y: (p.y - oy) / k });
  const toDev = (p: Pt): Pt => ({ x: p.x * k + ox, y: p.y * k + oy });

  function fit() {
    if (!viewport) return;
    const pad = 14 * dpr;
    k = Math.min((canvas.width - 2 * pad) / viewport.width, (canvas.height - 2 * pad) / viewport.height);
    ox = (canvas.width - viewport.width * k) / 2;
    oy = (canvas.height - viewport.height * k) / 2;
    draw();
  }
  function zoomAt(x: number, y: number, f: number) {
    const nk = Math.min(Math.max(k * f, 0.05), 80); const g = nk / k;
    ox = x - (x - ox) * g; oy = y - (y - oy) * g; k = nk; draw();
  }

  let frame = 0;
  const draw = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; paint(); }); };
  function paint() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#e9edf2';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (!bitmap || !viewport) return;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, ox, oy, viewport.width * k, viewport.height * k);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const font = `500 ${13 * dpr}px ${FONT}`;
    const tag = (text: string, at: Pt) => {
      ctx.font = font;
      const w = ctx.measureText(text).width + 10 * dpr;
      ctx.fillStyle = 'rgba(255,255,255,0.94)';
      ctx.fillRect(at.x + 6 * dpr, at.y - 20 * dpr, w, 22 * dpr);
      ctx.fillStyle = COLOR;
      ctx.fillText(text, at.x + 11 * dpr, at.y - 5 * dpr);
    };
    const shape = (pts: Pt[], closed: boolean, dashed = false) => {
      if (!pts.length) return;
      const d = pts.map(toDev);
      ctx.beginPath();
      ctx.moveTo(d[0].x, d[0].y);
      for (const p of d.slice(1)) ctx.lineTo(p.x, p.y);
      if (closed) { ctx.closePath(); ctx.fillStyle = 'rgba(208,38,63,0.12)'; ctx.fill(); }
      ctx.setLineDash(dashed ? [6 * dpr, 4 * dpr] : []);
      ctx.strokeStyle = COLOR; ctx.lineWidth = 2 * dpr; ctx.stroke();
      ctx.setLineDash([]);
      for (const p of d) { ctx.beginPath(); ctx.arc(p.x, p.y, 3.2 * dpr, 0, Math.PI * 2); ctx.fillStyle = COLOR; ctx.fill(); }
    };
    for (const it of pageItems()) {
      if (it.kind === 'text') { ctx.font = `500 ${15 * dpr}px ${FONT}`; ctx.fillStyle = COLOR; const d = toDev(it.at); ctx.fillText(it.text, d.x, d.y); continue; }
      shape(it.pts, it.kind === 'area');
      const lbl = label(it);
      if (lbl) tag(lbl, toDev(it.pts[it.pts.length - 1]));
    }
    if (draft.length && (mode === 'distance' || mode === 'area' || mode === 'calibrate')) {
      const pts = cursor ? [...draft, cursor] : draft;
      shape(pts, mode === 'area' && pts.length > 2, true);
      if (metresPerPt && mode !== 'calibrate' && pts.length > 1) {
        tag(mode === 'distance' ? len(pathLen(pts) * metresPerPt) : area(polyArea(pts) * metresPerPt * metresPerPt), toDev(pts[pts.length - 1]));
      }
    }
  }

  function renderList() {
    const list = $('items');
    const its = pageItems();
    list.innerHTML = its.length
      ? its.map((it, i) => `<li><span>${escHtml(label(it))}</span><button type="button" class="x" data-del="${i}" aria-label="${M.remove}" title="${M.remove}">×</button></li>`).join('')
      : `<li class="muted">${M.empty}</li>`;
    list.querySelectorAll<HTMLButtonElement>('[data-del]').forEach((b) => b.addEventListener('click', () => { its.splice(Number(b.dataset.del), 1); renderList(); draw(); }));
  }

  function setMode(m: Mode) {
    mode = m; draft = []; cursor = null; pendingText = null;
    show($('text-entry'), false);
    show($('finish-row'), m === 'distance' || m === 'area');
    document.querySelectorAll<HTMLButtonElement>('.mode').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
    $('hint').textContent = m === 'pan' ? M.hintPan : m === 'text' ? M.hintText : m === 'calibrate' ? M.calibHint : M.hintDist;
    $('warn').textContent = (m === 'distance' || m === 'area') && !metresPerPt ? M.needScale : '';
    canvas.style.cursor = m === 'pan' ? 'grab' : 'crosshair';
    draw();
  }

  function finish() {
    if (mode === 'distance' && draft.length >= 2) pageItems().push({ kind: 'distance', pts: draft });
    if (mode === 'area' && draft.length >= 3) pageItems().push({ kind: 'area', pts: draft });
    draft = []; cursor = null; renderList(); draw();
  }

  async function renderPage() {
    if (!doc) return;
    const page = await doc.getPage(pageNo);
    viewport = page.getViewport({ scale: 1 });
    // As sharp as the canvas limit allows: up to ~6 px per point, 16 M pixels.
    const res = Math.min(6, Math.sqrt(16_000_000 / (viewport.width * viewport.height)));
    const v = page.getViewport({ scale: res });
    bitmap = document.createElement('canvas');
    bitmap.width = Math.floor(v.width); bitmap.height = Math.floor(v.height);
    await page.render({ canvasContext: bitmap.getContext('2d')!, viewport: v }).promise;
    fit(); renderList();
  }

  function buildWorkspace(name: string, pages: number) {
    $('tool').classList.add('working');
    const stage = $('stage');
    stage.innerHTML = `<canvas aria-label="${escHtml(name)}"></canvas>
      <div class="zoom"><button type="button" id="z-in" aria-label="+">${ZOOM_ICONS.in}</button><button type="button" id="z-out" aria-label="-">${ZOOM_ICONS.out}</button><button type="button" id="z-fit" aria-label="1:1">${ZOOM_ICONS.fit}</button></div>
      <p class="hint" id="hint">${M.hintPan}</p>`;
    show(stage, true);
    const cta = document.querySelector('.cta-text');
    const panel = $('panel');
    panel.innerHTML = `
      <div class="pbox">
        <div class="psec"><p class="file-name">${escHtml(name)}</p></div>
        <div class="psec">
          ${pages > 1 ? `<label class="opt">${M.page} <select id="page">${Array.from({ length: pages }, (_, i) => `<option value="${i + 1}">${i + 1} / ${pages}</option>`).join('')}</select></label>` : ''}
          <label class="opt">${M.scale} <select id="scale"><option value="">${M.scaleNone}</option>${SCALES.map((n) => `<option value="${n}">1:${n}</option>`).join('')}<option value="cal">${M.calibrate}</option></select></label>
          <div class="calib" id="calib" hidden>
            <p class="small">${M.calibHint}</p>
            <label class="opt" id="calib-len" hidden>${M.known} <span><input id="calib-value" type="number" min="0" step="any" inputmode="decimal" style="width:90px" /> <span class="unit-label"></span> <button type="button" class="btn btn-sm" id="calib-apply">${M.apply}</button></span></label>
          </div>
          <label class="opt">${M.unit} <select id="unit"><option value="m">m</option><option value="ft">ft</option></select></label>
          <div class="modes" role="group">${(['pan', 'distance', 'area', 'text'] as const).map((m) => `<button type="button" class="mode" data-mode="${m}">${M[m]}</button>`).join('')}</div>
          <div class="finish-row" id="finish-row" hidden><button type="button" class="btn btn-sm" id="finish">${M.finish}</button></div>
          <div class="text-entry" id="text-entry" hidden><input id="text-value" type="text" placeholder="${M.textPrompt}" /><button type="button" class="btn btn-sm" id="text-add">${M.add}</button></div>
          <p class="partial" id="warn"></p>
        </div>
      </div>
      <div class="pbox">
        <div class="psec">
          <p class="file-name">${M.list}</p>
          <ul class="items" id="items"></ul>
          <button type="button" class="btn btn-ink wide" id="save" style="margin-top:14px">${M.save}</button>
          <p class="row-links"><button type="button" class="btn-link" id="clear">${M.clear}</button></p>
        </div>
      </div>
      <div class="cta-card">
        <h2>${escHtml(cta?.querySelector('h2')?.textContent ?? '')}</h2>
        <p>${escHtml(cta?.querySelector('p')?.textContent ?? '')}</p>
        <a class="btn btn-blue" href="${SIGNUP}">${escHtml(cta?.querySelector('.btn')?.textContent ?? '')}</a>
      </div>
      <button type="button" class="btn-link again" id="again">${escHtml(PAGE.ui.another)}</button>`;
    show(panel, true);
    canvas = stage.querySelector('canvas')!;
    ctx = canvas.getContext('2d')!;
    wireWorkspace();
  }

  async function open(file: File) {
    setStatus(M.reading, 'busy');
    try {
      fileBytes = await file.arrayBuffer();
      fileName = file.name.replace(/\.pdf$/i, '') || 'plan';
      const pdfjs = await loadPdfjs();
      doc = await pdfjs.getDocument({ data: fileBytes.slice(0) }).promise;
    } catch { setStatus(M.failed, 'error'); return; }
    resetSheet();
    items.clear(); pageNo = 1; metresPerPt = null;
    buildWorkspace(file.name, doc.numPages);
    const r = canvas.getBoundingClientRect();
    canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr);
    await renderPage();
    setMode('pan');
  }

  async function savePdf() {
    if (!fileBytes || !doc) return;
    const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
    const fontkit = (await import('@pdf-lib/fontkit')).default;
    const out = await PDFDocument.load(fileBytes.slice(0));
    out.registerFontkit(fontkit);
    let font;
    // A note or label with characters the font lacks would come out as empty
    // glyphs: notes are left out, labels fall back to numbers only.
    let covers = (_t: string) => true;
    try {
      const bytes = await fetch(new URL('/tools/fonts/Roboto-Regular.ttf', location.href)).then((r) => r.arrayBuffer());
      font = await out.embedFont(bytes, { subset: true });
      const face = fontkit.create(new Uint8Array(bytes)) as unknown as { hasGlyphForCodePoint(c: number): boolean };
      covers = (t: string) => [...t].every((ch) => /\s/.test(ch) || face.hasGlyphForCodePoint(ch.codePointAt(0)!));
    } catch { font = await out.embedFont(StandardFonts.Helvetica); }
    const red = rgb(0.816, 0.149, 0.247);
    for (const [no, its] of items) {
      if (!its.length) continue;
      const page = out.getPage(no - 1);
      const vp = (await doc.getPage(no)).getViewport({ scale: 1 });
      const P = (p: Pt) => { const [x, y] = vp.convertToPdfPoint(p.x, p.y); return { x, y }; };
      for (const it of its) {
        try {
          if (it.kind === 'text') { if (covers(it.text)) { const a = P(it.at); page.drawText(it.text, { x: a.x, y: a.y, size: 11, font, color: red }); } continue; }
          const pts = it.pts.map(P);
          const segs = it.kind === 'area' ? [...pts, pts[0]] : pts;
          for (let i = 1; i < segs.length; i++) page.drawLine({ start: segs[i - 1], end: segs[i], thickness: 1.2, color: red });
          for (const p of pts) page.drawCircle({ x: p.x, y: p.y, size: 1.8, color: red });
          let lbl = label(it);
          if (!covers(lbl)) lbl = plainLabel(it);
          try { font.encodeText(lbl); } catch { lbl = plainLabel(it); }
          if (lbl) {
            const at = pts[pts.length - 1];
            const w = font.widthOfTextAtSize(lbl, 9);
            page.drawRectangle({ x: at.x + 4, y: at.y + 2, width: w + 6, height: 13, color: rgb(1, 1, 1), opacity: 0.9 });
            page.drawText(lbl, { x: at.x + 7, y: at.y + 5, size: 9, font, color: red });
          }
        } catch {
          /* a note with characters the font does not have is left out */
        }
      }
    }
    const bytes = await out.save();
    save(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }), `${fileName}-measured.pdf`);
    const card = document.querySelector('.cta-card');
    card?.classList.remove('pulse'); void (card as HTMLElement | null)?.offsetWidth; card?.classList.add('pulse');
  }

  function wireWorkspace() {
    $('z-in').onclick = () => zoomAt(canvas.width / 2, canvas.height / 2, 1.5);
    $('z-out').onclick = () => zoomAt(canvas.width / 2, canvas.height / 2, 1 / 1.5);
    $('z-fit').onclick = () => fit();
    $('again').addEventListener('click', () => { doc = null; fileBytes = null; resetSheet(); });
    $('clear').addEventListener('click', () => { items.set(pageNo, []); renderList(); draw(); });
    $('save').addEventListener('click', () => void savePdf());
    $('finish').addEventListener('click', () => finish());
    ($('page') as HTMLSelectElement | null)?.addEventListener('change', (e) => { pageNo = Number((e.target as HTMLSelectElement).value); draft = []; void renderPage(); });
    const units = () => document.querySelectorAll('.unit-label').forEach((u) => { u.textContent = unit(); });
    $<HTMLSelectElement>('unit').addEventListener('change', () => { renderList(); draw(); units(); });
    units();
    $<HTMLSelectElement>('scale').addEventListener('change', (e) => {
      const v = (e.target as HTMLSelectElement).value;
      show($('calib'), v === 'cal');
      if (v === 'cal') { show($('calib-len'), false); setMode('calibrate'); return; }
      metresPerPt = v ? PT_M * Number(v) : null;
      renderList(); setMode(mode === 'calibrate' || mode === 'pan' ? 'distance' : mode);
    });
    $('calib-apply').addEventListener('click', () => {
      const v = Number($<HTMLInputElement>('calib-value').value.replace(',', '.'));
      if (!(v > 0) || draft.length < 2) return;
      const metres = unit() === 'ft' ? v * 0.3048 : v;
      metresPerPt = metres / dist(draft[0], draft[1]);
      show($('calib'), false); renderList(); setMode('distance');
    });
    $('text-add').addEventListener('click', () => {
      const t = $<HTMLInputElement>('text-value').value.trim();
      if (t && pendingText) pageItems().push({ kind: 'text', at: pendingText, text: t });
      $<HTMLInputElement>('text-value').value = ''; pendingText = null; show($('text-entry'), false); renderList(); draw();
    });
    document.querySelectorAll<HTMLButtonElement>('.mode').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode as Mode)));

    // One finger or the mouse: move (in Move mode, or when dragged), or place
    // a point. Two fingers: pinch to zoom and move, in any mode.
    const pointers = new Map<number, Pt>();
    let pinch: { d: number; m: Pt } | null = null;
    let drag: Pt | null = null; let moved = false;
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); const p = local(e); zoomAt(p.x, p.y, Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, local(e));
      if (pointers.size === 1) { drag = local(e); moved = false; } else { drag = null; moved = true; pinch = null; }
    });
    canvas.addEventListener('pointermove', (e) => {
      const p = local(e);
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, p);
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y); const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        if (pinch && pinch.d > 0) { ox += m.x - pinch.m.x; oy += m.y - pinch.m.y; zoomAt(m.x, m.y, d / pinch.d); }
        pinch = { d, m };
        return;
      }
      if (drag && (mode === 'pan' || moved || Math.hypot(p.x - drag.x, p.y - drag.y) > 8 * dpr)) {
        moved = true; ox += p.x - drag.x; oy += p.y - drag.y; drag = p; draw(); return;
      }
      if (draft.length && e.pointerType === 'mouse') { cursor = toPage(p); draw(); }
    });
    const end = (e: PointerEvent) => {
      const wasDrag = moved; const single = pointers.size === 1;
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (!single) { drag = null; return; }
      drag = null; moved = false;
      if (wasDrag || mode === 'pan' || e.type === 'pointercancel') return;
      const p = toPage(local(e));
      if (mode === 'text') { pendingText = p; show($('text-entry'), true); $<HTMLInputElement>('text-value').focus(); return; }
      if (mode === 'calibrate') {
        if (draft.length >= 2) draft = [];
        draft.push(p);
        if (draft.length === 2) { cursor = null; show($('calib-len'), true); $<HTMLInputElement>('calib-value').focus(); }
        draw(); return;
      }
      if ((mode === 'distance' || mode === 'area') && metresPerPt) { draft.push(p); draw(); }
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('dblclick', (e) => { e.preventDefault(); if (mode === 'pan') fit(); else finish(); });
    new ResizeObserver(() => {
      const r = canvas.getBoundingClientRect();
      const w = Math.round(r.width * dpr); const h = Math.round(r.height * dpr);
      if (w && h && (w !== canvas.width || h !== canvas.height)) { canvas.width = w; canvas.height = h; fit(); }
    }).observe(canvas);
    if (keysWired) return;
    keysWired = true;
    window.addEventListener('keydown', (e) => {
      const el = e.target as HTMLElement;
      if (el?.tagName === 'INPUT') {
        if (e.key === 'Enter' && el.id === 'text-value') $('text-add').click();
        if (e.key === 'Enter' && el.id === 'calib-value') $('calib-apply').click();
        return;
      }
      if (e.key === 'Enter') finish();
      if (e.key === 'Escape') { draft = []; cursor = null; draw(); }
    });
  }

  wireDrop((f) => void open(f));
}
