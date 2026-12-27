import { VERSIONS, type Version } from './content/passage';

export const FONT = { min: 14, max: 40, step: 2, fallback: 20 };

export interface Settings {
  fontSize: number;
  version: Version;
}

/** Browser storage, or a stand-in where the browser forbids it. */
export function storage(): Pick<Storage, 'getItem' | 'setItem'> {
  try {
    return localStorage;
  } catch {
    return { getItem: () => null, setItem: () => {} };
  }
}

const KEY = 'settings';

export function loadSettings(store: Pick<Storage, 'getItem'>): Settings {
  let raw: Partial<Settings> = {};
  try {
    raw = JSON.parse(store.getItem(KEY) ?? '{}') ?? {};
  } catch {
    // Unreadable settings fall back to the defaults.
  }
  const n = Number(raw.fontSize);
  return {
    fontSize: n >= FONT.min && n <= FONT.max ? n : FONT.fallback,
    version: raw.version && Object.hasOwn(VERSIONS, raw.version) ? raw.version : 'KJV',
  };
}

export function saveSettings(store: Pick<Storage, 'setItem'>, s: Settings): void {
  try {
    store.setItem(KEY, JSON.stringify(s));
  } catch {
    // Private windows may refuse storage; the setting still holds for this visit.
  }
}
