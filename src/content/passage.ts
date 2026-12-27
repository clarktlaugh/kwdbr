import type { Reference } from './reference';

export type Version = 'KJV' | 'ASV' | 'BSB' | 'JPS' | 'ESV';

/** In menu order. */
export const VERSIONS: Record<Version, { short: string; name: string }> = {
  KJV: { short: 'KJV', name: 'King James Version' },
  ASV: { short: 'ASV', name: 'American Standard Version' },
  BSB: { short: 'BSB', name: 'Berean Standard Bible' },
  JPS: { short: 'Tanakh', name: 'Tanakh (JPS 1917)' },
  ESV: { short: 'ESV', name: 'English Standard Version' },
};

export type Item = { v: number } | { t: string; i?: boolean };

export type Para =
  | { kind: 'chapter'; n: number }
  | { kind: 'verse' | 'prose'; items: Item[] }
  | { kind: 'poetry'; level: number; items: Item[] };

export interface Passage {
  version: Version;
  reference: string;
  paras: Para[];
  notice?: string;
}

/** A stored book: plain verses, or for the BSB its own paragraphs and poetry. */
export interface StoredBook {
  book: string;
  chapters: string[][] | Para[][];
}

/** Turns "darkness [was] upon" into roman and italic runs, as printed KJVs mark supplied words. */
export function italicRuns(text: string): Item[] {
  return text
    .split(/(\[[^\]]*\])/)
    .filter(Boolean)
    .map((t) => (t.startsWith('[') ? { t: t.slice(1, -1), i: true } : { t }));
}

/** Keeps only the wanted verses of a chapter set in paragraphs. */
function trimParas(paras: Para[], from: number, to: number): Para[] {
  let v = 0;
  return paras.flatMap((p) => {
    if (p.kind === 'chapter') return [];
    const items = p.items.filter((it) => {
      if ('v' in it) v = it.v;
      return v >= from && v <= to;
    });
    return items.length ? [{ ...p, items }] : [];
  });
}

const lastVerse = (paras: Para[]) => Math.max(...paras.flatMap((p) => (p.kind === 'chapter' ? [] : p.items.map((it) => ('v' in it ? it.v : 0)))));

export function storedPassage(version: Version, book: StoredBook, ref: Reference, reference: string): Passage {
  const paras: Para[] = [];
  for (let c = ref.startChapter; c <= ref.endChapter; c++) {
    const chapter = book.chapters[c - 1];
    if (!chapter?.length) throw new Error(`${book.book} has no chapter ${c}`);
    const verses = typeof chapter[0] === 'string' ? (chapter as string[]) : null;
    const count = verses ? verses.length : lastVerse(chapter as Para[]);
    const from = c === ref.startChapter ? (ref.startVerse ?? 1) : 1;
    const to = c === ref.endChapter ? (ref.endVerse ?? count) : count;
    if (from > count || to > count) throw new Error(`${book.book} ${c} has only ${count} verses`);
    paras.push({ kind: 'chapter', n: c });
    if (verses) for (let v = from; v <= to; v++) paras.push({ kind: 'verse', items: [{ v }, ...italicRuns(verses[v - 1])] });
    else paras.push(...trimParas(chapter as Para[], from, to));
  }
  return { version, reference, paras };
}

/**
 * Parses the ESV API's plain text. Verse numbers are "[n]"; prose paragraphs are
 * separated by blank lines; poetry lines are indented by four or more spaces.
 */
export function parseEsvText(text: string, ref: Reference): Para[] {
  const paras: Para[] = [{ kind: 'chapter', n: ref.startChapter }];
  let chapter = ref.startChapter;
  let last = 0;
  let open: Extract<Para, { items: Item[] }> | null = null;

  for (const line of text.replace(/\r/g, '').split('\n')) {
    if (!line.trim()) {
      open = null;
      continue;
    }
    const indent = /^ */.exec(line)![0].length;
    const poetry = indent >= 4;
    if (poetry) open = null;
    for (const piece of line.trim().split(/(\[(?:\d+:)?\d+\])/)) {
      const marker = /^\[(?:(\d+):)?(\d+)\]$/.exec(piece);
      if (!marker && !piece.trim()) continue;
      if (marker) {
        const n = Number(marker[2]);
        if (last && n <= last && chapter < ref.endChapter) {
          paras.push({ kind: 'chapter', n: ++chapter });
          open = null;
        }
        last = n;
      }
      if (!open) {
        open = poetry ? { kind: 'poetry', level: Math.floor(indent / 4) - 1, items: [] } : { kind: 'prose', items: [] };
        paras.push(open);
      }
      open.items.push(marker ? { v: last } : { t: `${piece.trim()} ` });
    }
  }
  return paras;
}
