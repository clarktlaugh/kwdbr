import { parseSections } from './content/reference';
import { VERSIONS, type Item, type Passage } from './content/passage';

/** Page geometry in page units (1000 × 1400 = the 2.0 × 2.8 paper). */
export const PAGE = { w: 1000, h: 1400, top: 128, bottom: 118, inner: 128, outer: 96 };

export const BODY = '"EB Garamond", serif';
const DISPLAY = '"IM Fell English SC", serif';
const INK = '#241509';
const RUBRIC = '#8a1f14';

export interface Glyphs {
  text: string;
  x: number;
  y: number;
  font: string;
  color: string;
}

export interface Page {
  glyphs: Glyphs[];
  /** Index of the first word on the page; lets a place survive re-pagination. */
  firstWord: number;
  /** How far down the page the text runs, 0 at the head and 1 at the foot. */
  end: number;
}

/** Where the words go on a page that fills the screen by itself, in page units from its top left corner. */
export interface Frame { left: number; right: number; top: number; bottom: number }

export type Measure = (text: string, font: string) => number;

interface Word {
  runs: { text: string; font: string; color: string; w: number; dy: number }[];
  w: number;
  index: number;
}

/** With a frame, every page is set inside it; without, as the left and right pages of an open book. */
export function typeset(p: Passage, size: number, measure: Measure, frame?: Frame): Page[] {
  const isLeft = (i: number) => i % 2 === 0; // page 1 is a left-hand page
  const margin = (i: number) => (frame ? frame.left : isLeft(i) ? PAGE.outer : PAGE.inner);
  const width = frame ? frame.right - frame.left : PAGE.w - PAGE.inner - PAGE.outer;
  const top = frame ? frame.top : PAGE.top;
  const lh = size * 1.34;
  const bottom = frame ? frame.bottom : PAGE.h - PAGE.bottom;
  const roman = `500 ${size}px ${BODY}`;
  const italic = `italic 500 ${size}px ${BODY}`;
  const numeral = `600 ${size * 0.62}px ${BODY}`;
  const space = measure(' ', roman);

  const pages: Page[] = [];
  let page!: Page;
  let y = 0;
  let count = 0;
  const left = () => margin(pages.length - 1);

  const newPage = () => {
    page = { glyphs: [], firstWord: count, end: 0 };
    pages.push(page);
    y = top;
  };
  const centred = (text: string, font: string, color: string, baseline: number) =>
    page.glyphs.push({ text, font, color, y: baseline, x: left() + (width - measure(text, font)) / 2 });
  const fitted = (text: string, px: number, max = width) => {
    const w = measure(text, `${px}px ${DISPLAY}`);
    return w > max ? (px * max) / w : px;
  };

  const words = (items: Item[], slanted = false): Word[] => {
    const out: Word[] = [];
    let cur: Word | null = null;
    const add = (text: string, font: string, color: string, dy = 0) => {
      cur ??= { runs: [], w: 0, index: count++ };
      const w = measure(text, font);
      cur.runs.push({ text, font, color, w, dy });
      cur.w += w;
    };
    const flush = () => {
      if (cur) out.push(cur);
      cur = null;
    };
    for (const it of items) {
      if ('v' in it) {
        flush();
        add(`${it.v}\u2009`, numeral, RUBRIC, -size * 0.3);
        continue;
      }
      for (const part of it.t.split(/(\s+)/)) {
        if (!part) continue;
        if (/^\s/.test(part)) {
          // A verse number stays glued to the word that follows it.
          if ((cur as Word | null)?.runs.every((r) => r.dy)) continue;
          flush();
        } else add(part, !it.i === slanted ? italic : roman, INK);
      }
    }
    flush();
    return out;
  };

  const drawLine = (line: Word[], x: number, avail: number, justify: boolean) => {
    const natural = line.reduce((s, w) => s + w.w, 0) + space * (line.length - 1);
    const slack = avail - natural;
    const gap = space + (justify && line.length > 1 && slack < avail * 0.32 ? slack / (line.length - 1) : 0);
    for (const w of line) {
      let rx = x;
      for (const r of w.runs) {
        page.glyphs.push({ text: r.text, x: rx, y: y + size + r.dy, font: r.font, color: r.color });
        rx += r.w;
      }
      x += w.w + gap;
    }
  };

  const setWords = (ws: Word[], indent: number, hang: number, justify: boolean, cap = 0) => {
    let i = 0;
    let n = 0;
    while (i < ws.length) {
      if (y + lh > bottom) {
        newPage();
        page.firstWord = ws[i].index;
        cap = 0;
      }
      const inset = cap && n < 2 ? cap : n === 0 ? indent : hang;
      const avail = width - inset;
      let w = ws[i].w;
      let j = i + 1;
      while (j < ws.length && w + space + ws[j].w <= avail) w += space + ws[j++].w;
      drawLine(ws.slice(i, j), left() + inset, avail, justify && j < ws.length);
      y += lh;
      i = j;
      n++;
    }
    // A drop cap reserves two lines even when the first verse is short.
    if (cap && n < 2) y += lh * (2 - n);
  };

  newPage();
  const books = new Set(parseSections(p.reference).map((s) => s.refs[0].book));
  const title = p.title ?? (books.size > 1 ? 'Readings' : [...books][0]);
  const titleSize = fitted(title, 104);
  centred(title, `${titleSize}px ${DISPLAY}`, INK, y + 74);
  y += 120;

  let opening = true;
  for (const para of p.paras) {
    if (para.kind === 'chapter' || para.kind === 'heading') {
      const text = para.kind === 'heading' ? para.text : (para.label ?? `Chapter ${para.n}`);
      const h = fitted(text, Math.max(38, size * 1.15));
      if (y + h * 1.6 + lh * 3 > bottom) newPage();
      if (y > top + 130) y += h * 0.5;
      centred(text, `${h}px ${DISPLAY}`, RUBRIC, y + h * 0.8);
      y += h * 1.5;
      opening = true;
      continue;
    }
    if (para.kind === 'title') {
      setWords(words(para.items, true), 0, 0, false);
      y += lh * 0.25;
      continue;
    }
    let items = para.items;
    let cap = 0;
    if (opening && para.kind !== 'poetry' && 'v' in items[0] && items[0].v === 1) {
      // Drop cap, taking the place of the number 1.
      const first = items.findIndex((it) => 't' in it);
      const it = items[first] as { t: string } | undefined;
      const m = it && /^(¶\s*)?([“‘"']?\p{L})(.*)$/su.exec(it.t);
      if (m) {
        const capFont = `${lh * 2.05}px ${DISPLAY}`;
        cap = measure(m[2], capFont) + size * 0.22;
        if (y + lh * 2 > bottom) newPage();
        page.glyphs.push({ text: m[2], x: left(), y: y + lh * 2 - size * 0.32, font: capFont, color: RUBRIC });
        items = [{ t: m[3] }, ...items.slice(first + 1)];
      }
    }
    opening = false;
    if (para.kind === 'poetry') setWords(words(items), size * (1 + para.level), size * (2.4 + para.level), false);
    else setWords(words(items), para.kind === 'prose' && !cap ? size : 0, 0, true, cap);
    if (para.kind === 'verse') y += lh * 0.12;
  }

  if (p.notice) {
    const s = Math.max(20, size * 0.62);
    const font = `italic 500 ${s}px ${BODY}`;
    const lines: string[] = [];
    for (const w of p.notice.split(' ')) {
      const l = lines.at(-1);
      if (l !== undefined && measure(`${l} ${w}`, font) <= width) lines[lines.length - 1] = `${l} ${w}`;
      else lines.push(w);
    }
    if (y + s * 1.6 + lines.length * s * 1.25 > bottom) newPage();
    y += s * 1.6;
    for (const l of lines) {
      page.glyphs.push({ text: l, x: left(), y, font, color: '#5a4632' });
      y += s * 1.25;
    }
  }

  for (const pg of pages) pg.end = (Math.max(...pg.glyphs.map((s) => s.y)) + size * 0.3) / PAGE.h;

  // Running heads and folios; alone on a screen, the toolbar gives the page instead.
  pages.forEach((pg, i) => {
    const x0 = margin(i);
    const mid = (text: string, font: string) => x0 + (width - measure(text, font)) / 2;
    const head = `30px ${DISPLAY}`;
    const name = p.title ?? p.reference;
    const edition = isLeft(i) && !frame ? '' : ` · ${VERSIONS[p.version].short}`;
    let text = name + edition;
    for (let n = name.length; measure(text, head) > width; ) text = `${name.slice(0, --n).replace(/[\s;,]+$/, '')}…${edition}`;
    if (i > 0) pg.glyphs.push({ text, font: head, color: '#5a3a22', x: mid(text, head), y: top - 40 });
    if (frame) return;
    const folio = `500 26px ${BODY}`;
    pg.glyphs.push({ text: String(i + 1), font: folio, color: '#5a3a22', x: mid(String(i + 1), folio), y: PAGE.h - 58 });
  });
  return pages;
}

/** The page holding a given word. */
export function pageOfWord(pages: Page[], word: number): number {
  let i = 0;
  while (i + 1 < pages.length && pages[i + 1].firstWord <= word) i++;
  return i;
}
