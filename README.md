# CCTVplanner CAD tools

Free CAD and PDF tools that run entirely in the browser, published at
[cctvplanner.io/tools](https://cctvplanner.io/tools):

- DWG to DXF, PDF, PNG, JPG and SVG
- DXF to PDF, PNG, JPG and SVG
- DWG and DXF viewer with layers
- Measuring distances and areas on PDF plans

Files are opened on the user's own device. Nothing is uploaded.

## Licence

This program is free software: you can redistribute it and/or modify it under
the terms of the GNU General Public License as published by the Free Software
Foundation, either version 3 of the License, or (at your option) any later
version. See [LICENSE](LICENSE).

It is a separate program from the CCTVplanner application. The two exchange
drawings only as DXF files.

## The DWG service page

`/tools/embed` (not indexed) is how CCTVplanner accepts a DWG as a floor plan
underlay. The application opens this page in a hidden frame and sends it the
DWG with `postMessage`. The page converts it in a Web Worker on the user's
device and sends the DXF back. The application never loads this program's
code.

| Direction | Message |
| --- | --- |
| page to application | `{ type: 'cad-tools:ready', protocol: 1 }` |
| application to page | `{ type: 'cad-tools:convert', id, bytes }` (an `ArrayBuffer`) |
| page to application | `{ type: 'cad-tools:stage', id, stage }` |
| page to application | `{ type: 'cad-tools:done', id, dxf, version, partial }` |
| page to application | `{ type: 'cad-tools:error', id, error }`, where `error` is `not-dwg`, `failed` or `timeout` |

The page answers only its own origin and the CCTVplanner mobile apps
(`capacitor://localhost`, `https://localhost`).

## Third-party components

| Component | Use | Licence |
| --- | --- | --- |
| [GNU LibreDWG](https://www.gnu.org/software/libredwg/) via `@mlightcad/libredwg-web` | Reading DWG files (WebAssembly) | GPL-3.0-or-later |
| `pdf-lib`, `@pdf-lib/fontkit` | Writing PDF files | MIT |
| `pdfjs-dist` (PDF.js) | Showing PDF plans | Apache-2.0 |
| Roboto ([licence](public/tools/fonts/Roboto-LICENSE.txt)) | Text in exported PDF files | Apache-2.0 |
| IBM Plex Sans, IBM Plex Sans Condensed (`@fontsource`) | Page typography | OFL-1.1 |

The CCTVplanner name and logo are not covered by the GPL.

## Working on it

```sh
npm install
npm run dev        # http://localhost:5181/tools
npm run build      # pages + type check + Vite build into dist/
npm run preview    # the built site, http://localhost:5182/tools
```

The pages show the CCTVplanner logo and icons from the main site. They are
not part of this repository; to see them locally, set `MAIN_SITE_PUBLIC` to a
folder that holds `logos/` and the favicons.

`scripts/pages.mjs` writes one static page per tool and language into `site/`
from the texts in `scripts/i18n/<lang>.mjs`, plus `public/sitemap-tools.xml`
and the sample drawing. A language is published when its file exists.

## How a drawing is read and drawn

`src/cad/` is this program's own DXF reader and renderer:

- `read.ts` reads the DXF group codes (header, layer table, blocks,
  entities) and turns model space into lines, filled areas and labels. Each
  block is turned into geometry once and copied for every reference to it,
  with layer 0 and ByBlock colours taken from the reference.
- `curves.ts` holds the plane geometry: the object coordinate system,
  arcs, polyline bulges, ellipses and NURBS curves (de Boor's algorithm).
- `text.ts` turns CAD text codes into plain text, `aci.ts` the AutoCAD
  colour index into colours that read on white paper.
- `draw.ts` draws on a canvas, `export.ts` writes SVG, PDF, PNG and JPG.

A DWG file is first converted to DXF by GNU LibreDWG in a Web Worker
(`src/convert.worker.ts`).
