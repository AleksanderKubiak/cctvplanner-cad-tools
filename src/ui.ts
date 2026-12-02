// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 CCTVplanner.io. Part of the free CAD tools at
// cctvplanner.io/tools. This program is free software: you can redistribute
// it and/or modify it under the terms of the GNU General Public License,
// version 3 or (at your option) any later version.
/** What every tool page shares: its texts (written into the page for its
 *  language), the drop target, saving files, the language picker. */

type Texts = {
  lang: string;
  hreflang: string;
  ui: Record<string, string> & { layerWords: Record<string, string> };
  measure: Record<string, string>;
  sheetDrop: string;
};

export const PAGE: Texts = JSON.parse(document.getElementById('ui')?.textContent ?? '{}');
export const S = PAGE.ui;
export const M = PAGE.measure;
export const LOCALE = PAGE.hreflang || 'en';
export const fill = (template: string, value: string) => template.replace('%s', value);
export const $ = <E extends HTMLElement>(id: string) => document.getElementById(id) as E;
export const show = (el: HTMLElement, on: boolean) => { el.hidden = !on; };
export const escHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function setStatus(text: string, kind: 'info' | 'busy' | 'error' = 'info'): void {
  const el = $('status');
  el.textContent = text;
  el.classList.toggle('error', kind === 'error');
  el.classList.toggle('busy', kind === 'busy');
  show(el, !!text);
}

export function save(blob: Blob, name: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}

export const fmtBytes = (n: number) => (n > 1e6
  ? `${(n / 1e6).toLocaleString(LOCALE, { maximumFractionDigits: 1 })} MB`
  : `${Math.max(1, Math.round(n / 1e3)).toLocaleString(LOCALE)} kB`);

/** The sheet takes a dropped file, and a click on its empty paper opens the
 *  file picker; the buttons in the title block do the same. */
export function wireDrop(onFile: (f: File) => void): void {
  const sheet = $('sheet');
  const input = $<HTMLInputElement>('file');
  const working = () => $('tool').classList.contains('working');
  $('choose').addEventListener('click', () => input.click());
  input.addEventListener('change', () => { const f = input.files?.[0]; if (f) onFile(f); input.value = ''; });
  sheet.querySelector('.frame')?.addEventListener('click', (e) => {
    if (working() || (e.target as HTMLElement).closest('.tblock')) return;
    input.click();
  });
  for (const ev of ['dragenter', 'dragover']) sheet.addEventListener(ev, (e) => { e.preventDefault(); if (!working()) sheet.classList.add('over'); });
  for (const ev of ['dragleave', 'drop']) sheet.addEventListener(ev, () => sheet.classList.remove('over'));
  sheet.addEventListener('drop', (e) => {
    e.preventDefault();
    const f = (e as DragEvent).dataTransfer?.files?.[0];
    if (f) onFile(f);
  });
}

/** Back to the empty sheet. */
export function resetSheet(): void {
  $('tool').classList.remove('working');
  show($('stage'), false);
  show($('panel'), false);
  $('stage').innerHTML = '';
  $('panel').innerHTML = '';
  setStatus('');
}

export function wireLanguagePicker(): void {
  document.querySelectorAll<HTMLSelectElement>('[data-lang-switch]').forEach((sel) => sel.addEventListener('change', () => {
    if (sel.value) location.href = sel.value;
  }));
}

export const ZOOM_ICONS = {
  in: '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.6"/></svg>',
  out: '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10" stroke="currentColor" stroke-width="1.6"/></svg>',
  fit: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" stroke="currentColor" stroke-width="1.6"/></svg>',
};
