import * as THREE from 'three';

/** Everything the window needs to know about the hour. Colours are linear. */
export interface Daylight {
  /** Sun height: 1 at midday in June, 0 on the horizon, negative at night. */
  altitude: number;
  /** Light the window casts into the room. */
  sky: THREE.Color;
  /** Direct sun through the bars; the window faces west, so afternoons only. */
  sun: THREE.Color;
  /** What is seen through the window. */
  zenith: THREE.Color;
  horizon: THREE.Color;
  /** 0 by day, 1 when the stars are out. */
  night: number;
}

/** Eases from 0 at a to 1 at b; b may be the smaller. */
const smooth = (a: number, b: number, x: number) => THREE.MathUtils.smoothstep((x - a) / (b - a), 0, 1);

/** Seasons are the other way round where summer time falls in January. */
function southern(year: number): boolean {
  return new Date(year, 0, 1).getTimezoneOffset() < new Date(year, 6, 1).getTimezoneOffset();
}

/** Approximate local sun times for a mid-latitude reader; no location is asked for. */
export function sunTimes(now: Date): { rise: number; set: number; noon: number } {
  const y = now.getFullYear();
  const day = (now.getTime() - new Date(y, 0, 1).getTime()) / 864e5;
  const season = Math.sin(((day - 80) / 365) * 2 * Math.PI) * (southern(y) ? -1 : 1);
  const half = 6.1 + 1.45 * season;
  const standard = Math.max(new Date(y, 0, 1).getTimezoneOffset(), new Date(y, 6, 1).getTimezoneOffset());
  const noon = 12.1 + (standard - now.getTimezoneOffset()) / 60;
  return { rise: noon - half, set: noon + half, noon };
}

// Altitude, zenith, horizon, light cast into the room.
const KEYS: [number, number[], number[], number[]][] = [
  [-0.34, [0.0022, 0.004, 0.013], [0.007, 0.012, 0.028], [0.016, 0.027, 0.062]],
  [-0.16, [0.012, 0.022, 0.07], [0.10, 0.065, 0.10], [0.05, 0.065, 0.13]],
  [-0.04, [0.055, 0.09, 0.22], [0.75, 0.29, 0.13], [0.21, 0.17, 0.21]],
  [0.07, [0.13, 0.22, 0.45], [1.25, 0.62, 0.27], [0.46, 0.37, 0.33]],
  [0.28, [0.20, 0.40, 0.80], [0.95, 0.90, 0.80], [0.78, 0.80, 0.82]],
  [0.65, [0.20, 0.44, 0.95], [0.85, 0.97, 1.08], [0.90, 0.97, 1.05]],
];

export function daylightAt(now: Date): Daylight {
  const { rise, set, noon } = sunTimes(now);
  const h = now.getHours() + now.getMinutes() / 60 + now.getSeconds() / 3600;
  const half = (set - rise) / 2;
  // Hours from noon, wrapped so that late evening and early morning are both far from it.
  const from = ((((h - noon + 12) % 24) + 24) % 24) - 12;
  const altitude = Math.sin(Math.max(-1, (half - Math.abs(from)) / half) * (Math.PI / 2));

  let i = 0;
  while (i < KEYS.length - 2 && altitude > KEYS[i + 1][0]) i++;
  const [a, b] = [KEYS[i], KEYS[i + 1]];
  const k = THREE.MathUtils.clamp((altitude - a[0]) / (b[0] - a[0]), 0, 1);
  const blend = (n: 1 | 2 | 3) => new THREE.Color(...(a[n].map((v, c) => v + (b[n][c] - v) * k) as [number, number, number]));

  const west = smooth(0.18, 0.5, from / half);
  const low = smooth(0.55, 0.05, altitude);
  const strength = west * smooth(-0.015, 0.16, altitude);
  const sun = new THREE.Color(1, 0.86 - 0.42 * low, 0.66 - 0.5 * low).multiplyScalar(strength);
  return { altitude, sky: blend(3), sun, zenith: blend(1), horizon: blend(2), night: smooth(-0.1, -0.3, altitude) };
}
