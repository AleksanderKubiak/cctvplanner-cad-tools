// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 CCTVplanner.io. Part of the free CAD tools at
// cctvplanner.io/tools. This program is free software: you can redistribute
// it and/or modify it under the terms of the GNU General Public License,
// version 3 or (at your option) any later version.
/**
 * Text as CAD stores it, made readable: the %% control codes of single-line
 * text, \U+ escapes, and the formatting language of paragraph text (MTEXT),
 * of which only the words and line breaks are kept.
 */
import { GLYPH_ADVANCE } from './model';

const fromHex = (h: string) => String.fromCodePoint(parseInt(h, 16));

/** \U+00F3 and friends, used by every DXF writer for characters outside
 *  the file's code page. */
export function unicodeEscapes(s: string): string {
  return s.includes('\\U+') || s.includes('\\u+') ? s.replace(/\\[Uu]\+([0-9A-Fa-f]{4})/g, (_, h) => fromHex(h)) : s;
}

/** Single-line text: %%c diameter, %%d degree, %%p plus-minus, %%nnn a
 *  character by number; %%u, %%o, %%k (underline, overline, strike) are
 *  switches with nothing to show. */
export function singleLine(raw: string): string {
  let s = unicodeEscapes(raw);
  if (!s.includes('%%')) return s;
  s = s.replace(/%%(\d{3})/g, (_, d) => String.fromCharCode(Number(d)));
  return s.replace(/%%([cCdDpPuUoOkK%])/g, (_, c: string) => {
    switch (c.toLowerCase()) {
      case 'c': return 'Ø';
      case 'd': return '°';
      case 'p': return '±';
      case '%': return '%';
      default: return '';
    }
  });
}

/** Paragraph text without its formatting, split into lines. */
export function paragraphLines(raw: string): string[] {
  const s = unicodeEscapes(raw);
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '{' || ch === '}') continue;
    if (ch !== '\\') { out += ch; continue; }
    const code = s[i + 1];
    if (code === undefined) break;
    i++;
    switch (code) {
      case 'P': case 'X': case 'n': out += '\n'; break;
      case '~': out += ' '; break;
      case '\\': case '{': case '}': out += code; break;
      case 'S': {
        // Stacked text a^b, a/b or a#b, ended by ";": shown as a/b.
        const end = s.indexOf(';', i + 1);
        const body = end < 0 ? s.slice(i + 1) : s.slice(i + 1, end);
        out += body.replace(/[\^#]/g, '/').replace(/\/\s+/, '/');
        i = end < 0 ? s.length : end;
        break;
      }
      case 'L': case 'l': case 'O': case 'o': case 'K': case 'k': case 'N':
        break;
      default:
        // Codes with a value up to ";" (font, height, width, tracking,
        // oblique, alignment, colour, paragraph): skipped whole.
        if ('fFHWQTACcp'.includes(code)) {
          const end = s.indexOf(';', i + 1);
          i = end < 0 ? s.length : end;
        } else {
          out += code;
        }
    }
  }
  return singleLine(out).split('\n').map((l) => l.replace(/\s+$/, ''));
}

/** Word wrap for paragraph text set to a width, from an estimate of the
 *  letters' advance (the reader has no fonts to measure with). */
export function wrap(lines: string[], width: number, height: number): string[] {
  if (!(width > 0) || !(height > 0)) return lines;
  const perLine = Math.max(1, Math.floor((width * 1.04) / (height * GLYPH_ADVANCE)));
  const out: string[] = [];
  for (const line of lines) {
    if (line.length <= perLine) { out.push(line); continue; }
    let cur = '';
    for (const word of line.split(/(?<=\s)/)) {
      if (cur && (cur + word).trimEnd().length > perLine) { out.push(cur.trimEnd()); cur = ''; }
      cur += word;
    }
    out.push(cur.trimEnd());
  }
  return out;
}

// -------------------------------------- Central European, read as Western

/**
 * Polish (or Czech, Slovak, Hungarian...) text that passed through a
 * Western code page on its way into the file: each Windows-1250 byte shows
 * as the Windows-1252 or Latin-1 character with the same number, and
 * "Działka" reads "Dzia³ka". Survey offices' software does this when it
 * labels its paragraph font as Western. `lookalike` takes such a character
 * back to the letter its byte stands for in Windows-1250.
 */
const lookalike = new Map<string, string>();
try {
  const central = new TextDecoder('windows-1250');
  const western = new TextDecoder('windows-1252');
  for (let n = 128; n < 256; n++) {
    const byte = new Uint8Array([n]);
    const letter = central.decode(byte);
    if (letter.toLowerCase() === letter.toUpperCase()) continue; // not a letter
    for (const shown of new Set([western.decode(byte), String.fromCharCode(n)])) {
      if (shown !== letter) lookalike.set(shown, letter);
    }
  }
} catch {
  /* no Windows-1250 decoder: text is left as it is */
}

const isLetter = (ch: string) => ch.toLowerCase() !== ch.toUpperCase();
/** A unit or symbol with a superscript, which stays as written. */
const WITH_SUPERSCRIPT = /^(?:mm|cm|dm|km|m|x|y|z|r)[¹²³]$/i;

function mend(word: string): string {
  let odd = 0; let plain = 0;
  for (const ch of word) { if (lookalike.has(ch)) odd++; else plain++; }
  if (!odd || !plain || WITH_SUPERSCRIPT.test(word)) return word;
  let out = '';
  for (const ch of word) out += lookalike.get(ch) ?? ch;
  return out;
}

/** Text with its misread Central European letters put back. Only words
 *  mixing such characters with ordinary letters change. */
export function centralEuropean(text: string): string {
  if (!lookalike.size) return text;
  let out = ''; let word = '';
  for (const ch of text) {
    if (isLetter(ch) || lookalike.has(ch)) { word += ch; continue; }
    out += mend(word) + ch;
    word = '';
  }
  return out + mend(word);
}

/** Letters found only in Central European code pages. */
export const CENTRAL_EUROPEAN_LETTERS = /[ąćęłńśźżčďěňřťůőűăşţĄĆĘŁŃŚŹŻČĎĚŇŘŤŮŐŰĂŞŢ]/;
