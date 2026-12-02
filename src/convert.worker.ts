// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 CCTVplanner.io. Part of the free CAD tools at
// cctvplanner.io/tools. This program is free software: you can
// redistribute it and/or modify it under the terms of the GNU General Public
// License, version 3 or (at your option) any later version.
/// <reference lib="webworker" />
/**
 * Reads one drawing off the page's thread: a DWG goes through LibreDWG
 * (WebAssembly) to DXF first, then the DXF is parsed into drawable geometry.
 * One worker per file: a DWG LibreDWG cannot read can leave its memory in a
 * bad state, and the page ends a worker that runs too long, which a loop
 * inside WebAssembly would never do by itself.
 */
import createModule from 'libredwg-glue';
import wasmUrl from 'libredwg-binary?url';
import { decodeDxf, readDxf } from './cad/read';

/** `parse: false` returns the DXF only (the planner hand-off parses it itself). */
type Request = { bytes: ArrayBuffer; kind: 'dwg' | 'dxf'; parse?: boolean };

self.onmessage = async (e: MessageEvent<Request>) => {
  try {
    let dxf: Uint8Array;
    let code = 0;
    let ms = 0;
    if (e.data.kind === 'dwg') {
      const lib = await createModule({ locateFile: () => wasmUrl, print: () => {}, printErr: () => {} });
      postMessage({ type: 'stage', stage: 'converting' });
      const t0 = performance.now();
      lib.FS.writeFile('/in.dwg', new Uint8Array(e.data.bytes));
      code = lib.dwg_write_dxf('/in.dwg', '/out.dxf');
      let out: Uint8Array | null = null;
      try { out = lib.FS.readFile('/out.dxf'); } catch { out = null; }
      ms = performance.now() - t0;
      if (!out || out.length === 0 || code >= 128) {
        postMessage({ type: 'error', error: `libredwg:${code}` });
        return;
      }
      dxf = out.slice();
    } else {
      dxf = new Uint8Array(e.data.bytes);
    }
    const buffer = dxf.buffer as ArrayBuffer;
    if (e.data.parse === false) {
      postMessage({ type: 'done', dxf: buffer, code, ms }, [buffer]);
      return;
    }
    postMessage({ type: 'stage', stage: 'reading' });
    const drawing = readDxf(decodeDxf(dxf));
    postMessage({ type: 'done', dxf: buffer, code, ms, drawing }, [buffer]);
  } catch (err) {
    postMessage({ type: 'error', error: String(err) });
  }
};
