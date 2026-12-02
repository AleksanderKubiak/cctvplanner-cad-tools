// SPDX-License-Identifier: GPL-3.0-or-later
// Every language file must have the same shape as en.mjs: the same keys, the
// same list lengths, functions where English has functions, and every text a
// page can ask for must come out as a non-empty string. Also flags titles and
// descriptions that search results would cut, and long dashes.
import { TOOLS, loadLanguages } from './content.mjs';

const LANGS = await loadLanguages();
const EN = LANGS.find((l) => l.code === 'en').T;
const BRAND = ' | CCTVplanner';
let errors = 0;
const err = (lang, msg) => { errors++; console.error(`✗ ${lang}: ${msg}`); };

function shape(a, b, lang, at) {
  if (typeof a === 'function') {
    if (typeof b !== 'function') return err(lang, `${at} should be a function`);
    return;
  }
  if (Array.isArray(a)) {
    if (!Array.isArray(b)) return err(lang, `${at} should be a list`);
    if (a.length !== b.length) err(lang, `${at} has ${b.length} items, English has ${a.length}`);
    a.forEach((v, i) => shape(v, b[i], lang, `${at}[${i}]`));
    return;
  }
  if (a && typeof a === 'object') {
    if (!b || typeof b !== 'object') return err(lang, `${at} should be an object`);
    for (const k of Object.keys(a)) {
      if (at.endsWith('ui.layerWords')) continue;
      if (!(k in b)) err(lang, `${at}.${k} is missing`);
      else shape(a[k], b[k], lang, `${at}.${k}`);
    }
    for (const k of Object.keys(b)) if (!(k in a) && !at.endsWith('ui.layerWords')) err(lang, `${at}.${k} is not in English`);
    return;
  }
  if (typeof b !== 'string' || !b.trim()) err(lang, `${at} is empty`);
}

const texts = [];
function collect(v, lang, at) {
  if (typeof v === 'string') { texts.push([lang, at, v]); return; }
  if (Array.isArray(v)) { v.forEach((x, i) => collect(x, lang, `${at}[${i}]`)); return; }
  if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) collect(x, lang, `${at}.${k}`);
}

for (const L of LANGS) {
  const T = L.T;
  shape(EN, T, L.code, 'T');
  const rules = new Intl.PluralRules(L.hreflang).resolvedOptions().pluralCategories;
  for (const c of rules) if (!T.ui?.layerWords?.[c]) err(L.code, `ui.layerWords.${c} is missing`);
  for (const tool of TOOLS) {
    const pick = (table) => { const v = table?.[tool.kind]; return typeof v === 'function' ? v(tool.in, tool.out) : v; };
    try {
      const title = pick(T.title) + BRAND;
      const desc = pick(T.description);
      if ([...title].length > 62) err(L.code, `title of ${tool.id} is ${[...title].length} characters: ${title}`);
      if ([...desc].length > 165) err(L.code, `description of ${tool.id} is ${[...desc].length} characters`);
      collect([title, desc, pick(T.h1), pick(T.lead), pick(T.nav), pick(T.howTitle), pick(T.whyTitle), pick(T.getTitle)], L.code, tool.id);
      if (tool.kind === 'convert') collect([T.how.convert(tool.in, tool.out), T.why.convertOut[tool.out], T.faq.viewer(tool.in)], L.code, tool.id);
      if (tool.kind === 'viewer') collect([T.how.viewer(tool.in), T.why.viewer(tool.in), T.faq.viewer(tool.in)], L.code, tool.id);
    } catch (e) {
      err(L.code, `${tool.id} failed: ${e.message}`);
    }
  }
  collect(T, L.code, 'T');
  collect([T.sheet.drop('DWG'), T.sheet.open('DWG'), T.ui.download('PDF'), T.ui.saved('x.pdf')], L.code, 'fn');
}
for (const [lang, at, s] of texts) {
  if (/[—]/.test(s)) err(lang, `${at} has a long dash: ${s.slice(0, 60)}`);
  if (/undefined|\[object/.test(s)) err(lang, `${at}: ${s.slice(0, 60)}`);
}
console.log(errors ? `\n${errors} problem(s)` : `✓ ${LANGS.length} languages: ${LANGS.map((l) => l.code).join(', ')}`);
process.exit(errors ? 1 : 0);
