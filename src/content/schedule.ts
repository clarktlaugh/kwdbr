import { parseReference } from './reference';

export interface Reading {
  /** First day of the reading, YYYY-MM-DD in the reader's own time zone. */
  date: string;
  passage: string;
  /** This reading's own episode; without one the playlist is used. */
  podcast?: string;
}

export interface Schedule {
  title: string;
  /** YouTube playlist that accompanies the plan. */
  podcast?: string;
  readings: Reading[];
}

/** Only YouTube links are accepted, since the button says that is where it goes. */
export function podcastUrl(link: unknown): string | undefined {
  if (!link) return undefined;
  const text = String(link);
  const url = URL.canParse(text) ? new URL(text) : null;
  if (url?.protocol !== 'https:' || !/^((www|m|music)\.)?youtube\.com$|^youtu\.be$/.test(url.hostname)) {
    console.warn(`Ignoring podcast link that is not a YouTube address: ${link}`);
    return undefined;
  }
  return url.href;
}

export const podcastFor = (s: Schedule, i: number) => podcastUrl(s.readings[i].podcast) ?? podcastUrl(s.podcast);

export function validateSchedule(data: unknown): Schedule {
  const s = data as Schedule;
  if (!s || !Array.isArray(s.readings) || !s.readings.length) throw new Error('The schedule has no readings');
  for (const r of s.readings) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date) || Number.isNaN(Date.parse(r.date))) throw new Error(`Bad date in schedule: "${r.date}"`);
    parseReference(r.passage);
  }
  return { title: s.title ?? '', podcast: s.podcast, readings: [...s.readings].sort((a, b) => a.date.localeCompare(b.date)) };
}

export function localDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The reading in effect: the last one that has started, or the first if none has. */
export function currentIndex(s: Schedule, today: string): number {
  let i = 0;
  while (i + 1 < s.readings.length && s.readings[i + 1].date <= today) i++;
  return i;
}

const parts = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const long = (d: Date) => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric' });

/** "January 1 – 7", "January 29 – February 4", or a single day for daily readings. */
export function dateLabel(s: Schedule, i: number): string {
  const start = parts(s.readings[i].date);
  const next = s.readings[i + 1];
  if (!next) return `From ${long(start)}`;
  const end = parts(next.date);
  end.setDate(end.getDate() - 1);
  if (end <= start) return long(start);
  return `${long(start)} – ${end.getMonth() === start.getMonth() ? end.getDate() : long(end)}`;
}

export function startsLabel(iso: string): string {
  return `Begins ${long(parts(iso))}`;
}
