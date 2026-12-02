// SPDX-License-Identifier: GPL-3.0-or-later
// Writes one static HTML page per tool and language into site/ (the SEO
// surface, served as /tools/... and /<lang>/tools/...), the sitemap, the
// sample drawing, and site/pages.json for the build. Run before Vite.
import fs from 'node:fs';
import path from 'node:path';
import { SITE, TOOLS, GROUPS, loadLanguages, urlOf, mainUrl } from './content.mjs';
import { sampleSvg, sampleDxf, LEGEND } from './sample.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.join(ROOT, 'site');
const PUBLIC = path.join(ROOT, 'public');
const LANGS = await loadLanguages();
const BRAND = ' | CCTVplanner';
const byId = Object.fromEntries(TOOLS.map((t) => [t.id, t]));
const HERO = sampleSvg('hero');
const CCTV = sampleSvg('cctv');

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fileOf = (lang, tool) => path.join(OUT, `${urlOf(lang, tool)}.html`);
const U = (s) => s.toUpperCase();

/** A text value for a tool kind: plain string, or a function of (in, out). */
function pick(table, tool) {
  const v = table[tool.kind];
  return typeof v === 'function' ? v(tool.in, tool.out) : v;
}
const signup = (lang, tool, where) => mainUrl(lang, `/auth?mode=signup&redirect=/cctv-design&utm_source=cad-tools&utm_medium=referral&utm_campaign=${tool.id}&utm_content=${where}`);

function sections(T, tool) {
  const s = [];
  const block = (cls, title, body) => s.push(`<section class="block ${cls}"><h2>${esc(title)}</h2><div class="block-body">${body}</div></section>`);
  const paras = (list) => list.map((p) => `<p>${esc(p)}</p>`).join('');
  const bullets = (list, cls = '') => `<ul class="${cls}">${list.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>`;

  if (tool.kind === 'hub') {
    const groups = GROUPS.map(([g, ids]) => `<div class="hub-group"><h3>${esc(T.site.groups[g])}</h3><ul>${ids.map((id) => `<li><a href="${urlOf(T.code, byId[id])}"><span class="hub-name">${esc(pick(T.nav, byId[id]))}</span><span class="hub-desc">${esc(T.hub.desc[id])}</span></a></li>`).join('')}</ul></div>`).join('');
    s.push(`<section class="block hub-tools"><h2>${esc(T.hub.toolsTitle)}</h2><div class="block-body hub-grid">${groups}</div></section>`);
  }

  const how = tool.kind === 'hub' ? T.how.hub : tool.kind === 'measure' ? T.how.measure : T.how[tool.kind](tool.in, tool.out);
  block('how', pick(T.howTitle, tool), `<ol class="steps">${how.map((p) => `<li>${esc(p)}</li>`).join('')}</ol>`);

  const why = tool.kind === 'convert' ? [T.why.convertOut[tool.out], T.why.convertIn[tool.in]]
    : tool.kind === 'viewer' ? T.why.viewer(tool.in) : T.why[tool.kind];
  block('why', pick(T.whyTitle, tool), paras(why));

  const get = tool.kind === 'convert' ? T.get.convert[tool.out] : T.get[tool.kind];
  block('get', pick(T.getTitle, tool), bullets(get, 'checks'));

  if (tool.kind === 'convert' || tool.kind === 'viewer') {
    const fmts = tool.kind === 'convert' ? [tool.in, tool.out] : [tool.in];
    block('formats', T.site.formatsTitle, `<div class="fmt-grid">${fmts.map((f) => `<article class="fmt fmt-${f}"><h3><span class="badge badge-${f}">${esc(T.formats[f].name)}</span></h3><p>${esc(T.formats[f].what)}</p></article>`).join('')}</div>`);
  }

  if (tool.kind !== 'hub') {
    const notes = tool.kind === 'measure' ? T.notes.measure
      : [...T.notes[tool.in], ...(tool.kind === 'convert' ? (tool.out === 'dxf' ? T.notes.dxfOut : T.notes[tool.out]) : []), ...T.notes.common];
    block('notes', T.site.notesTitle, bullets(notes, 'notes-list'));
  }

  block('faq', T.site.faqTitle, faqOf(T, tool).map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join(''));
  return s.join('\n');
}

function faqOf(T, tool) {
  if (tool.kind === 'measure') return [...T.faq.measure, T.faqCommon[1], T.faqCommon[0], T.faqCommon[2]];
  if (tool.kind === 'hub') return [...T.faq.hub, ...T.faqCommon, ...T.faq.dwg];
  if (tool.kind === 'viewer') return [...T.faq.viewer(tool.in), ...T.faq[tool.in], ...T.faqCommon];
  return [...T.faq[tool.out === 'dxf' ? 'dxfOut' : tool.out], ...T.faq[tool.in], ...T.faqCommon];
}

function toolLists(T, current) {
  return GROUPS.map(([g, ids]) => `<div class="more-group"><h3>${esc(T.site.groups[g])}</h3><ul>${ids.map((id) => {
    const t = byId[id];
    return `<li><a href="${urlOf(T.code, t)}"${id === current.id ? ' aria-current="page"' : ''}>${esc(pick(T.nav, t))}</a></li>`;
  }).join('')}</ul></div>`).join('');
}

function titleBlock(T, tool) {
  const measure = tool.kind === 'measure';
  const kinds = measure ? 'PDF' : tool.in === 'any' ? 'DWG / DXF' : U(tool.in);
  const saves = measure ? T.sheet.measureSaves
    : tool.kind === 'convert' ? `${U(tool.out)}${tool.out === 'pdf' ? ' A4–A0' : tool.out === 'png' || tool.out === 'jpg' ? ' 8000 px' : ''}`
      : 'DXF, PDF, PNG, JPG, SVG';
  return `<div class="tblock" id="drop">
          <div class="tb-main">
            <p class="tb-drop"><span class="mouse">${esc(T.sheet.drop(kinds))}</span><span class="touch">${esc(T.sheet.open(kinds))}</span></p>
            <div class="tb-actions">
              <button type="button" class="btn btn-ink" id="choose">${esc(T.sheet.choose)}</button>
              ${measure ? '' : `<button type="button" class="btn-link" id="sample">${esc(T.sheet.sample)}</button>`}
            </div>
            <input id="file" type="file" accept="${measure ? '.pdf,application/pdf' : '.dwg,.dxf'}" hidden />
          </div>
          <dl class="tb-cells">
            <div><dt>${esc(T.sheet.opens)}</dt><dd>${measure ? 'PDF' : 'DWG, DXF'}</dd></div>
            <div><dt>${esc(T.sheet.saves)}</dt><dd>${esc(saves)}</dd></div>
            <div><dt>${esc(T.sheet.price)}</dt><dd>${esc(T.sheet.free)}</dd></div>
            <div><dt>${esc(T.sheet.upload)}</dt><dd>${esc(T.sheet.none)}</dd></div>
          </dl>
        </div>`;
}

function page(L, tool) {
  const T = { ...L.T, code: L.code };
  const lang = L.code;
  const url = SITE + urlOf(lang, tool);
  const title = pick(T.title, tool) + BRAND;
  const description = pick(T.description, tool);
  const h1 = pick(T.h1, tool);
  const hub = byId.hub;
  if ([...title].length > 62) console.warn(`title ${title.length} chars [${lang}/${tool.id}]: ${title}`);
  if ([...description].length > 165) console.warn(`description ${description.length} chars [${lang}/${tool.id}]`);

  const alternates = LANGS.map((l) => `<link rel="alternate" hreflang="${l.hreflang}" href="${SITE}${urlOf(l.code, tool)}" />`).join('\n  ');
  const ld = [
    {
      '@context': 'https://schema.org', '@type': 'WebApplication', name: h1, url, description,
      applicationCategory: 'DesignApplication', operatingSystem: 'Any', browserRequirements: 'Requires JavaScript and WebAssembly',
      inLanguage: L.hreflang, isAccessibleForFree: true,
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
      publisher: { '@type': 'Organization', name: 'CCTVplanner', url: `${SITE}/`, logo: `${SITE}/logo.png` },
    },
    {
      '@context': 'https://schema.org', '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: T.site.breadcrumbHome, item: SITE + mainUrl(lang, '/') },
        { '@type': 'ListItem', position: 2, name: T.site.tools, item: SITE + urlOf(lang, hub) },
        ...(tool.kind === 'hub' ? [] : [{ '@type': 'ListItem', position: 3, name: pick(T.nav, tool), item: url }]),
      ],
    },
    {
      '@context': 'https://schema.org', '@type': 'FAQPage',
      mainEntity: faqOf(T, tool).map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
    },
  ];
  const langOptions = LANGS.map((l) => `<option value="${urlOf(l.code, tool)}"${l.code === lang ? ' selected' : ''} lang="${l.hreflang}">${esc(l.T.name)}</option>`).join('');
  const langLinks = LANGS.map((l) => (l.code === lang ? `<li><span aria-current="true">${esc(l.T.name)}</span></li>` : `<li><a href="${urlOf(l.code, tool)}" hreflang="${l.hreflang}" lang="${l.hreflang}">${esc(l.T.name)}</a></li>`)).join('');
  const ui = { lang, hreflang: L.hreflang, ui: { ...T.ui, download: T.ui.download('%s'), saved: T.ui.saved('%s') }, measure: T.measureUi, sheetDrop: T.sheet.drop('%s') };
  const og = `${SITE}/tools/og/${tool.id}.png`;

  return `<!doctype html>
<html lang="${L.hreflang}" dir="${L.dir}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}" />
  <link rel="canonical" href="${url}" />
  ${alternates}
  <link rel="alternate" hreflang="x-default" href="${SITE}${urlOf('en', tool)}" />
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png" />
  <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon-180.png" />
  <meta name="theme-color" content="#f3f5f8" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="CCTVplanner" />
  <meta property="og:locale" content="${L.og}" />
  <meta property="og:title" content="${esc(title)}" />
  <meta property="og:description" content="${esc(description)}" />
  <meta property="og:url" content="${url}" />
  <meta property="og:image" content="${og}" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta name="twitter:card" content="summary_large_image" />
  <script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>
</head>
<body data-tool="${tool.id}" data-kind="${tool.kind}" data-in="${tool.in}" data-out="${tool.out}">
  <header class="bar">
    <div class="wrap bar-in">
      <a class="logo" href="${mainUrl(lang, '/')}"><img src="/logos/logo-horizontal-dark.svg" alt="CCTVplanner.io" width="170" height="36" /></a>
      <nav class="bar-nav" aria-label="${esc(T.site.tools)}">
        <a href="${urlOf(lang, hub)}"${tool.kind === 'hub' ? ' aria-current="page"' : ''}>${esc(T.site.tools)}</a>
        <a href="${mainUrl(lang, '/calculators')}">${esc(T.site.calculators)}</a>
        <a href="${mainUrl(lang, '/pricing')}">${esc(T.site.pricing)}</a>
      </nav>
      <div class="bar-end">
        <label class="lang-pick"><span class="sr">${esc(T.site.language)}</span><select data-lang-switch>${langOptions}</select></label>
        <a class="btn btn-blue btn-sm" href="${signup(lang, tool, 'header')}">${esc(T.site.start)}</a>
      </div>
    </div>
  </header>
  <main>
    <div class="wrap">
      <section class="intro">
        <nav class="crumbs" aria-label="Breadcrumb"><a href="${mainUrl(lang, '/')}">${esc(T.site.breadcrumbHome)}</a><span aria-hidden="true">/</span>${tool.kind === 'hub' ? `<span>${esc(T.site.tools)}</span>` : `<a href="${urlOf(lang, hub)}">${esc(T.site.tools)}</a><span aria-hidden="true">/</span><span>${esc(pick(T.nav, tool))}</span>`}</nav>
        <h1>${esc(h1)}</h1>
        <p class="lead">${esc(pick(T.lead, tool))}</p>
        <ul class="points">${T.site.points.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>
      </section>
      <section class="tool" id="tool">
        <div class="sheet" id="sheet">
          <div class="frame">
            <ol class="zones zones-x" aria-hidden="true">${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<li>${n}</li>`).join('')}</ol>
            <ol class="zones zones-y" aria-hidden="true">${['A', 'B', 'C', 'D'].map((n) => `<li>${n}</li>`).join('')}</ol>
            <div class="art">${HERO}<ul class="legend">${LEGEND.map((l, i) => `<li style="--c:${l.ink};--i:${i}">${l.name}</li>`).join('')}</ul></div>
            ${titleBlock(T, tool)}
            <div class="stage" id="stage" hidden></div>
          </div>
        </div>
        <aside class="panel" id="panel" hidden></aside>
        <p class="status" id="status" role="status" hidden></p>
      </section>
    </div>
    <div class="wrap content">
${sections(T, tool)}
    </div>
    <section class="cta-band">
      <div class="wrap cta-in">
        <div class="cta-text">
          <h2>${esc(T.site.ctaTitle)}</h2>
          <p>${esc(T.site.ctaBody)}</p>
          <ul class="checks">${T.site.ctaPoints.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>
          <a class="btn btn-blue" href="${signup(lang, tool, 'band')}">${esc(T.site.ctaButton)}</a>
        </div>
        <div class="cta-art">${CCTV}</div>
      </div>
    </section>
    <section class="wrap more">
      <h2>${esc(T.site.moreTitle)}</h2>
      <div class="more-grid">${toolLists(T, tool)}</div>
    </section>
  </main>
  <footer class="foot">
    <div class="wrap foot-in">
      <div class="foot-about">
        <img src="/logos/logo-horizontal-dark.svg" alt="CCTVplanner.io" width="150" height="32" loading="lazy" />
        <p>${esc(T.site.footerAbout)}</p>
        <p class="foot-small">${esc(T.site.footerLicense)} <a href="https://github.com/AleksanderKubiak/cctvplanner-cad-tools">${esc(T.site.source)}</a></p>
      </div>
      <nav class="foot-links" aria-label="CCTVplanner">
        <a href="${mainUrl(lang, '/')}">CCTVplanner</a>
        <a href="${mainUrl(lang, '/calculators')}">${esc(T.site.calculators)}</a>
        <a href="${mainUrl(lang, '/pricing')}">${esc(T.site.pricing)}</a>
        <a href="${mainUrl(lang, '/rodo')}">${esc(T.site.privacy)}</a>
        <a href="${mainUrl(lang, '/terms')}">${esc(T.site.terms)}</a>
      </nav>
      <div class="foot-langs">
        <h2>${esc(T.site.language)}</h2>
        <ul>${langLinks}</ul>
      </div>
    </div>
  </footer>
  <script type="application/json" id="ui">${JSON.stringify(ui).replace(/</g, '\\u003c')}</script>
  <script type="module" src="/src/entry.ts"></script>
</body>
</html>
`;
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
// The pages' root for Vite; the code stays in src/.
fs.symlinkSync('../src', path.join(OUT, 'src'));
const files = [];
const sitemap = [];
for (const L of LANGS) {
  for (const tool of TOOLS) {
    const f = fileOf(L.code, tool);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, page(L, tool));
    files.push(path.relative(OUT, f));
  }
}
const today = new Date().toISOString().slice(0, 10);
for (const tool of TOOLS) {
  for (const L of LANGS) {
    const links = LANGS.map((l) => `    <xhtml:link rel="alternate" hreflang="${l.hreflang}" href="${SITE}${urlOf(l.code, tool)}"/>`).join('\n');
    sitemap.push(`  <url>\n    <loc>${SITE}${urlOf(L.code, tool)}</loc>\n    <lastmod>${today}</lastmod>\n${links}\n    <xhtml:link rel="alternate" hreflang="x-default" href="${SITE}${urlOf('en', tool)}"/>\n  </url>`);
  }
}
fs.mkdirSync(path.join(PUBLIC, 'tools/sample'), { recursive: true });
fs.writeFileSync(path.join(PUBLIC, 'sitemap-tools.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${sitemap.join('\n')}\n</urlset>\n`);
fs.writeFileSync(path.join(PUBLIC, 'tools/sample/sample-office-plan.dxf'), sampleDxf());
// The converter as a service for the planner (src/embed.ts): no content, not
// indexed, not in the sitemap. The planner frames it and exchanges a DXF.
fs.writeFileSync(path.join(OUT, 'tools/embed.html'), `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="robots" content="noindex, nofollow" />
  <title>CCTVplanner CAD tools: DWG to DXF</title>
  <!-- Free software under the GNU GPL v3: https://github.com/AleksanderKubiak/cctvplanner-cad-tools -->
</head>
<body>
  <p id="status" style="font: 13px system-ui, sans-serif; margin: 8px"></p>
  <script type="module" src="/src/embed.ts"></script>
</body>
</html>
`);
files.push('tools/embed.html');
fs.writeFileSync(path.join(OUT, 'pages.json'), JSON.stringify(files, null, 2));
// Social preview images are screenshots of this page (scripts/og.mjs), one per
// tool. Labels are format names only, so one image serves every language.
const ogLabel = (t) => (t.kind === 'convert' ? `${U(t.in)}<i>→</i>${U(t.out)}` : t.kind === 'viewer' ? `${U(t.in)}<svg width="74" height="48" viewBox="0 0 74 48" fill="none" stroke="#697485" stroke-width="4.5"><path d="M4 24C14 9 25 4 37 4s23 5 33 20C60 39 49 44 37 44S14 39 4 24Z"/><circle cx="37" cy="24" r="9"/></svg>` : t.kind === 'measure' ? 'PDF<i>↔</i>m²' : '<span style="font-size:52px">DWG<i> / </i>DXF<i> / </i>PDF</span>');
fs.writeFileSync(path.join(OUT, '_og.html'), `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/src/style.css"><style>
body{margin:0;width:1200px;height:630px;overflow:hidden;background:#f3f5f8}
.og{position:absolute;inset:28px;background:#fff;border:1px solid #d4dbe4;padding:18px}
.og .frame{height:100%;cursor:default}
.og .art svg{inset-inline-start:2%;top:5%;width:60%;height:90%}
.og .plan-hero .l,.og .plan-hero .dims{animation:none;stroke-dashoffset:0;opacity:1}
.og .tblock{width:470px;padding:0}
.og .lbl{font:600 64px/1 var(--cond);letter-spacing:.01em;padding:26px 28px 22px;border-bottom:1px solid var(--ink);display:flex;gap:18px;align-items:center}
.og .lbl i{font-style:normal;color:#697485;font-weight:500}
.og .site{font:600 20px/1 var(--sans);padding:16px 28px;display:flex;justify-content:space-between;align-items:center}
.og .site img{height:30px}
</style></head><body><div class="og"><div class="frame"><div class="art">${HERO}</div><div class="tblock"><div class="lbl" id="lbl"></div><div class="site"><img src="/logos/logo-horizontal-dark.svg" alt=""><span>/tools</span></div></div></div></div>
<script>const L=${JSON.stringify(Object.fromEntries(TOOLS.map((t) => [t.id, ogLabel(t)])))};document.getElementById('lbl').innerHTML=L[new URLSearchParams(location.search).get('t')||'hub'];</script></body></html>`);
console.log(`pages: ${files.length} (${LANGS.map((l) => l.code).join(', ')})`);
