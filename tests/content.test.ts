import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { italicRuns, parseEsvText, storedPassage, type StoredBook, type Version } from '../src/content/passage';
import { bookSlug, parseReference } from '../src/content/reference';
import { currentIndex, dateLabel, localDate, podcastFor, validateSchedule } from '../src/content/schedule';

const json = (p: string) => JSON.parse(readFileSync(new URL(`../public/content/${p}`, import.meta.url), 'utf8'));
const schedule = validateSchedule(json('schedule.json'));

describe('references', () => {
  it('parses chapters, ranges and verses', () => {
    expect(parseReference('Genesis 1')).toMatchObject({ book: 'Genesis', startChapter: 1, endChapter: 1 });
    expect(parseReference('Genesis 1-3')).toMatchObject({ startChapter: 1, endChapter: 3 });
    expect(parseReference('1 Samuel 3:2-9')).toMatchObject({ book: '1 Samuel', startChapter: 3, startVerse: 2, endChapter: 3, endVerse: 9 });
    expect(parseReference('Genesis 1:1-2:3')).toMatchObject({ startVerse: 1, endChapter: 2, endVerse: 3 });
    expect(parseReference('Song of Solomon 2')).toMatchObject({ book: 'Song of Solomon', startChapter: 2 });
  });
  it('rejects nonsense', () => {
    for (const bad of ['Genesis', 'Genesis 3-1', 'Genesis 1:9-2', '']) expect(() => parseReference(bad)).toThrow();
  });
});

describe('schedule', () => {
  it('covers Genesis weekly from January 1, 2027', () => {
    expect(schedule.readings).toHaveLength(50);
    expect(schedule.readings[0]).toEqual({ date: '2027-01-01', passage: 'Genesis 1' });
    expect(schedule.readings[49]).toEqual({ date: '2027-12-10', passage: 'Genesis 50' });
  });
  it.each(['KJV', 'ASV', 'BSB', 'JPS'] as Version[])('has every scheduled passage in the %s', (version) => {
    for (const { passage } of schedule.readings) {
      const ref = parseReference(passage);
      expect(storedPassage(version, json(`${version.toLowerCase()}/${bookSlug(ref.book)}.json`), ref, passage).paras.length).toBeGreaterThan(1);
    }
  });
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
  it('selects verse ranges across chapters', () => {
    const p = storedPassage('KJV', genesis, parseReference('Genesis 1:30-2:2'), 'Genesis 1:30-2:2');
    expect(p.paras.map((x) => (x.kind === 'chapter' ? `c${x.n}` : (x.items[0] as { v: number }).v))).toEqual(['c1', 30, 31, 'c2', 1, 2]);
  });
  it('sets supplied words in italics', () => {
    expect(italicRuns('darkness [was] upon')).toEqual([{ t: 'darkness ' }, { t: 'was', i: true }, { t: ' upon' }]);
  });
});

describe('other translations', () => {
  it('has every verse of Genesis exactly once, in order', () => {
    for (const v of ['ASV', 'BSB', 'JPS'] as Version[]) {
      const p = storedPassage(v, json(`${v.toLowerCase()}/genesis.json`), parseReference('Genesis 1-50'), 'Genesis 1-50');
      const numbers = p.paras.flatMap((x) => (x.kind === 'chapter' ? [] : x.items.flatMap((i) => ('v' in i ? [i.v] : []))));
      expect(numbers).toHaveLength(1533);
      expect(numbers.every((n, i) => n === 1 || n === numbers[i - 1] + 1)).toBe(true);
    }
  });
  it('keeps the wording of the 1917 Tanakh', () => {
    const text = JSON.stringify(json('jps/genesis.json'));
    expect(text).not.toMatch(/HaShem|G-d|L-rd|agotten|aconfound/);
    expect(text).toContain('that the LORD God made earth and heaven');
  });
  it('trims BSB paragraphs to the verses asked for', () => {
    const p = storedPassage('BSB', json('bsb/genesis.json'), parseReference('Genesis 2:23-24'), 'Genesis 2:23-24');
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
});
