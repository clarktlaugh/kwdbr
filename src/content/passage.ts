import { isOldTestament, ONE_CHAPTER, parseSections, type Reference, type Section } from './reference';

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
  | { kind: 'chapter'; n: number; label?: string }
  /** Names each passage of a reading made of several. */
  | { kind: 'heading'; text: string }
  /** A psalm's own title, "A Psalm of David". */
  | { kind: 'title'; items: Item[] }
  | { kind: 'verse' | 'prose'; items: Item[] }
  | { kind: 'poetry'; level: number; items: Item[] };

export interface Passage {
  /** A name of its own for the reading, from the schedule. */
  title?: string;
  version: Version;
  reference: string;
  paras: Para[];
  notice?: string;
}

/** A stored book: plain verses, or for the BSB its own paragraphs and poetry. */
export interface StoredBook {
  book: string;
  chapters: string[][] | Para[][];
  /** Psalm titles by number, where the text is plain verses. */
  titles?: Record<string, string>;
}

/** The Tanakh is the Old Testament alone, so it is only a choice for readings wholly from there. */
export const offered = (version: Version, reference: string) =>
  version !== 'JPS' || parseSections(reference).every((s) => isOldTestament(s.refs[0].book));

export const hasItems = (p: Para): p is Extract<Para, { items: Item[] }> => 'items' in p;

/** Turns "darkness [was] upon" into roman and italic runs, as printed KJVs mark supplied words. Brackets that are themselves printed are stored as ⟦ ⟧. */
export function italicRuns(text: string): Item[] {
  const printed = (t: string) => t.replace('⟦', '[').replace('⟧', ']');
  return text
    .split(/(\[[^\]]*\])/)
    .filter(Boolean)
    .map((t) => (t.startsWith('[') ? { t: printed(t.slice(1, -1)), i: true } : { t: printed(t) }));
}

/** Keeps only the wanted verses of a chapter set in paragraphs. */
function trimParas(paras: Para[], from: number, to: number): Para[] {
  let v = 0;
  return paras.flatMap((p): Para[] => {
    if (!hasItems(p)) return [];
    if (p.kind === 'title') return from === 1 ? [p] : [];
    const items = p.items.filter((it) => {
      if ('v' in it) v = it.v;
      return v >= from && v <= to;
    });
    return items.length ? [{ ...p, items }] : [];
  });
}

const lastVerse = (paras: Para[]) => Math.max(...paras.flatMap((p) => (!hasItems(p) ? [] : p.items.map((it) => ('v' in it ? it.v : 0)))));

const chapterPara = (book: string, n: number): Para => ({ kind: 'chapter', n, ...(book === 'Psalms' && { label: `Psalm ${n}` }) });

/** The text of one reference, each chapter under its number. */
export function storedParas(book: StoredBook, ref: Reference): Para[] {
  const paras: Para[] = [];
  for (let c = ref.startChapter; c <= ref.endChapter; c++) {
    const chapter = book.chapters[c - 1];
    if (!chapter?.length) throw new Error(`${book.book} has no chapter ${c}`);
    const verses = typeof chapter[0] === 'string' ? (chapter as string[]) : null;
    const count = verses ? verses.length : lastVerse(chapter as Para[]);
    const from = c === ref.startChapter ? (ref.startVerse ?? 1) : 1;
    const to = c === ref.endChapter ? (ref.endVerse ?? count) : count;
    if (from > count || to > count) throw new Error(`${book.book} ${c} has only ${count} verses`);
    paras.push(chapterPara(ref.book, c));
    if (verses) {
      if (from === 1 && book.titles?.[c]) paras.push({ kind: 'title', items: italicRuns(book.titles[c]) });
      // Verses that a translation leaves out, such as Acts 8:37 in the ASV, are empty.
      for (let v = from; v <= to; v++) if (verses[v - 1]) paras.push({ kind: 'verse', items: [{ v }, ...italicRuns(verses[v - 1])] });
    } else paras.push(...trimParas(chapter as Para[], from, to));
  }
  return paras;
}

/**
 * Puts a reading together. A single passage goes under its chapter numbers; several go under
 * a heading each, and then only a passage that runs on into another chapter shows its number.
 */
export function assemble(sections: Section[], text: Para[][][]): Para[] {
  return sections.flatMap((_, i) => {
    const heading: Para[] = sections.length > 1 ? [{ kind: 'heading', text: sections[i].label }] : [];
    const [first] = sections[i].refs;
    let chapter = sections.length > 1 || ONE_CHAPTER.includes(first.book) ? first.startChapter : 0;
    return heading.concat(
      text[i].flat().filter((p) => {
        if (p.kind !== 'chapter') return true;
        const fresh = p.n !== chapter;
        chapter = p.n;
        return fresh;
      }),
    );
  });
}

/** A whole reading from the stored books; in the KJV where the version asked for is not offered. */
export async function storedPassage(asked: Version, reference: string, book: (v: Version, name: string) => Promise<StoredBook>): Promise<Passage> {
  const sections = parseSections(reference);
  const version = offered(asked, reference) ? asked : 'KJV';
  const text = await Promise.all(sections.map(({ refs }) => Promise.all(refs.map(async (r) => storedParas(await book(version, r.book), r)))));
  return { version, reference, paras: assemble(sections, text) };
}

/**
 * Parses the ESV API's plain text. Verse numbers are "[n]"; prose paragraphs are
 * separated by blank lines and indented by two spaces; poetry lines by four or eight. A paragraph
 * that follows poetry has both, six in all.
 */
export function parseEsvText(text: string, ref: Reference): Para[] {
  const paras: Para[] = [chapterPara(ref.book, ref.startChapter)];
  let chapter = ref.startChapter;
  let last = 0;
  let open: Extract<Para, { items: Item[] }> | null = null;

  for (const line of text.replace(/\r/g, '').split('\n')) {
    if (!line.trim()) {
      open = null;
      continue;
    }
    const indent = /^ */.exec(line)![0].length;
    const poetry = indent >= 4 && indent % 4 === 0;
    if (poetry) open = null;
    if (ref.book === 'Psalms') {
      // "Beth" and the other letters that head the parts of Psalm 119.
      if (chapter === 119 && /^\s*[A-Z][a-z]+( and [A-Z][a-z]+)?\s*$/.test(line)) continue;
      // What comes before the first number is the psalm's title.
      if (!last && !/^\s*\[/.test(line)) {
        paras.push({ kind: 'title', items: [{ t: line.trim() }] });
        continue;
      }
    }
    for (const piece of line.trim().split(/(\[(?:\d+:)?\d+\])/)) {
      const marker = /^\[(?:(\d+):)?(\d+)\]$/.exec(piece);
      if (!marker && !piece.trim()) continue;
      if (marker) {
        const n = Number(marker[2]);
        if (last && n <= last && chapter < ref.endChapter) {
          paras.push(chapterPara(ref.book, ++chapter));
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
