// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 CCTVplanner.io. Part of the free CAD tools at
// cctvplanner.io/tools. This program is free software: you can redistribute
// it and/or modify it under the terms of the GNU General Public License,
// version 3 or (at your option) any later version.
/**
 * The DWG to DXF converter as a service for a page that frames it (the
 * CCTVplanner app when someone loads a DWG as a floor plan). The two talk
 * only through messages and the DXF file: this page converts, the framing
 * page receives a DXF and never runs any of this code.
 *
 *   parent → { type: 'cad-tools:convert', id, bytes }
 *   here   → { type: 'cad-tools:ready', protocol: 1 }
 *            { type: 'cad-tools:stage', id, stage }
 *            { type: 'cad-tools:done', id, dxf, version, partial }
 *            { type: 'cad-tools:error', id, error: 'not-dwg' | 'failed' | 'timeout' }
 */

/** Who may ask: this site, and the CCTVplanner app on iOS and Android. */
const ALLOWED = new Set([location.origin, 'capacitor://localhost', 'https://localhost']);
const TIMEOUT_MS = 120_000;
const status = document.getElementById('status');

function reply(origin: string, message: Record<string, unknown>, transfer: Transferable[] = []) {
  window.parent.postMessage(message, origin, transfer);
}

function convert(id: string, bytes: ArrayBuffer, origin: string) {
  const head = new TextDecoder('latin1').decode(new Uint8Array(bytes, 0, Math.min(6, bytes.byteLength)));
  if (!/^AC\d{4}$/.test(head)) { reply(origin, { type: 'cad-tools:error', id, error: 'not-dwg' }); return; }
  if (status) status.textContent = 'Converting DWG…';
  const worker = new Worker(new URL('./convert.worker.ts', import.meta.url), { type: 'module' });
  const timer = window.setTimeout(() => {
    worker.terminate();
    reply(origin, { type: 'cad-tools:error', id, error: 'timeout' });
  }, TIMEOUT_MS);
  const end = () => { window.clearTimeout(timer); worker.terminate(); if (status) status.textContent = ''; };
  worker.onmessage = (e: MessageEvent) => {
    const m = e.data;
    if (m.type === 'stage') { reply(origin, { type: 'cad-tools:stage', id, stage: m.stage }); return; }
    end();
    if (m.type === 'error') { reply(origin, { type: 'cad-tools:error', id, error: 'failed' }); return; }
    reply(origin, { type: 'cad-tools:done', id, dxf: m.dxf, version: head, partial: m.code > 0 }, [m.dxf]);
  };
  worker.onerror = () => { end(); reply(origin, { type: 'cad-tools:error', id, error: 'failed' }); };
  worker.postMessage({ bytes, kind: 'dwg', parse: false }, [bytes]);
}

window.addEventListener('message', (e: MessageEvent) => {
  if (e.source !== window.parent || !ALLOWED.has(e.origin)) return;
  const m = e.data as { type?: string; id?: unknown; bytes?: unknown } | null;
  if (m?.type !== 'cad-tools:convert' || typeof m.id !== 'string' || !(m.bytes instanceof ArrayBuffer)) return;
  convert(m.id, m.bytes, e.origin);
});

// Says nothing but "ready": no data goes out before an allowed page asks.
if (window.parent !== window) window.parent.postMessage({ type: 'cad-tools:ready', protocol: 1 }, '*');
