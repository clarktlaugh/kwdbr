import { describe, expect, it } from 'vitest';
import { hasItems } from '../src/content/passage';
import { read } from './books';
import { FONT, loadSettings, saveSettings } from '../src/settings';
import { PAGE, pageOfWord, typeset } from '../src/typeset';
import { crossing, HALF } from '../src/scene/ribbon';

const measure = (t: string, font: string) => t.length * Number(/([\d.]+)px/.exec(font)![1]) * 0.42;
const passage = (n: number) => read('KJV', `Genesis ${n}`);
const squash = (s: string) => s.replace(/\s/g, '');

describe('typesetting', () => {
  it.each([22, 32, 60, 110])('keeps every word inside the page at size %i', async (size) => {
    for (const n of [1, 10, 24, 49]) {
      const p = await passage(n);
      const pages = typeset(p, size, measure);
      const body = pages.flatMap((pg) => pg.glyphs);
      for (const g of body) {
        expect(g.y).toBeLessThanOrEqual(PAGE.h - 40);
        expect(g.x).toBeGreaterThan(0);
        expect(g.x + measure(g.text, g.font)).toBeLessThan(PAGE.w);
      }
      // Nothing lost: the drop cap replaces verse 1's number, all else must be present in order.
      const want = squash(p.paras.flatMap((x) => (hasItems(x) ? x.items.map((i) => ('v' in i ? (i.v === 1 ? '' : i.v) : i.t)) : [])).join('')).replace('¶', '');
      const heads = new Set(['Genesis', `Chapter ${n}`, `Genesis ${n}`, `Genesis ${n} · KJV`]);
      const got = squash(pages.map((pg) => pg.glyphs.filter((g) => !heads.has(g.text) && g.y !== PAGE.h - 58).map((g) => g.text).join('')).join('')).replace('¶', '');
      expect(got).toBe(want);
    }
  });
  it('keeps every page inside its frame when shown one at a time', async () => {
    const frame = { left: 350, right: 900, top: 150, bottom: 1220 };
    const pages = typeset(await passage(1), 32, measure, frame);
    expect(pages.length).toBeGreaterThan(2);
    for (const g of pages.flatMap((p) => p.glyphs)) {
      expect(g.x).toBeGreaterThanOrEqual(frame.left - 0.01);
      expect(g.x + measure(g.text, g.font)).toBeLessThanOrEqual(frame.right + 1);
      expect(g.y).toBeLessThanOrEqual(frame.bottom + 1);
    }
  });

  it('sets a reading of several passages, with its title, headings and every verse number', async () => {
    const p = { ...(await read('KJV', 'Psalm 23; Isaiah 9:6-7; John 1:4-5, 14')), title: 'The Light of the World' };
    const pages = typeset(p, 44, measure);
    const seen = pages.flatMap((pg) => pg.glyphs.map((g) => g.text.trim()));
    for (const t of ['The Light of the World', 'Psalm 23', 'Isaiah 9:6-7', 'John 1:4-5, 14', '6', '7', '4', '5', '14']) expect(seen).toContain(t);
    const long = await read('KJV', Array.from({ length: 12 }, (_, i) => `Song of Solomon ${(i % 8) + 1}:1-2`).join('; '));
    for (const g of typeset(long, 32, measure).flatMap((pg) => pg.glyphs)) expect(g.x + measure(g.text, g.font)).toBeLessThan(PAGE.w);
  });
  it('keeps the place when the size changes', async () => {
    const small = typeset(await passage(1), 24, measure);
    const large = typeset(await passage(1), 60, measure);
    expect(large.length).toBeGreaterThan(small.length);
    const i = pageOfWord(large, small[1].firstWord);
    expect(large[i].firstWord).toBeLessThanOrEqual(small[1].firstWord);
    expect(large[i + 1].firstWord).toBeGreaterThan(small[1].firstWord);
  });
});

describe('settings', () => {
  it('round-trips and survives bad data', () => {
    const m = new Map<string, string>();
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    expect(loadSettings(store)).toEqual({ fontSize: FONT.fallback, version: 'KJV' });
    saveSettings(store, { fontSize: 28, version: 'ESV' });
    expect(loadSettings(store)).toEqual({ fontSize: 28, version: 'ESV' });
    m.set('settings', '{oops');
    expect(loadSettings(store).fontSize).toBe(FONT.fallback);
    m.set('settings', '{"fontSize":9000}');
    expect(loadSettings(store).fontSize).toBe(FONT.fallback);
  });
});

describe('ribbon marker', () => {
  it('crosses the final page without covering its words', () => {
    const inner = PAGE.inner / 500;
    for (let end = 0.15; end <= 0.93; end += 0.02) {
      const text = 1.4 - 2.8 * end; // lowest line, in page units up from the middle
      const path = crossing(end);
      path.slice(1).forEach((p, i) => {
        // the ribbon's upper edge
        const d = p.clone().sub(path[i]).normalize();
        const edge = { x: p.x - d.y * HALF, y: p.y + d.x * HALF };
        if (edge.x > inner) expect(edge.y, `end ${end.toFixed(2)} at ${edge.x.toFixed(2)}`).toBeLessThan(text);
      });
      expect(path[0].y).toBeGreaterThan(1.4);
      expect(path.at(-1)!.y).toBeCloseTo(-1.4);
      // square to the edge, so that it hangs without a crease
      const [q, r] = path.slice(-2);
      expect(Math.abs(r.x - q.x)).toBeLessThan(0.15 * (q.y - r.y));
    }
  });
});
