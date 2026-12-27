/** Scripture references such as "Genesis 1", "Genesis 1-2", "Genesis 1:1-5" and "Genesis 1:1-2:3". */
export interface Reference {
  book: string;
  startChapter: number;
  endChapter: number;
  /** Undefined means "from the first verse". */
  startVerse?: number;
  /** Undefined means "to the last verse". */
  endVerse?: number;
}

const PATTERN = /^((?:[1-3] )?[A-Za-z][A-Za-z ]*?) (\d+)(?::(\d+))?(?:\s*[-–]\s*(?:(\d+):)?(\d+))?$/;

export function parseReference(input: string): Reference {
  const m = PATTERN.exec(input.trim());
  if (!m) throw new Error(`Unrecognised reference: "${input}"`);
  const book = m[1];
  const startChapter = Number(m[2]);
  const startVerse = m[3] ? Number(m[3]) : undefined;
  let endChapter = startChapter;
  let endVerse = startVerse;
  if (m[4]) {
    endChapter = Number(m[4]);
    endVerse = Number(m[5]);
  } else if (m[5]) {
    if (startVerse === undefined) endChapter = Number(m[5]);
    else endVerse = Number(m[5]);
  }
  const backwards = endChapter < startChapter || (endChapter === startChapter && (endVerse ?? Infinity) < (startVerse ?? 1));
  if (backwards) throw new Error(`Reference runs backwards: "${input}"`);
  return { book, startChapter, endChapter, startVerse, endVerse };
}

export const bookSlug = (book: string) => book.toLowerCase().replaceAll(' ', '-');
