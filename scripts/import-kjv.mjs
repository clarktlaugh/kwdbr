// Import public-domain KJV (1769) books into public/content/kjv/<book>.json
//   node scripts/import-kjv.mjs Genesis Exodus "Song of Solomon"
// Words the translators supplied are kept in [brackets]; the app sets them in italics.
import { mkdir, writeFile } from 'node:fs/promises';

const SOURCE = 'https://raw.githubusercontent.com/farskipper/kjv/master/json/verses-1769.json';
const OUT = new URL('../public/content/kjv/', import.meta.url);

const books = process.argv.slice(2);
if (!books.length) {
  console.error('usage: node scripts/import-kjv.mjs <Book> [<Book> ...]');
  process.exit(1);
}

const res = await fetch(SOURCE);
if (!res.ok) throw new Error(`KJV download failed: HTTP ${res.status}`);
const verses = Object.entries(await res.json());
await mkdir(OUT, { recursive: true });

for (const book of books) {
  const chapters = [];
  for (const [ref, raw] of verses) {
    const m = /^(.+) (\d+):(\d+)$/.exec(ref);
    if (!m || m[1] !== book) continue;
    const text = raw.replace(/^#\s*/, '').replace(/\s+/g, ' ').trim();
    (chapters[Number(m[2]) - 1] ??= [])[Number(m[3]) - 1] = text;
  }
  if (!chapters.length) throw new Error(`No such book in source: ${book}`);
  const slug = book.toLowerCase().replaceAll(' ', '-');
  await writeFile(new URL(`${slug}.json`, OUT), JSON.stringify({ book, translation: 'KJV', chapters }));
  console.log(`${book}: ${chapters.length} chapters, ${chapters.flat().length} verses`);
}
