import { currentIndex, type Schedule } from './content/schedule';

/** Where the reader left off. Kept by date and passage, so it survives changes elsewhere in the schedule. */
export interface Place {
  date: string;
  passage: string;
  /** First word of the page they were on. */
  word: number;
  /** They had the end of the passage open in front of them. */
  done: boolean;
  /** The day they were last there. */
  day: string;
}

const KEY = 'place-2027'; // places saved before the 2027 plan was settled would skip its first week

export function loadPlace(store: Pick<Storage, 'getItem'>): Place | null {
  try {
    const p = JSON.parse(store.getItem(KEY) ?? 'null') as Place | null;
    if (typeof p?.passage !== 'string' || typeof p.date !== 'string') return null;
    return { date: p.date, passage: p.passage, word: Number.isInteger(p.word) && p.word > 0 ? p.word : 0, done: p.done === true, day: String(p.day ?? '') };
  } catch {
    return null;
  }
}

export function savePlace(store: Pick<Storage, 'setItem'>, p: Place): void {
  try {
    store.setItem(KEY, JSON.stringify(p));
  } catch {
    // Private windows may refuse storage; the place still holds for this visit.
  }
}

/** Finds a place in the schedule, or -1 if its passage is no longer there. */
export function locate(s: Schedule, place: Pick<Place, 'date' | 'passage'>): number {
  const exact = s.readings.findIndex((r) => r.passage === place.passage && r.date === place.date);
  return exact < 0 ? s.readings.findIndex((r) => r.passage === place.passage) : exact;
}

/**
 * Where to open the book. A new reader starts at the current reading. Anyone else goes back to
 * their own place, however far behind; if they had finished that reading on an earlier day,
 * the next one in order is opened, provided its day has come.
 */
export function resume(s: Schedule, today: string, place: Place | null): { index: number; word: number; done: boolean } {
  const current = currentIndex(s, today);
  if (!place) return { index: current, word: 0, done: false };
  const index = locate(s, place);
  if (index < 0) return { index: current, word: 0, done: false };
  if (place.done && place.day < today && index < current) return { index: index + 1, word: 0, done: false };
  return { index, word: place.word, done: place.done };
}

/** Whether turning pages may carry on into the neighbouring reading. Only the reading plan goes past the current one. */
export function mayPass(s: Schedule, today: string, index: number, dir: 1 | -1): boolean {
  return dir > 0 ? index < currentIndex(s, today) : index > 0;
}
