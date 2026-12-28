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

/** Passages that stand under one heading, such as "John 1:1-5, 14". */
export interface Section {
  label: string;
  refs: Reference[];
}

/** In English order; the first 39 are the Old Testament. */
export const BOOKS =
  'Genesis,Exodus,Leviticus,Numbers,Deuteronomy,Joshua,Judges,Ruth,1 Samuel,2 Samuel,1 Kings,2 Kings,1 Chronicles,2 Chronicles,Ezra,Nehemiah,Esther,Job,Psalms,Proverbs,Ecclesiastes,Song of Solomon,Isaiah,Jeremiah,Lamentations,Ezekiel,Daniel,Hosea,Joel,Amos,Obadiah,Jonah,Micah,Nahum,Habakkuk,Zephaniah,Haggai,Zechariah,Malachi,Matthew,Mark,Luke,John,Acts,Romans,1 Corinthians,2 Corinthians,Galatians,Ephesians,Philippians,Colossians,1 Thessalonians,2 Thessalonians,1 Timothy,2 Timothy,Titus,Philemon,Hebrews,James,1 Peter,2 Peter,1 John,2 John,3 John,Jude,Revelation'.split(',');
export const isOldTestament = (book: string) => BOOKS.indexOf(book) < 39;

/** Books of one chapter go without its number: "Jude". */
export const ONE_CHAPTER = ['Obadiah', 'Philemon', '2 John', '3 John', 'Jude'];

const ALIASES: Record<string, string> = { Psalm: 'Psalms', 'Song of Songs': 'Song of Solomon', Revelations: 'Revelation' };
const PATTERN = /^((?:[1-3] )?[A-Za-z][A-Za-z ]*?) (\d+)(?::(\d+))?(?:\s*[-–]\s*(?:(\d+):)?(\d+))?$/;

export function parseReference(input: string): Reference {
  const text = input.trim();
  const m = PATTERN.exec(ONE_CHAPTER.includes(text) ? `${text} 1` : text);
  if (!m) throw new Error(`Unrecognised reference: "${input}"`);
  const book = ALIASES[m[1]] ?? m[1];
  if (!BOOKS.includes(book)) throw new Error(`No such book: "${m[1]}" in "${input}"`);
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

/**
 * A whole reading: passages from anywhere, separated by semicolons, with commas for more from
 * the same chapter or book. As usual the book, and after a comma the chapter, carry over:
 * "Genesis 1:1-5; 3:15; Psalm 23; John 1:1-5, 14".
 */
export function parseSections(input: string): Section[] {
  let before: Reference | null = null;
  const sections: Section[] = [];
  for (const part of input.split(';')) {
    part.split(',').forEach((piece, i) => {
      const text = piece.trim();
      if (/[A-Za-z]/.test(text)) {
        before = parseReference(text);
        sections.push({ label: text, refs: [before] });
        return;
      }
      if (!before) throw new Error(`"${text}" has no book in "${input}"`);
      const { book, endChapter, startVerse } = before;
      const inChapter = i > 0 && startVerse !== undefined && !text.includes(':');
      before = parseReference(`${book} ${inChapter ? `${endChapter}:` : ''}${text}`);
      if (i === 0) sections.push({ label: `${book === 'Psalms' ? 'Psalm' : book} ${text}`, refs: [before] });
      else {
        const section = sections.at(-1)!;
        section.label += `, ${text}`;
        section.refs.push(before);
      }
    });
  }
  return sections;
}

/** Psalms one by one, as each has its own title: "Psalms 3-4" is 3 and 4. */
export function singly(ref: Reference): Reference[] {
  if (ref.book !== 'Psalms') return [ref];
  return Array.from({ length: ref.endChapter - ref.startChapter + 1 }, (_, i) => {
    const n = ref.startChapter + i;
    return { book: ref.book, startChapter: n, endChapter: n, startVerse: i ? undefined : ref.startVerse, endVerse: n === ref.endChapter ? ref.endVerse : undefined };
  });
}

/** Writes a reference out in full, with its proper book name. */
export function formatReference({ book, startChapter, endChapter, startVerse, endVerse }: Reference): string {
  const from = `${book} ${startChapter}${startVerse === undefined ? '' : `:${startVerse}`}`;
  if (endChapter !== startChapter) return `${from}-${endChapter}${endVerse === undefined ? '' : `:${endVerse}`}`;
  if (startVerse === undefined && endVerse !== undefined) return `${from}:1-${endVerse}`;
  // "Psalms 3:5" to its end; no chapter has more verses than Psalm 119.
  if (startVerse !== undefined && endVerse === undefined) return `${from}-176`;
  return endVerse === startVerse ? from : `${from}-${endVerse}`;
}

export const bookSlug = (book: string) => book.toLowerCase().replaceAll(' ', '-');
