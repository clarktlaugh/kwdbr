import { describe, expect, it } from 'vitest';
import { validateSchedule } from '../src/content/schedule';
import { loadPlace, mayPass, resume, savePlace, type Place } from '../src/place';

const s = validateSchedule({
  readings: ['2027-01-01', '2027-01-08', '2027-01-15', '2027-01-22'].map((date, i) => ({ date, passage: `Genesis ${i + 1}` })),
});
const at = (n: number, more: Partial<Place> = {}): Place => ({ date: s.readings[n].date, passage: s.readings[n].passage, word: 120, done: false, day: s.readings[n].date, ...more });

describe('the reader’s place', () => {
  it('starts a new reader at the current reading', () => {
    expect(resume(s, '2027-01-16', null)).toEqual({ index: 2, word: 0, done: false });
    expect(resume(s, '2026-12-28', null).index).toBe(0);
  });
  it('never moves on a reader who has fallen behind', () => {
    expect(resume(s, '2027-02-20', at(0))).toEqual({ index: 0, word: 120, done: false });
  });
  it('opens the next in order, not the current one, after a finished reading', () => {
    expect(resume(s, '2027-01-25', at(0, { done: true }))).toEqual({ index: 1, word: 0, done: false });
  });
  it('stays put when finished today, or when the next is not due', () => {
    expect(resume(s, '2027-01-25', at(0, { done: true, day: '2027-01-25' })).index).toBe(0);
    expect(resume(s, '2027-01-14', at(1, { done: true }))).toEqual({ index: 1, word: 120, done: true });
  });
  it('keeps a place chosen ahead of the plan', () => {
    expect(resume(s, '2027-01-02', at(3)).index).toBe(3);
  });
  it('follows a reading whose date moved, and lets go of one that is gone', () => {
    expect(resume(s, '2027-01-25', at(1, { date: '2027-03-03' })).index).toBe(1);
    expect(resume(s, '2027-01-25', at(1, { passage: 'Exodus 1' })).index).toBe(3);
  });
  it('lets pages run on in order up to the current reading only', () => {
    expect(mayPass(s, '2027-01-16', 1, 1)).toBe(true);
    expect(mayPass(s, '2027-01-16', 2, 1)).toBe(false);
    expect(mayPass(s, '2027-01-16', 3, 1)).toBe(false);
    expect(mayPass(s, '2027-01-16', 0, -1)).toBe(false);
    expect(mayPass(s, '2027-01-16', 3, -1)).toBe(true);
  });
  it('round-trips and survives bad data', () => {
    const m = new Map<string, string>();
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    expect(loadPlace(store)).toBeNull();
    savePlace(store, at(2));
    expect(loadPlace(store)).toEqual(at(2));
    for (const bad of ['{oops', '7', '{"word":3}']) {
      m.set('place-2027', bad);
      expect(loadPlace(store)).toBeNull();
    }
  });
});
