import type { Reference } from './reference';

export type Version = 'KJV' | 'ESV';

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

export interface KjvBook {
  book: string;
  chapters: string[][];
}

/** Turns "darkness [was] upon" into roman and italic runs, as printed KJVs mark supplied words. */
export function italicRuns(text: string): Item[] {
  return text
    .split(/(\[[^\]]*\])/)
    .filter(Boolean)
    .map((t) => (t.startsWith('[') ? { t: t.slice(1, -1), i: true } : { t }));
}

export function kjvPassage(book: KjvBook, ref: Reference, reference: string): Passage {
  const paras: Para[] = [];
  for (let c = ref.startChapter; c <= ref.endChapter; c++) {
    const verses = book.chapters[c - 1];
    if (!verses) throw new Error(`${book.book} has no chapter ${c}`);
    const from = c === ref.startChapter ? (ref.startVerse ?? 1) : 1;
    const to = c === ref.endChapter ? (ref.endVerse ?? verses.length) : verses.length;
    if (from > verses.length || to > verses.length) throw new Error(`${book.book} ${c} has only ${verses.length} verses`);
    paras.push({ kind: 'chapter', n: c });
    for (let v = from; v <= to; v++) paras.push({ kind: 'verse', items: [{ v }, ...italicRuns(verses[v - 1])] });
  }
  return { version: 'KJV', reference, paras };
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
