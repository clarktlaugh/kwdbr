import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hasItems, italicRuns, offered, parseEsvText, type Para, type Passage, type StoredBook, type Version } from '../src/content/passage';
import { BOOKS, formatReference, parseReference, parseSections, singly } from '../src/content/reference';
import { currentIndex, dateLabel, localDate, podcastFor, validateSchedule } from '../src/content/schedule';
import { book, json, read } from './books';

const schedule = validateSchedule({
  readings: Array.from({ length: 50 }, (_, i) => ({ date: localDate(new Date(2027, 0, 1 + 7 * i)), passage: `Genesis ${i + 1}` })),
});
const numbersIn = (p: Passage) => p.paras.flatMap((x) => (hasItems(x) ? x.items.flatMap((i) => ('v' in i ? [i.v] : [])) : []));
const outline = (paras: Para[]) => paras.map((x) => (x.kind === 'chapter' ? (x.label ?? `Chapter ${x.n}`) : x.kind === 'heading' ? `# ${x.text}` : x.kind === 'title' ? 'title' : (x.items[0] as { v: number }).v));

describe('references', () => {
  it('parses chapters, ranges and verses', () => {
    expect(parseReference('Genesis 1')).toMatchObject({ book: 'Genesis', startChapter: 1, endChapter: 1 });
    expect(parseReference('Genesis 1-3')).toMatchObject({ startChapter: 1, endChapter: 3 });
    expect(parseReference('1 Samuel 3:2-9')).toMatchObject({ book: '1 Samuel', startChapter: 3, startVerse: 2, endChapter: 3, endVerse: 9 });
    expect(parseReference('Genesis 1:1-2:3')).toMatchObject({ startVerse: 1, endChapter: 2, endVerse: 3 });
    expect(parseReference('Song of Solomon 2')).toMatchObject({ book: 'Song of Solomon', startChapter: 2 });
  });
  it('rejects nonsense', () => {
    for (const bad of ['Genesis', 'Genesis 3-1', 'Genesis 1:9-2', '', 'Gensis 1', '3:16']) expect(() => parseReference(bad)).toThrow();
  });
});

describe('readings of several passages', () => {
  const labels = (r: string) => parseSections(r).map((s) => s.label);
  it('carries the book and chapter over', () => {
    expect(labels('Genesis 1:1-5; 3:15; Psalm 23; 24; John 1:1-5, 14, 3:16; Jude')).toEqual(['Genesis 1:1-5', 'Genesis 3:15', 'Psalm 23', 'Psalm 24', 'John 1:1-5, 14, 3:16', 'Jude']);
    expect(parseSections('John 1:1-5, 14, 3:16')[0].refs.map((r) => [r.startChapter, r.startVerse, r.endVerse])).toEqual([[1, 1, 5], [1, 14, 14], [3, 16, 16]]);
    expect(parseSections('Genesis 1, 3')[0].refs.map((r) => [r.startChapter, r.startVerse])).toEqual([[1, undefined], [3, undefined]]);
    expect(labels('Psalm 1, John 3')).toEqual(['Psalm 1', 'John 3']);
    for (const bad of ['3:16; John 1', 'John 3:16;', 'John 3:16; 9:9-2']) expect(() => parseSections(bad)).toThrow();
  });
  it('heads each passage, and chapters only where one runs on', async () => {
    const p = await read('KJV', 'Isaiah 9:6-7; John 1:4-5, 14; Genesis 1:31-2:1; Jude 1:1');
    expect(outline(p.paras)).toEqual(['# Isaiah 9:6-7', 6, 7, '# John 1:4-5, 14', 4, 5, 14, '# Genesis 1:31-2:1', 31, 'Chapter 2', 1, '# Jude 1:1', 1]);
    expect(outline((await read('BSB', 'Jude')).paras)[0]).toBe(1);
  });
  it('offers the Tanakh only for readings wholly from the Old Testament', async () => {
    expect(['Isaiah 9:6; Psalm 23', 'John 3:16', 'Isaiah 9:6; John 3:16'].map((r) => offered('JPS', r))).toEqual([true, false, false]);
    expect(['KJV', 'ASV', 'BSB', 'ESV'].every((v) => offered(v as Version, 'John 3:16'))).toBe(true);
    expect((await read('JPS', 'Isaiah 9:6; John 3:16')).version).toBe('KJV');
    expect((await read('JPS', 'Isaiah 9:6; Psalm 23')).version).toBe('JPS');
  });
  it('refuses verses that do not exist', async () => {
    await expect(read('KJV', 'John 3:16-99')).rejects.toThrow('John 3 has only 36 verses');
    await expect(read('KJV', 'John 22')).rejects.toThrow('no chapter 22');
  });
});

describe('schedule', () => {
  it('changes reading on the day itself', () => {
    const at = (d: string) => schedule.readings[currentIndex(schedule, d)].passage;
    expect(at('2026-12-27')).toBe('Genesis 1');
    expect(at('2027-01-07')).toBe('Genesis 1');
    expect(at('2027-01-08')).toBe('Genesis 2');
    expect(at('2028-05-01')).toBe('Genesis 50');
  });
  it('labels weekly and daily entries', () => {
    expect(dateLabel(schedule, 0)).toBe('January 1 – 7');
    expect(dateLabel(schedule, 4)).toBe('January 29 – February 4');
    const daily = validateSchedule({ readings: [{ date: '2027-01-02', passage: 'Genesis 2' }, { date: '2027-01-01', passage: 'Genesis 1' }] });
    expect(dateLabel(daily, 0)).toBe('January 1');
    const years = validateSchedule({ readings: ['2027-12-10', '2027-12-31', '2028-01-07', '2028-01-14'].map((date) => ({ date, passage: 'Genesis 1' })) });
    expect([0, 1, 2, 3].map((i) => dateLabel(years, i))).toEqual(['December 10 – 30, 2027', 'December 31, 2027 – January 6, 2028', 'January 7 – 13, 2028', 'From January 14, 2028']);
  });
  it('links a week to its episode, else to the playlist, and only to YouTube', () => {
    const list = 'https://www.youtube.com/playlist?list=PL1';
    const s = validateSchedule({
      podcast: list,
      readings: [
        { date: '2027-01-01', passage: 'Genesis 1', podcast: 'https://youtu.be/abc' },
        { date: '2027-01-08', passage: 'Genesis 2' },
        { date: '2027-01-15', passage: 'Genesis 3', podcast: 'javascript:alert(1)' },
      ],
    });
    expect([0, 1, 2].map((i) => podcastFor(s, i))).toEqual(['https://youtu.be/abc', list, list]);
    expect(podcastFor(validateSchedule({ readings: [{ date: '2027-01-01', passage: 'Genesis 1' }] }), 0)).toBeUndefined();
  });
  it('uses the local calendar day', () => expect(localDate(new Date(2027, 0, 1, 0, 5))).toBe('2027-01-01'));
});

describe('KJV', () => {
  const genesis: StoredBook = json('kjv/genesis.json');
  it('has every chapter and verse', () => {
    expect(genesis.chapters).toHaveLength(50);
    expect(genesis.chapters.flat()).toHaveLength(1533);
    expect((genesis.chapters as string[][]).flat().every((v) => v.length > 5)).toBe(true);
    expect((genesis.chapters as string[][])[17][2]).toContain('My Lord, if now'); // not LORD
  });
  it('selects verse ranges across chapters', async () => {
    expect(outline((await read('KJV', 'Genesis 1:30-2:2')).paras)).toEqual(['Chapter 1', 30, 31, 'Chapter 2', 1, 2]);
  });
  it('sets supplied words in italics', () => {
    expect(italicRuns('darkness [was] upon')).toEqual([{ t: 'darkness ' }, { t: 'was', i: true }, { t: ' upon' }]);
  });
});

describe('other translations', () => {
  it('has every verse of the Bible once, in order, but for those the ASV and BSB leave out', async () => {
    for (const [v, books, verses] of [['KJV', 66, 31102], ['ASV', 66, 31086], ['BSB', 66, 31086], ['JPS', 39, 23145]] as [Version, number, number][]) {
      let total = 0;
      const names = BOOKS.slice(0, books);
      for (const name of names) {
        const count = book(v, name).chapters.length;
        expect(count, name).toBe(book('KJV', name).chapters.length);
        const numbers = numbersIn(await read(v, `${name} 1-${count}`));
        expect(numbers.every((n, i) => (numbers[i - 1] ?? 0) < n || n === 1), `${v} ${name}`).toBe(true);
        total += numbers.length;
      }
      expect(total, v).toBe(verses);
    }
  });
  it('gives the same verse in every translation, the Tanakh included', async () => {
    for (const [ref, word] of [['Psalm 51:10', 'clean heart'], ['Joel 2:28', 'pour out'], ['Malachi 4:5', 'Elijah'], ['Exodus 20:15', 'steal'], ['Genesis 31:55', 'Laban']])
      for (const v of ['KJV', 'ASV', 'BSB', 'JPS'] as Version[]) expect(JSON.stringify((await read(v, ref)).paras).replace(/[[\]]/g, ''), `${ref} ${v}`).toContain(word);
  });
  it('sets psalm titles apart from verse 1', async () => {
    for (const v of ['KJV', 'ASV', 'BSB', 'JPS'] as Version[]) {
      expect(outline((await read(v, 'Psalm 23')).paras).slice(0, 3)).toEqual(['Psalm 23', 'title', 1]);
      expect(outline((await read(v, 'Psalm 23:2-3')).paras)[1]).not.toBe('title');
    }
  });
  it('is, letter for letter, the text that was checked', () => {
    // docs/bible-text.md describes the check. Change these only after a new import has been compared with its sources.
    const checked = { KJV: '6ce9627f839b77d7', ASV: 'ad3a7c2ca2829224', BSB: '2feeb79201226c80', JPS: 'a7b18963c40ba581' };
    for (const [v, hash] of Object.entries(checked)) {
      const sum = createHash('sha256');
      for (const name of BOOKS.slice(0, v === 'JPS' ? 39 : 66)) sum.update(JSON.stringify(book(v as Version, name)));
      expect(sum.digest('hex').slice(0, 16), v).toBe(hash);
    }
  });
  it('has no doubled stops, stray spaces or unpaired brackets', () => {
    for (const v of ['KJV', 'ASV', 'JPS'] as Version[])
      for (const name of BOOKS.slice(0, v === 'JPS' ? 39 : 66))
        for (const verse of (book(v, name).chapters as string[][]).flat()) {
          expect(verse).not.toMatch(/[,;:?!][’”]?\s*[.,;:]|[^.] ?\. ?\.$|\w [,.;:?!]|\s\s|[,;:?!] ’|\bhe LORD|\\/);
          expect(verse.replace(/\[[^[\]]+\]/g, '')).not.toMatch(/[[\]]/);
        }
  });
  it('keeps the wording of the 1917 Tanakh', () => {
    const text = JSON.stringify(json('jps/genesis.json'));
    expect(text).not.toMatch(/HaShem|G-d|L-rd|agotten|aconfound/);
    expect(text).toContain('that the LORD God made earth and heaven');
  });
  it('trims BSB paragraphs to the verses asked for', async () => {
    const p = await read('BSB', 'Genesis 2:23-24');
    expect(p.paras.map((x) => x.kind)).toEqual(['chapter', 'prose', 'poetry', 'poetry', 'poetry', 'poetry', 'prose']);
  });
});

describe('ESV text', () => {
  it('parses prose, poetry and chapter changes', () => {
    const text = '  [1] First verse. [2] Second verse,\n\n    a line of song,\n        an answering line.\n\n  [3] Prose again.\n\n  [1] Next chapter.';
    expect(parseEsvText(text, parseReference('Genesis 1-2'))).toEqual([
      { kind: 'chapter', n: 1 },
      { kind: 'prose', items: [{ v: 1 }, { t: 'First verse. ' }, { v: 2 }, { t: 'Second verse, ' }] },
      { kind: 'poetry', level: 0, items: [{ t: 'a line of song, ' }] },
      { kind: 'poetry', level: 1, items: [{ t: 'an answering line. ' }] },
      { kind: 'prose', items: [{ v: 3 }, { t: 'Prose again. ' }] },
      { kind: 'chapter', n: 2 },
      { kind: 'prose', items: [{ v: 1 }, { t: 'Next chapter. ' }] },
    ]);
  });
  it('sets a paragraph after ESV poetry as prose', () => {
    const text = '    [27] A line,\n        an answer.\n    \n    \n      [28] And then prose. [29] More of it.\n\n';
    expect(parseEsvText(text, parseReference('Genesis 1:27-29')).map((p) => p.kind)).toEqual(['chapter', 'poetry', 'poetry', 'prose']);
  });
  it('knows psalm titles, and leaves out the letters of Psalm 119', () => {
    const lines = (...l: string[]) => l.join('\n');
    const [three, four] = parseSections('Psalm 3-4')[0].refs.flatMap(singly);
    expect([three, four].map(formatReference)).toEqual(['Psalms 3', 'Psalms 4']);
    expect(singly(parseReference('Psalm 3:5-5:2')).map(formatReference)).toEqual(['Psalms 3:5-176', 'Psalms 4', 'Psalms 5:1-2']);
    expect(outline(parseEsvText(lines('  A Psalm of David.', '', '    [1] A line,'), four))).toEqual(['Psalm 4', 'title', 1]);
    expect(outline(parseEsvText(lines('  Aleph', '', '    [8] One.', '', '  Beth', '', '    [9] Two.'), parseReference('Psalm 119:8-9')))).toEqual(['Psalm 119', 8, 9]);
  });
});
