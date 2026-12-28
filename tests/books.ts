import { readFileSync } from 'node:fs';
import { storedPassage, type StoredBook, type Version } from '../src/content/passage';
import { bookSlug } from '../src/content/reference';

export const json = (p: string) => JSON.parse(readFileSync(new URL(`../public/content/${p}`, import.meta.url), 'utf8'));
export const book = (version: Version, name: string): StoredBook => json(`${version.toLowerCase()}/${bookSlug(name)}.json`);
export const read = (version: Version, reference: string) => storedPassage(version, reference, async (v, b) => book(v, b));
