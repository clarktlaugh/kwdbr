// Import the public-domain ASV, BSB and JPS 1917 (Tanakh) into public/content/<version>/<book>.json
//   node scripts/import-translations.mjs Genesis
// Behind a proxy, run with NODE_USE_ENV_PROXY=1.
import { mkdir, writeFile } from 'node:fs/promises';

const SCROLL = 'https://raw.githubusercontent.com/scrollmapper/bible_databases/master/formats/json/';
const OPEN = 'https://raw.githubusercontent.com/seven1m/open-bibles/master/';
const SEFARIA = 'https://storage.googleapis.com/sefaria-export/json/Tanakh/';
// USFX code and Sefaria section for each book as it is added.
const BOOKS = { Genesis: ['GEN', 'Torah'], Exodus: ['EXO', 'Torah'], Leviticus: ['LEV', 'Torah'], Numbers: ['NUM', 'Torah'], Deuteronomy: ['DEU', 'Torah'] };

// Verses where Sefaria's copy departs from the 1917 wording; the other source has it right.
const JPS_OTHER = new Set(['Genesis 6:2', 'Genesis 6:4', 'Genesis 7:7', 'Genesis 9:20', 'Genesis 18:23', 'Genesis 32:1']);

const get = async (url, kind = 'json') => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res[kind]();
};
const tidy = (s) => s.replace(/\s+/g, ' ').trim();
const letters = (s) => s.toLowerCase().replace(/[^a-z]/g, '');

const flat = (data, book) => {
  const b = data.books.find((x) => x.name === book);
  if (!b) throw new Error(`No ${book}`);
  return b.chapters.map((c) => c.verses.map((v) => tidy(v.text)));
};

/** Bring [supplied words] over from a bracketed copy, wherever the wording around them agrees. */
function withBrackets(clean, marked) {
  const words = clean.split(' ');
  const plain = marked.replace(/[[\]]/g, '').split(/\s+/);
  if (words.length !== plain.length) return clean;
  let on = false;
  const italic = marked.split(/\s+/).map((w) => {
    if (w.includes('[')) on = true;
    const was = on;
    if (w.includes(']')) on = false;
    return was;
  });
  if (!words.every((w, i) => !italic[i] || letters(w) === letters(plain[i]))) return clean;
  return words
    .map((w, i) => {
      if (!italic[i]) return w;
      const [, core, tail] = /^(.*?)([.,;:?!]*)$/.exec(w);
      return `${italic[i - 1] ? '' : '['}${core}${italic[i + 1] ? '' : ']'}${tail}`;
    })
    .join(' ');
}

async function asv(book, all, zefania) {
  const g = zefania.split(/<BIBLEBOOK /).find((b) => b.includes(`bname="${book}"`));
  const marked = [...(g ?? '').matchAll(/<CHAPTER.*?<\/CHAPTER>/gs)].map(([c]) => [...c.matchAll(/<VERS[^>]*>(.*?)<\/VERS>/gs)].map((v) => tidy(v[1].replace(/<[^>]+>/g, ''))));
  return flat(all, book).map((c, i) => c.map((v, j) => (marked[i]?.[j] ? withBrackets(v, marked[i][j]) : v)));
}

async function jps(book, all) {
  const file = encodeURIComponent('The Holy Scriptures A New Translation JPS 1917.json');
  const { text } = await get(`${SEFARIA}${BOOKS[book][1]}/${book}/English/${file}`);
  const other = flat(all, book);
  const curl = (s) =>
    s.replaceAll('G-d', 'God').replaceAll('L-rd', 'Lord').replaceAll('O HaShem', 'O LORD').replaceAll('The HaShem', 'The LORD').replaceAll('HaShem', 'the LORD')
      .replaceAll('--', '—').replace(/(^|[\s—(])'/g, '$1‘').replaceAll("'", '’');
  return text.map((c, i) =>
    c.map((raw, j) => {
      if (JPS_OTHER.has(`${book} ${i + 1}:${j + 1}`)) return curl(other[i][j]);
      const known = new Set((other[i]?.[j] ?? '').split(/[^A-Za-z]+/));
      return tidy(raw.replace(/<[^>]+>/g, ''))
        .replace(/s’(?=[a-z])/g, 's’ ')
        // Footnote letters run into the word they mark: "agotten".
        .replace(/\b[a-z][a-z]+\b/g, (w) => (!known.has(w) && known.has(w.slice(1)) ? w.slice(1) : w));
    }),
  );
}

/** Paragraphs and poetry from USFX; section headings, cross-references and footnotes are left out. */
function bsb(book, xml) {
  const from = xml.indexOf(`<book id="${BOOKS[book][0]}"`);
  const src = xml
    .slice(from, xml.indexOf('</book>', from))
    .replace(/<f [^>]*>.*?<\/f>/gs, '')
    .replace(/<s( [^>]*)?>.*?<\/s>/gs, '')
    .replace(/<p sfm="(r|mt|d)"[^>]*>.*?<\/p>/gs, '')
    .replace(/<(h|id|toc)( [^>]*)?>.*?<\/\1>/gs, '')
    .replace(/<\/?(w|ve)\b[^>]*>/g, '');
  const chapters = [];
  let para = null;
  for (const [token, name, attrs] of src.matchAll(/<\/?([a-z]+)([^>]*)>|[^<]+/g)) {
    if (!name) {
      const t = token.replace(/\s+/g, ' ');
      if (!t.trim()) continue;
      if (!para) throw new Error(`Text outside a paragraph: ${t}`);
      para.items.push({ t });
    } else if (token.startsWith('</')) {
      if (name === 'p' || name === 'q') para = null;
    } else if (name === 'c') chapters.push([]);
    else if (name === 'p' || name === 'q') {
      para = name === 'q' ? { kind: 'poetry', level: Number(/level="(\d)"/.exec(attrs)?.[1] ?? 1) - 1, items: [] } : { kind: 'prose', items: [] };
      chapters.at(-1)?.push(para);
    } else if (name === 'v') para.items.push({ v: Number(/id="(\d+)"/.exec(attrs)[1]) });
  }
  return chapters.map((c) => c.filter((p) => p.items.length));
}

const books = process.argv.slice(2);
if (!books.length || books.some((b) => !BOOKS[b])) {
  console.error(`usage: node scripts/import-translations.mjs <Book> ...\nknown books: ${Object.keys(BOOKS).join(', ')} (add others to BOOKS)`);
  process.exit(1);
}
const [ASV, JPS, zefania, usfx] = await Promise.all([get(`${SCROLL}ASV.json`), get(`${SCROLL}JPS.json`), get(`${OPEN}eng-asv.zefania.xml`, 'text'), get(`${OPEN}eng-bsb.usfx.xml`, 'text')]);
for (const book of books) {
  const out = { ASV: await asv(book, ASV, zefania), JPS: await jps(book, JPS), BSB: bsb(book, usfx) };
  for (const [version, chapters] of Object.entries(out)) {
    const dir = new URL(`../public/content/${version.toLowerCase()}/`, import.meta.url);
    await mkdir(dir, { recursive: true });
    await writeFile(new URL(`${book.toLowerCase().replaceAll(' ', '-')}.json`, dir), JSON.stringify({ book, translation: version, chapters }));
    console.log(book, version, chapters.length, 'chapters');
  }
}
