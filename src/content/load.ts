import { kjvPassage, type KjvBook, type Passage, type Version } from './passage';
import { bookSlug, parseReference } from './reference';
import { validateSchedule, type Schedule } from './schedule';

export const isNative = '__TAURI_INTERNALS__' in window;

/** The desktop app reads the live site so schedule changes reach it without a new release. */
const SITE = isNative ? (import.meta.env.VITE_SITE_ORIGIN ?? 'https://kwdbr.netlify.app') : '';

async function getJson<T>(url: string, timeout = 15000): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeout) });
  // Tauri and SPA hosts can answer a missing file with index.html.
  if (!res.ok || !res.headers.get('content-type')?.includes('json')) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

export async function loadSchedule(): Promise<Schedule> {
  if (isNative) {
    try {
      const live = validateSchedule(await getJson(`${SITE}/content/schedule.json`, 4000));
      localStorage.setItem('schedule', JSON.stringify(live));
      return live;
    } catch {
      try {
        const saved = localStorage.getItem('schedule');
        if (saved) return validateSchedule(JSON.parse(saved));
      } catch {
        // fall through to the bundled copy
      }
    }
  }
  return validateSchedule(await getJson(`${import.meta.env.BASE_URL}content/schedule.json`));
}

const books = new Map<string, Promise<KjvBook>>();

function loadKjvBook(book: string): Promise<KjvBook> {
  const slug = bookSlug(book);
  let p = books.get(slug);
  if (!p) {
    const path = `content/kjv/${slug}.json`;
    p = getJson<KjvBook>(import.meta.env.BASE_URL + path).catch((e) => {
      if (isNative) return getJson<KjvBook>(`${SITE}/${path}`);
      throw e;
    });
    p.catch(() => books.delete(slug));
    books.set(slug, p);
  }
  return p;
}

export class EsvUnavailable extends Error {}

/** Crossway limits how much ESV text may be stored, so only a few passages are held, in memory only. */
const esvCache = new Map<string, Passage>();

async function loadEsv(reference: string): Promise<Passage> {
  const hit = esvCache.get(reference);
  if (hit) return hit;
  let res: Response;
  try {
    res = await fetch(`${SITE}/api/esv?passage=${encodeURIComponent(reference)}`, { signal: AbortSignal.timeout(15000) });
  } catch {
    throw new EsvUnavailable('The ESV needs an internet connection.');
  }
  const json = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok || !json) throw new EsvUnavailable(json?.error ?? 'The ESV text could not be loaded.');
  const passage = json as Passage;
  if (esvCache.size >= 4) esvCache.delete(esvCache.keys().next().value!);
  esvCache.set(reference, passage);
  return passage;
}

export async function loadPassage(version: Version, reference: string): Promise<Passage> {
  if (version === 'ESV') return loadEsv(reference);
  const ref = parseReference(reference);
  return kjvPassage(await loadKjvBook(ref.book), ref, reference);
}
