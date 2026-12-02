// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 CCTVplanner.io. Part of the free CAD tools at
// cctvplanner.io/tools. This program is free software: you can redistribute
// it and/or modify it under the terms of the GNU General Public License,
// version 3 or (at your option) any later version.
/**
 * The DWG/DXF tools: a file dropped on the sheet is read in a worker, the
 * sheet becomes the viewer, and the panel beside it saves the drawing in the
 * page's format (or any other).
 */
import type { Drawing } from './cad/model';
import { buildScene } from './cad/draw';
import type { Area } from './cad/export';

/** The writers (pdf-lib, fontkit: over 1 MB) load when a drawing is open,
 *  not with the page. */
const exporters = () => import('./cad/export');
const PAPERS = ['A4', 'A3', 'A2', 'A1', 'A0'];
import { Viewer } from './viewer';
import { $, S, LOCALE, PAGE, fill, show, escHtml, setStatus, save, fmtBytes, wireDrop, resetSheet, ZOOM_ICONS } from './ui';

type Fmt = 'dxf' | 'pdf' | 'png' | 'jpg' | 'svg';
const OUT = (document.body.dataset.out ?? 'all') as Fmt | 'view' | 'all';
const TOOL = document.body.dataset.tool ?? 'tools';
const VERSIONS: Record<string, string> = {
  AC1009: 'R11/R12', AC1012: 'R13', AC1014: 'R14', AC1015: 'AutoCAD 2000', AC1018: 'AutoCAD 2004',
  AC1021: 'AutoCAD 2007', AC1024: 'AutoCAD 2010', AC1027: 'AutoCAD 2013', AC1032: 'AutoCAD 2018',
};
const TIMEOUT_MS = 120_000;
const SAMPLE = '/tools/sample/sample-office-plan.dxf';
const SIGNUP = `${PAGE.lang === 'en' ? '' : `/${PAGE.lang}`}/auth?mode=signup&redirect=/cctv-design&utm_source=cad-tools&utm_medium=referral&utm_campaign=${TOOL}&utm_content=panel`;
const layersWord = (n: number) => S.layerWords[new Intl.PluralRules(LOCALE).select(n)] ?? S.layerWords.other;

let viewer: Viewer | null = null;
let parsed: Drawing | null = null;
let dxfBytes: ArrayBuffer | null = null;
let baseName = 'drawing';
let visibility: Record<string, boolean> = {};

/** The window on screen in drawing units, when "what is on screen" is chosen. */
function currentArea(): Area {
  if (!parsed || !viewer || document.querySelector<HTMLInputElement>('input[name="area"]:checked')?.value !== 'view') return null;
  const e = parsed.extent;
  const w = viewer.viewWindow();
  return { minX: e.minX + w.x, maxX: e.minX + w.x + w.w, minY: e.maxY - (w.y + w.h), maxY: e.maxY - w.y };
}

async function exportAs(fmt: Fmt, button: HTMLButtonElement) {
  if (!parsed) return;
  const area = currentArea();
  const label = button.innerHTML;
  button.disabled = true;
  button.textContent = S.preparing;
  const name = `${baseName}.${fmt}`;
  try {
    const { toPdf, toImage, toSvg } = await exporters();
    if (fmt === 'dxf' && dxfBytes) save(new Blob([dxfBytes], { type: 'application/dxf' }), name);
    if (fmt === 'svg') save(new Blob([toSvg(parsed, visibility, area)], { type: 'image/svg+xml' }), name);
    if (fmt === 'png' || fmt === 'jpg') {
      const size = Number(document.querySelector<HTMLSelectElement>('#img-size')?.value ?? 4000);
      save(await toImage(parsed, visibility, size, fmt === 'png' ? 'image/png' : 'image/jpeg', area), name);
    }
    if (fmt === 'pdf') {
      const paper = document.querySelector<HTMLSelectElement>('#paper')?.value ?? 'A3';
      const bytes = await toPdf(parsed, visibility, paper, baseName, area);
      save(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }), name);
    }
    const saved = $('saved');
    saved.textContent = fill(S.saved, name);
    show(saved, true);
    const cta = document.querySelector('.cta-card');
    cta?.classList.remove('pulse');
    void (cta as HTMLElement | null)?.offsetWidth;
    cta?.classList.add('pulse');
  } catch (err) {
    console.error('export failed', fmt, err);
    setStatus(S.failed, 'error');
  } finally {
    button.disabled = false;
    button.innerHTML = label;
  }
}

/** The page's format first, with its options; the others as small buttons
 *  using the defaults (A3 sheet, 4000 px image). */
function exportSection(source: 'dwg' | 'dxf'): string {
  const formats: Fmt[] = source === 'dwg' ? ['dxf', 'pdf', 'png', 'jpg', 'svg'] : ['pdf', 'png', 'jpg', 'svg'];
  const primary: Fmt = OUT !== 'view' && OUT !== 'all' && formats.includes(OUT) ? OUT : 'pdf';
  const others = formats.filter((f) => f !== primary);
  const options = primary === 'pdf'
    ? `<label class="opt">${S.sheet} <select id="paper">${PAPERS.map((p) => `<option${p === 'A3' ? ' selected' : ''}>${p}</option>`).join('')}</select></label>`
    : primary === 'png' || primary === 'jpg'
      ? `<label class="opt">${S.imageSize} <select id="img-size">${[2000, 4000, 8000].map((v) => `<option value="${v}"${v === 4000 ? ' selected' : ''}>${v.toLocaleString(LOCALE)} px</option>`).join('')}</select></label>`
      : '';
  const area = primary === 'dxf' ? '' : `<p class="opt-label" id="area-label">${S.area}</p>
      <div class="seg" role="radiogroup" aria-labelledby="area-label">
      <label><input type="radio" name="area" value="whole" checked /> ${S.whole}</label>
      <label><input type="radio" name="area" value="view" /> ${S.onScreen}</label></div>`;
  return `<div class="psec">
      ${options}${area}
      <button type="button" class="btn btn-ink wide" data-fmt="${primary}">${fill(S.download, primary.toUpperCase())}</button>
      <p class="others"><span>${S.other}:</span>${others.map((f) => `<button type="button" class="fmt-btn" data-fmt="${f}">${f.toUpperCase()}</button>`).join('')}</p>
      <p class="saved" id="saved" hidden></p>
    </div>`;
}

function rebuild(refit: boolean) {
  if (!parsed || !viewer) return;
  viewer.setScene(buildScene(parsed, visibility), refit);
}

function renderLayers() {
  if (!parsed) return;
  const list = $('layer-list');
  const names = [...parsed.layers].sort((a, b) => a.localeCompare(b, LOCALE));
  $('layers-title').textContent = `${S.layers} (${names.length.toLocaleString(LOCALE)})`;
  list.innerHTML = names.map((n, i) => `<li><label><input type="checkbox" data-i="${i}"${visibility[n] !== false ? ' checked' : ''}/> <span>${escHtml(n)}</span></label></li>`).join('');
  list.querySelectorAll<HTMLInputElement>('input').forEach((cb) => cb.addEventListener('change', () => {
    visibility[names[Number(cb.dataset.i)]] = cb.checked;
    rebuild(false);
  }));
  const setAll = (on: boolean) => { for (const n of names) visibility[n] = on; renderLayers(); rebuild(false); };
  $('all').onclick = () => setAll(true);
  $('none').onclick = () => setAll(false);
}

function openWorkspace(file: { name: string; size: number }, head: string, isDwg: boolean, secs: string, partial: boolean) {
  $('tool').classList.add('working');
  const stage = $('stage');
  stage.innerHTML = `<canvas aria-label="${escHtml(file.name)}"></canvas>
    <div class="zoom"><button type="button" id="z-in" aria-label="${S.zoomIn}" title="${S.zoomIn}">${ZOOM_ICONS.in}</button><button type="button" id="z-out" aria-label="${S.zoomOut}" title="${S.zoomOut}">${ZOOM_ICONS.out}</button><button type="button" id="z-fit" aria-label="${S.fit}" title="${S.fit}">${ZOOM_ICONS.fit}</button></div>
    <p class="hint">${S.hint}</p>`;
  show(stage, true);
  viewer = new Viewer(stage.querySelector('canvas')!);
  $('z-in').onclick = () => viewer?.zoomBy(1.5);
  $('z-out').onclick = () => viewer?.zoomBy(1 / 1.5);
  $('z-fit').onclick = () => viewer?.fit();

  const facts = [
    [S.version, isDwg ? VERSIONS[head.slice(0, 6)] ?? head.slice(0, 6) : `DXF ${VERSIONS[/\$ACADVER\s*\r?\n\s*1\s*\r?\n\s*(AC\d{4})/.exec(head)?.[1] ?? ''] ?? ''}`.trim()],
    [S.layers, `${parsed!.layers.length.toLocaleString(LOCALE)} ${layersWord(parsed!.layers.length)}`],
    [S.readIn, secs],
    [S.size, fmtBytes(file.size)],
  ];
  const panel = $('panel');
  panel.innerHTML = `
    <div class="pbox">
      <div class="psec"><p class="file-name">${escHtml(file.name)}</p>${partial ? `<p class="partial">${S.partial}</p>` : ''}</div>
      <dl class="facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${escHtml(v)}</dd></div>`).join('')}</dl>
      ${exportSection(isDwg ? 'dwg' : 'dxf')}
    </div>
    <details class="pbox layers">
      <summary id="layers-title">${S.layers}</summary>
      <p class="layer-actions"><button type="button" class="btn-link" id="all">${S.all}</button><button type="button" class="btn-link" id="none">${S.none}</button></p>
      <ul class="layer-list" id="layer-list"></ul>
    </details>
    <div class="cta-card">
      <h2>${escHtml(document.querySelector('.cta-text h2')?.textContent ?? '')}</h2>
      <p>${escHtml(document.querySelector('.cta-text p')?.textContent ?? '')}</p>
      <a class="btn btn-blue" href="${SIGNUP}">${escHtml(document.querySelector('.cta-text .btn')?.textContent ?? '')}</a>
    </div>
    <button type="button" class="btn-link again" id="again">${S.another}</button>`;
  show(panel, true);
  panel.querySelectorAll<HTMLButtonElement>('button[data-fmt]').forEach((b) => b.addEventListener('click', () => void exportAs(b.dataset.fmt as Fmt, b)));
  $('again').addEventListener('click', () => { parsed = null; dxfBytes = null; viewer = null; resetSheet(); $('sheet').scrollIntoView({ block: 'nearest' }); });
  renderLayers();
  rebuild(true);
  void exporters();
}

async function open(file: File) {
  const bytes = await file.arrayBuffer();
  const head = new TextDecoder('latin1').decode(new Uint8Array(bytes, 0, Math.min(2048, bytes.byteLength)));
  const isDwg = /^AC\d{4}/.test(head);
  const isDxf = !isDwg && /(^|\n)\s*0\s*\r?\n\s*SECTION/.test(head);
  if (!isDwg && !isDxf) { setStatus(S.bad, 'error'); return; }
  resetSheet();
  baseName = file.name.replace(/\.(dwg|dxf)$/i, '') || 'drawing';
  setStatus(isDwg ? S.loading : S.reading, 'busy');
  const worker = new Worker(new URL('./convert.worker.ts', import.meta.url), { type: 'module' });
  const started = performance.now();
  const timer = window.setTimeout(() => { worker.terminate(); setStatus(S.timeout, 'error'); }, TIMEOUT_MS);
  worker.onmessage = (e: MessageEvent) => {
    const m = e.data;
    if (m.type === 'stage') { setStatus(m.stage === 'converting' ? S.converting : S.reading, 'busy'); return; }
    window.clearTimeout(timer);
    worker.terminate();
    if (m.type === 'error') { setStatus(S.failed, 'error'); return; }
    parsed = m.drawing as Drawing;
    dxfBytes = isDwg ? (m.dxf as ArrayBuffer) : null;
    if (!parsed.strokes.length && !parsed.fills.length && !parsed.labels.length) { setStatus(S.empty, 'error'); return; }
    const hidden = new Set(parsed.hidden);
    visibility = Object.fromEntries(parsed.layers.map((l) => [l, !hidden.has(l)]));
    const ms = performance.now() - started;
    const secs = ms < 1000 ? `${Math.max(1, Math.round(ms)).toLocaleString(LOCALE)} ms` : `${(ms / 1000).toLocaleString(LOCALE, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;
    setStatus('');
    openWorkspace({ name: file.name, size: file.size }, head, isDwg, secs, m.code > 0 || parsed.truncated);
  };
  worker.onerror = () => { window.clearTimeout(timer); worker.terminate(); setStatus(S.failed, 'error'); };
  worker.postMessage({ bytes, kind: isDwg ? 'dwg' : 'dxf' }, [bytes]);
}

wireDrop((f) => void open(f));
$('sample')?.addEventListener('click', async () => {
  setStatus(S.reading, 'busy');
  try {
    const blob = await fetch(SAMPLE).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.blob(); });
    void open(new File([blob], 'sample-office-plan.dxf'));
  } catch {
    setStatus(S.failed, 'error');
  }
});
