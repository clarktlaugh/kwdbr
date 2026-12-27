import { describe, expect, it } from 'vitest';
import { daylightAt, sunTimes } from '../src/scene/daylight';

const at = (month: number, h: number, m = 0) => daylightAt(new Date(2027, month, 15, h, m));

describe('window light', () => {
  it('is dark at night and bright by day', () => {
    for (const month of [0, 3, 6, 10]) {
      for (const h of [0, 1, 2, 23]) expect(at(month, h).night, `${month} ${h}`).toBeGreaterThan(0.8);
      expect(at(month, 12).night).toBe(0);
      expect(at(month, 12).sky.g).toBeGreaterThan(at(month, 0).sky.g * 10);
    }
  });
  it('lets the sun in only in the afternoon', () => {
    expect(at(5, 9).sun.r).toBe(0);
    expect(at(5, 12).sun.r).toBe(0);
    expect(at(5, 17).sun.r).toBeGreaterThan(0.5);
    expect(at(5, 23).sun.r).toBe(0);
  });
  it('changes smoothly through the day', () => {
    let last = at(2, 0).sky.g;
    for (let m = 1; m < 1440; m++) {
      const now = at(2, 0, m).sky.g;
      expect(Math.abs(now - last)).toBeLessThan(0.02);
      last = now;
    }
  });
  it('has longer days in summer', () => {
    const len = (month: number) => (({ rise, set }) => set - rise)(sunTimes(new Date(2027, month, 21, 12)));
    expect(Math.abs(len(5) - len(11))).toBeGreaterThan(4);
  });
});
