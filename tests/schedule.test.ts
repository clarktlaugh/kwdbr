import { expect, it } from 'vitest';
import { hasItems, offered, type Version } from '../src/content/passage';
import { validateSchedule } from '../src/content/schedule';
import { json, read } from './books';

// The live schedule. This also runs before every deploy, so a mistyped reading never reaches the site.
const { readings } = validateSchedule(json('schedule.json'));

it('has one reading for each date', () => expect(new Set(readings.map((r) => r.date)).size).toBe(readings.length));
it.each(['KJV', 'ASV', 'BSB', 'JPS'] as Version[])('has every scheduled passage in the %s', async (version) => {
  for (const { date, passage } of readings.filter((r) => offered(version, r.passage))) {
    const { paras } = await read(version, passage).catch((e) => {
      throw new Error(`${date}, "${passage}": ${e.message}`);
    });
    expect(paras.some(hasItems), `${date}, "${passage}"`).toBe(true);
  }
});
