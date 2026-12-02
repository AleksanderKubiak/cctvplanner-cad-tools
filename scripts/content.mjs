// SPDX-License-Identifier: GPL-3.0-or-later
// What pages exist: the tools, the languages, where each page lives.
// Page text is in ./i18n/<lang>.mjs; a language is published only when its
// file exists, so hreflang never points at a page that is not there.
import fs from 'node:fs';
import path from 'node:path';

export const SITE = 'https://cctvplanner.io';
/** Every page sits under /tools, or /<lang>/tools, as on the main site. */
export const BASE = '/tools';

/** The planner's languages, in its order: code, hreflang, Open Graph locale, direction. */
export const LANG_META = [
  ['en', 'en', 'en_US'], ['pl', 'pl', 'pl_PL'], ['de', 'de', 'de_DE'], ['es', 'es', 'es_ES'],
  ['fil', 'fil', 'fil_PH'], ['hi', 'hi', 'hi_IN'], ['id', 'id', 'id_ID'], ['pt-br', 'pt-BR', 'pt_BR'],
  ['pt-pt', 'pt-PT', 'pt_PT'], ['tr', 'tr', 'tr_TR'], ['ar', 'ar', 'ar_SA', 'rtl'], ['vi', 'vi', 'vi_VN'],
  ['th', 'th', 'th_TH'], ['ja', 'ja', 'ja_JP'], ['ko', 'ko', 'ko_KR'], ['fr', 'fr', 'fr_FR'],
  ['it', 'it', 'it_IT'], ['uk', 'uk', 'uk_UA'], ['cs', 'cs', 'cs_CZ'], ['nl', 'nl', 'nl_NL'],
  ['hu', 'hu', 'hu_HU'], ['lt', 'lt', 'lt_LT'], ['ro', 'ro', 'ro_RO'], ['sv', 'sv', 'sv_SE'],
  ['bg', 'bg', 'bg_BG'], ['da', 'da', 'da_DK'], ['el', 'el', 'el_GR'], ['et', 'et', 'et_EE'],
  ['fi', 'fi', 'fi_FI'], ['hr', 'hr', 'hr_HR'], ['lv', 'lv', 'lv_LV'], ['sk', 'sk', 'sk_SK'],
  ['sl', 'sl', 'sl_SI'],
].map(([code, hreflang, og, dir = 'ltr']) => ({ code, hreflang, og, dir }));

export const TOOLS = [
  { id: 'hub', kind: 'hub', in: 'any', out: 'all' },
  { id: 'dwg-to-dxf', kind: 'convert', in: 'dwg', out: 'dxf' },
  { id: 'dwg-to-pdf', kind: 'convert', in: 'dwg', out: 'pdf' },
  { id: 'dwg-to-png', kind: 'convert', in: 'dwg', out: 'png' },
  { id: 'dwg-to-jpg', kind: 'convert', in: 'dwg', out: 'jpg' },
  { id: 'dwg-to-svg', kind: 'convert', in: 'dwg', out: 'svg' },
  { id: 'dxf-to-pdf', kind: 'convert', in: 'dxf', out: 'pdf' },
  { id: 'dxf-to-png', kind: 'convert', in: 'dxf', out: 'png' },
  { id: 'dxf-to-jpg', kind: 'convert', in: 'dxf', out: 'jpg' },
  { id: 'dxf-to-svg', kind: 'convert', in: 'dxf', out: 'svg' },
  { id: 'dwg-viewer', kind: 'viewer', in: 'dwg', out: 'view' },
  { id: 'dxf-viewer', kind: 'viewer', in: 'dxf', out: 'view' },
  { id: 'measure-pdf', kind: 'measure', in: 'pdf', out: 'measure' },
];

/** Groups for tool lists: which tools, under which heading key. */
export const GROUPS = [
  ['dwg', ['dwg-to-dxf', 'dwg-to-pdf', 'dwg-to-png', 'dwg-to-jpg', 'dwg-to-svg']],
  ['dxf', ['dxf-to-pdf', 'dxf-to-png', 'dxf-to-jpg', 'dxf-to-svg']],
  ['view', ['dwg-viewer', 'dxf-viewer']],
  ['pdf', ['measure-pdf']],
];

const I18N = path.join(path.dirname(new URL(import.meta.url).pathname), 'i18n');
/** Languages whose page text exists, in the planner's order. */
export async function loadLanguages() {
  const out = [];
  for (const meta of LANG_META) {
    const file = path.join(I18N, `${meta.code}.mjs`);
    if (!fs.existsSync(file)) continue;
    out.push({ ...meta, T: (await import(file)).default });
  }
  return out;
}

/** Path of a page on the site (no trailing slash, as on the main site). */
export const urlOf = (lang, tool) => `${lang === 'en' ? '' : `/${lang}`}${BASE}${tool.id === 'hub' ? '' : `/${tool.id}`}`;
/** The main site's own pages, in a language. */
export const mainUrl = (lang, p) => `${lang === 'en' ? '' : `/${lang}`}${p}`;
