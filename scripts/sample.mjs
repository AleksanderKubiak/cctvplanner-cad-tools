// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 CCTVplanner.io.
// Our own sample drawing (no third-party content): a small office floor plan
// in metres, written as a DXF for "try it with a sample" and drawn as the
// animated SVG on every tool page. One source of geometry for both.

const LAYERS = {
  WALLS: { color: 7, ink: '#1f2a37' },
  DOORS: { color: 4, ink: '#0e9aa7' },
  WINDOWS: { color: 5, ink: '#2f5bd3' },
  FURNITURE: { color: 8, ink: '#8a94a3' },
  TEXT: { color: 94, ink: '#1f8a4c' },
  DIMENSIONS: { color: 1, ink: '#d23a3a' },
  CCTV: { color: 6, ink: '#b0369e' },
  CABLES: { color: 30, ink: '#c76a12' },
};

/** @type {Array<{t:'line',l:string,a:number[],b:number[]}|{t:'arc',l:string,c:number[],r:number,s:number,e:number}|{t:'circle',l:string,c:number[],r:number}|{t:'text',l:string,p:number[],h:number,s:string,rot?:number,center?:boolean}|{t:'poly',l:string,pts:number[][]}>} */
const E = [];
const line = (l, a, b) => E.push({ t: 'line', l, a, b });
const rect = (l, x0, y0, x1, y1) => { line(l, [x0, y0], [x1, y0]); line(l, [x1, y0], [x1, y1]); line(l, [x1, y1], [x0, y1]); line(l, [x0, y1], [x0, y0]); };
const arc = (l, c, r, s, e) => E.push({ t: 'arc', l, c, r, s, e });
const circle = (l, c, r) => E.push({ t: 'circle', l, c, r });
const text = (l, p, h, s, opts = {}) => E.push({ t: 'text', l, p, h, s, ...opts });

const W = 18; const H = 11; const T = 0.3; const t = 0.12;

// Exterior walls with window gaps on the south and north faces.
const southWindows = [[2, 4], [9, 11.5], [13.5, 16]];
const northWindows = [[1.5, 4.5], [8.5, 11], [13.5, 16.5]];
function wallRun(y0, y1, gaps) {
  let x = 0;
  for (const [a, b] of gaps) { line('WALLS', [x, y0], [a, y0]); line('WALLS', [x === 0 ? T : x, y1], [a, y1]); x = b; }
  line('WALLS', [x, y0], [W, y0]); line('WALLS', [x, y1], [W - T, y1]);
  for (const [a, b] of gaps) {
    line('WALLS', [a, y0], [a, y1]); line('WALLS', [b, y0], [b, y1]);
    line('WINDOWS', [a, (y0 + y1) / 2 - 0.05], [b, (y0 + y1) / 2 - 0.05]);
    line('WINDOWS', [a, (y0 + y1) / 2 + 0.05], [b, (y0 + y1) / 2 + 0.05]);
  }
}
wallRun(0, T, southWindows);
wallRun(H, H - T, northWindows);
// West wall with the entrance, east wall solid.
line('WALLS', [0, 0], [0, 4.2]); line('WALLS', [T, T], [T, 4.2]);
line('WALLS', [0, 5.6], [0, H]); line('WALLS', [T, 5.6], [T, H - T]);
line('WALLS', [0, 4.2], [T, 4.2]); line('WALLS', [0, 5.6], [T, 5.6]);
line('WALLS', [W, 0], [W, H]); line('WALLS', [W - T, T], [W - T, H - T]);

// Interior: reception | offices, corridor wall, meeting room, server room.
function partition(x0, y0, x1, y1, gaps = []) {
  const vertical = x0 === x1;
  const len = vertical ? y1 - y0 : x1 - x0;
  let s = 0;
  const cuts = [...gaps, [len, len]];
  for (const [a, b] of cuts) {
    const p = (u) => (vertical ? [x0, y0 + u] : [x0 + u, y0]);
    const q = (u) => (vertical ? [x0 + t, y0 + u] : [x0 + u, y0 + t]);
    if (a > s) { line('WALLS', p(s), p(a)); line('WALLS', q(s), q(a)); line('WALLS', p(a), q(a)); if (s > 0) line('WALLS', p(s), q(s)); }
    s = b;
  }
}
partition(7, T, 7, H - T, [[2.2, 3.2], [7.0, 8.0]]);
partition(7 + t, 4, W - T, 4, [[1.0, 2.0], [5.8, 6.8]]);
partition(12.5, 4 + t, 12.5, H - T, [[3.0, 4.0]]);
partition(14.5, T, 14.5, 4, [[1.5, 2.5]]);

// Doors: the leaf drawn open, the swing back to the far jamb (closed).
function door(hinge, width, openDeg, closedDeg) {
  const at = (d) => [hinge[0] + width * Math.cos((d * Math.PI) / 180), hinge[1] + width * Math.sin((d * Math.PI) / 180)];
  line('DOORS', hinge, at(openDeg));
  const [a, b] = ((closedDeg - openDeg + 360) % 360) <= 180 ? [openDeg, closedDeg] : [closedDeg, openDeg];
  arc('DOORS', hinge, width, ((a % 360) + 360) % 360, ((b % 360) + 360) % 360);
}
door([T, 4.2], 1.4, 0, 90);
door([7, 2.5], 1.0, 0, 90);
door([7, 7.3], 1.0, 0, 90);
door([8.12, 4], 1.0, 90, 0);
door([12.92, 4], 1.0, 90, 0);
door([12.5, 7.12], 1.0, 0, 90);
door([14.5, 1.8], 1.0, 0, 90);

// Furniture: desks with chairs in the office, a meeting table, reception desk, racks.
for (const [x, y] of [[8.2, 8.6], [10.2, 8.6], [8.2, 5.6], [10.2, 5.6]]) {
  rect('FURNITURE', x, y, x + 1.6, y + 0.8);
  circle('FURNITURE', [x + 0.8, y - 0.35], 0.25);
}
rect('FURNITURE', 13.6, 6.3, 16.9, 8.3);
for (const x of [14.2, 15.25, 16.3]) { circle('FURNITURE', [x, 5.9], 0.25); circle('FURNITURE', [x, 8.7], 0.25); }
rect('FURNITURE', 1.6, 6.2, 4.4, 7.0);
circle('FURNITURE', [3.0, 7.45], 0.28);
for (const x of [15.2, 16.1, 17.0]) rect('FURNITURE', x, 0.6, x + 0.6, 1.6);

// Room names with areas.
const label = (x, y, name, area, h = 0.32) => { text('TEXT', [x, y + 0.2], h, name, { center: true }); text('TEXT', [x, y - 0.35], 0.24, area, { center: true }); };
label(3.5, 9.3, 'RECEPTION', '69.7 m²');
label(9.8, 10.0, 'OPEN OFFICE', '35.4 m²');
label(15.0, 9.6, 'MEETING ROOM', '33.4 m²', 0.28);
label(10.5, 2.0, 'CORRIDOR', '27.3 m²');
label(16.1, 3.0, 'SERVER ROOM', '11.4 m²', 0.2);

// Overall dimensions.
function dim(a, b, off, value, vertical) {
  const ext = (p) => (vertical ? [p[0] - off, p[1]] : [p[0], p[1] - off]);
  const ea = ext(a); const eb = ext(b);
  line('DIMENSIONS', a, vertical ? [ea[0] - 0.2, ea[1]] : [ea[0], ea[1] - 0.2]);
  line('DIMENSIONS', b, vertical ? [eb[0] - 0.2, eb[1]] : [eb[0], eb[1] - 0.2]);
  line('DIMENSIONS', ea, eb);
  for (const p of [ea, eb]) line('DIMENSIONS', [p[0] - 0.15, p[1] - 0.15], [p[0] + 0.15, p[1] + 0.15]);
  const mid = [(ea[0] + eb[0]) / 2, (ea[1] + eb[1]) / 2];
  text('DIMENSIONS', vertical ? [mid[0] - 0.15, mid[1]] : [mid[0], mid[1] + 0.15], 0.3, value, { center: true, rot: vertical ? 90 : 0 });
}
dim([0, 0], [W, 0], 1.2, '18.00', false);
dim([0, 0], [0, H], 1.2, '11.00', true);

// CCTV: camera symbols (body and lens, turned to face their view) and the
// cable runs to the rack in the server room. No coverage is drawn: a field
// of view only means something once walls and mounting height are known.
const CAMS = [[[0.6, 10.4], -45], [[7.55, 10.4], -45], [[17.4, 10.4], -135], [[14.2, 2.15], 180]];
function camera(c, dirDeg) {
  const a = (dirDeg * Math.PI) / 180;
  const P = (u, v) => [c[0] + u * Math.cos(a) - v * Math.sin(a), c[1] + u * Math.sin(a) + v * Math.cos(a)];
  E.push({ t: 'poly', l: 'CCTV', pts: [P(-0.22, -0.13), P(0.14, -0.13), P(0.14, 0.13), P(-0.22, 0.13), P(-0.22, -0.13)] });
  E.push({ t: 'poly', l: 'CCTV', pts: [P(0.14, -0.06), P(0.3, -0.13), P(0.3, 0.13), P(0.14, 0.06)] });
}
for (const [c, d] of CAMS) camera(c, d);
const cable = (pts) => E.push({ t: 'poly', l: 'CABLES', pts });
cable([[0.6, 10.15], [0.6, 3.3], [16.25, 3.3], [16.25, 1.6]]);
cable([[7.55, 10.15], [7.55, 3.45], [16.4, 3.45], [16.4, 1.6]]);
cable([[17.4, 10.15], [17.4, 3.6], [16.55, 3.6], [16.55, 1.6]]);
cable([[14.45, 2.15], [16.1, 2.15], [16.1, 1.6]]);
CAMS.forEach(([c], i) => text('CCTV', [c[0] + (c[0] > 9 ? -0.55 : 0.55), c[1] - 0.55], 0.26, `C${i + 1}`, { center: true }));

// Title block.
rect('TEXT', 12.6, -2.6, W, -1.3);
text('TEXT', [12.85, -1.75], 0.3, 'SAMPLE OFFICE PLAN');
text('TEXT', [12.85, -2.3], 0.22, 'cctvplanner.io sample, units: metres');

// ── DXF ────────────────────────────────────────────────────────────────────
const g = (...pairs) => pairs.join('\n');
export function sampleDxf() {
  const ent = [];
  for (const e of E) {
    if (e.t === 'line') ent.push(g('0', 'LINE', '8', e.l, '10', e.a[0], '20', e.a[1], '30', 0, '11', e.b[0], '21', e.b[1], '31', 0));
    if (e.t === 'arc') ent.push(g('0', 'ARC', '8', e.l, '10', e.c[0], '20', e.c[1], '30', 0, '40', e.r, '50', e.s, '51', e.e));
    if (e.t === 'circle') ent.push(g('0', 'CIRCLE', '8', e.l, '10', e.c[0], '20', e.c[1], '30', 0, '40', e.r));
    if (e.t === 'text') ent.push(g('0', 'TEXT', '8', e.l, '10', e.p[0], '20', e.p[1], '30', 0, '40', e.h, '1', e.s, '50', e.rot ?? 0,
      ...(e.center ? ['72', 1, '11', e.p[0], '21', e.p[1], '31', 0] : [])));
    if (e.t === 'poly') for (let i = 1; i < e.pts.length; i++) ent.push(g('0', 'LINE', '8', e.l, '10', e.pts[i - 1][0], '20', e.pts[i - 1][1], '30', 0, '11', e.pts[i][0], '21', e.pts[i][1], '31', 0));
  }
  const layers = Object.entries(LAYERS).map(([n, v]) => g('0', 'LAYER', '2', n, '70', 0, '62', v.color, '6', 'CONTINUOUS'));
  return `${g('0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1009', '9', '$INSUNITS', '70', 6, '0', 'ENDSEC',
    '0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'LAYER', '70', Object.keys(LAYERS).length, ...layers, '0', 'ENDTAB', '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES', ...ent, '0', 'ENDSEC', '0', 'EOF')}\n`;
}

// ── SVG ─────────────────────────────────────────────────────────────────────
const S = 40; // px per metre
const X = (x) => (x + 2) * S;
const Y = (y) => (H + 0.8 - y) * S;
const f = (v) => Math.round(v * 10) / 10;
/** Layers are drawn in this order, one after another. */
const ORDER = ['WALLS', 'WINDOWS', 'DOORS', 'FURNITURE', 'DIMENSIONS', 'CCTV', 'CABLES'];
export const LEGEND = ORDER.map((l) => ({ name: l, ink: LAYERS[l].ink }));

function paths() {
  const groups = Object.fromEntries(ORDER.map((l) => [l, []]));
  for (const e of E) {
    if (!(e.l in groups)) continue;
    if (e.t === 'line') groups[e.l].push(`M${f(X(e.a[0]))} ${f(Y(e.a[1]))}L${f(X(e.b[0]))} ${f(Y(e.b[1]))}`);
    if (e.t === 'poly') groups[e.l].push(`M${e.pts.map((q) => `${f(X(q[0]))} ${f(Y(q[1]))}`).join('L')}`);
    if (e.t === 'circle') groups[e.l].push(`M${f(X(e.c[0] + e.r))} ${f(Y(e.c[1]))}A${f(e.r * S)} ${f(e.r * S)} 0 1 0 ${f(X(e.c[0] - e.r))} ${f(Y(e.c[1]))}A${f(e.r * S)} ${f(e.r * S)} 0 1 0 ${f(X(e.c[0] + e.r))} ${f(Y(e.c[1]))}`);
    if (e.t === 'arc') {
      const p = (d) => [X(e.c[0] + e.r * Math.cos((d * Math.PI) / 180)), Y(e.c[1] + e.r * Math.sin((d * Math.PI) / 180))];
      const [x0, y0] = p(e.s); const [x1, y1] = p(e.e);
      const sweep = (((e.e - e.s) % 360) + 360) % 360;
      groups[e.l].push(`M${f(x0)} ${f(y0)}A${f(e.r * S)} ${f(e.r * S)} 0 ${sweep > 180 ? 1 : 0} 0 ${f(x1)} ${f(y1)}`);
    }
  }
  return groups;
}
const texts = (layer) => E.filter((e) => e.t === 'text' && e.l === layer).map((e) => {
  const x = f(X(e.p[0])); const y = f(Y(e.p[1]));
  return `<text x="${x}" y="${y}"${e.center ? ' text-anchor="middle"' : ''}${e.rot ? ` transform="rotate(${-e.rot} ${x} ${y})"` : ''}>${e.s}</text>`;
}).join('');

/**
 * The plan as inline SVG. `hero`: every layer in its CAD colour, drawn in
 * layer by layer (CSS). `cctv`: the plan in grey with the numbered cameras
 * and their cable runs in the brand blue, as a CCTV layout.
 */
export function sampleSvg(variant = 'hero') {
  const groups = paths();
  const w = (W + 4) * S; const h = (H + 4.4) * S;
  const attrs = `viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"`;
  if (variant === 'cctv') {
    const plan = ['WALLS', 'WINDOWS', 'DOORS', 'FURNITURE'].map((l) => `<path stroke="${l === 'WALLS' ? '#56627a' : '#a9b2c0'}" stroke-width="${l === 'WALLS' ? 2 : 1.2}" d="${groups[l].join('')}"/>`).join('');
    const tight = attrs.replace(/viewBox="[^"]*"/, `viewBox="${X(-0.6)} ${Y(11.4)} ${19.2 * S} ${12 * S}"`);
    return `<svg class="plan-cctv" ${tight}>${plan}<path stroke="#2f60e4" stroke-width="1.6" stroke-dasharray="6 4" d="${groups.CABLES.join('')}"/><path fill="#2f60e4" stroke="#1d47b8" stroke-width="1.4" d="${groups.CCTV.join('')}"/><g fill="#1d47b8" stroke="none" font-size="12" font-weight="600" font-family="IBM Plex Sans Condensed, IBM Plex Sans, sans-serif">${texts('CCTV')}</g></svg>`;
  }
  const parts = ORDER.map((l, i) => `<path class="l" pathLength="1" style="--i:${i}" stroke="${LAYERS[l].ink}" d="${groups[l].join('')}"/>`);
  return `<svg class="plan-hero" ${attrs}>${parts.join('')}<g class="dims" fill="${LAYERS.DIMENSIONS.ink}" stroke="none">${texts('DIMENSIONS')}</g><g class="dims cams" fill="${LAYERS.CCTV.ink}" stroke="none">${texts('CCTV')}</g></svg>`;
}
