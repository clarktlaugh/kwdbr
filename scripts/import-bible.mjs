// Import the public-domain KJV (1769), ASV, BSB and JPS 1917 (Tanakh) into public/content/<version>/<book>.json
//   node scripts/import-bible.mjs [cache folder]
// Behind a proxy, run with NODE_USE_ENV_PROXY=1. With a cache folder, downloads are kept and reused.
// Words the translators supplied are kept in [brackets]; the app sets them in italics.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';

const SCROLL = 'https://raw.githubusercontent.com/scrollmapper/bible_databases/master/formats/json/';
const OPEN = 'https://raw.githubusercontent.com/seven1m/open-bibles/master/';
const KJV = 'https://raw.githubusercontent.com/farskipper/kjv/master/json/verses-1769.json';
const SEFARIA = 'https://storage.googleapis.com/sefaria-export/json/Tanakh/';
const OUT = new URL('../public/content/', import.meta.url);

// Name and USFX code, in English order; the first 39 are the Old Testament.
const BOOKS = `Genesis GEN,Exodus EXO,Leviticus LEV,Numbers NUM,Deuteronomy DEU,Joshua JOS,Judges JDG,Ruth RUT,1 Samuel 1SA,2 Samuel 2SA,1 Kings 1KI,2 Kings 2KI,1 Chronicles 1CH,2 Chronicles 2CH,Ezra EZR,Nehemiah NEH,Esther EST,Job JOB,Psalms PSA,Proverbs PRO,Ecclesiastes ECC,Song of Solomon SNG,Isaiah ISA,Jeremiah JER,Lamentations LAM,Ezekiel EZK,Daniel DAN,Hosea HOS,Joel JOL,Amos AMO,Obadiah OBA,Jonah JON,Micah MIC,Nahum NAM,Habakkuk HAB,Zephaniah ZEP,Haggai HAG,Zechariah ZEC,Malachi MAL,Matthew MAT,Mark MRK,Luke LUK,John JHN,Acts ACT,Romans ROM,1 Corinthians 1CO,2 Corinthians 2CO,Galatians GAL,Ephesians EPH,Philippians PHP,Colossians COL,1 Thessalonians 1TH,2 Thessalonians 2TH,1 Timothy 1TI,2 Timothy 2TI,Titus TIT,Philemon PHM,Hebrews HEB,James JAS,1 Peter 1PE,2 Peter 2PE,1 John 1JN,2 John 2JN,3 John 3JN,Jude JUD,Revelation REV`
  .split(',')
  .map((s) => /^(.*) (\w+)$/.exec(s).slice(1));
const TANAKH = BOOKS.slice(0, 39).map(([b]) => b);
const TORAH = TANAKH.slice(0, 5);
const WRITINGS = ['Psalms', 'Proverbs', 'Job', 'Song of Solomon', 'Ruth', 'Lamentations', 'Ecclesiastes', 'Esther', 'Daniel', 'Ezra', 'Nehemiah', '1 Chronicles', '2 Chronicles'];
const roman = (b) => b.replace(/^[123] /, (n) => `${'I'.repeat(Number(n[0]))} `);

// Verses (in Hebrew numbering) where Sefaria's copy departs from the 1917 wording or drops words; the other source has it right.
const JPS_OTHER = new Set(
  `Genesis 6:2 6:4 7:7 9:20 18:23 32:1|Exodus 4:23 6:3 13:2 13:16 13:17 13:19 25:30|Numbers 5:14|2 Kings 18:5 24:6|Isaiah 45:18 52:15 58:1|Jeremiah 9:17 20:6 31:1 39:6|Ezekiel 21:36|Amos 8:2|Zechariah 5:1 5:2|Psalms 30:4 49:1 49:10|Proverbs 4:2 4:3 16:30 17:20|Job 17:1|Ecclesiastes 12:1|Esther 1:1 9:18|Daniel 1:2 2:23|Nehemiah 7:68 7:69 7:70 7:71 7:72 8:18|1 Chronicles 12:22|2 Chronicles 6:1 16:5`
    .split('|')
    .flatMap((s) => {
      const [, book, list] = /^(.*?)((?: \d+:\d+)*)$/.exec(s);
      return list.trim().split(' ').filter(Boolean).map((v) => `${book} ${v}`);
    }),
);

const cache = process.argv[2];
async function get(url, kind = 'json') {
  const file = cache && `${cache}/${url.replace(/[^\w.]+/g, '_').slice(-150)}`;
  let text = file && (await readFile(file, 'utf8').catch(() => null));
  if (!text) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    text = await res.text();
    if (file) await mkdir(cache, { recursive: true }).then(() => writeFile(file, text));
  }
  return kind === 'json' ? JSON.parse(text) : text;
}
const tidy = (s) => s.replace(/\s+/g, ' ').trim();
const letters = (s) => s.toLowerCase().replace(/[^a-z]/g, '');
const wordsOf = (s) => s.toLowerCase().replace(/['’]/g, '').match(/[a-z]+/g) ?? [];

/** Overlap of two texts' words, 0 to 1. */
function alike(a, b) {
  const [x, y] = [wordsOf(a), wordsOf(b)];
  if (!x.length || !y.length) return 0;
  const left = new Map();
  for (const w of x) left.set(w, (left.get(w) ?? 0) + 1);
  let n = 0;
  for (const w of y)
    if (left.get(w)) {
      n++;
      left.set(w, left.get(w) - 1);
    }
  return (2 * n) / (x.length + y.length);
}

const flat = (data, book) => {
  const b = data.books.find((x) => x.name.replace(' of John', '') === roman(book));
  if (!b) throw new Error(`No ${book}`);
  return b.chapters.map((c) => c.verses.map((v) => tidy(v.text)));
};

/** Splits "A Psalm of David. The LORD is my shepherd" where the plain verse is known. */
function titleBefore(text, verse) {
  const [all, plain] = [letters(text), letters(verse)];
  if (!plain || all === plain || !all.endsWith(plain)) return null;
  let need = all.length - plain.length;
  let i = 0;
  while (need) if (/[a-z]/i.test(text[i++])) need--;
  while (!/[a-z]/i.test(text[i]) && !/[‘“'"(]/.test(text[i])) i++;
  return [text.slice(0, i).trim(), text.slice(i).trim()];
}

// ------------------------------------------------------------------ KJV
function kjv(book, verses, withTitles) {
  const name = book === 'Song of Solomon' ? "Solomon's Song" : book;
  const chapters = [];
  for (const [ref, raw] of verses) {
    const m = /^(.+) (\d+):(\d+)$/.exec(ref);
    if (m?.[1] === name) (chapters[m[2] - 1] ??= [])[m[3] - 1] = tidy(raw.replace(/^#\s*/, ''));
  }
  const titles = {};
  if (book === 'Psalms')
    flat(withTitles, book).forEach(([first], i) => {
      const t = i !== 118 && titleBefore(first, chapters[i][0].replace(/[[\]]/g, ''));
      if (t) titles[i + 1] = t[0].replaceAll('–', '-').replace(/\bLord\b/g, 'LORD');
    });
  return { chapters, titles };
}

// ------------------------------------------------------------------ ASV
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

function asv(book, all, zefania) {
  const g = zefania.split(/<BIBLEBOOK /).find((b) => b.startsWith(`bnumber="${BOOKS.findIndex(([n]) => n === book) + 1}"`));
  const marked = [...g.matchAll(/<CHAPTER.*?<\/CHAPTER>/gs)].map(([c]) => [...c.matchAll(/<VERS[^>]*>(.*?)<\/VERS>/gs)].map((v) => tidy(v[1].replace(/<[^>]+>/g, ''))));
  const titles = {};
  const chapters = flat(all, book).map((c, i) =>
    c.map((v, j) => {
      let text = v.replace(/\s*[א-ת]\s*[A-Z]+\.?\s*/, '') // the letters that head the parts of Psalm 119
       .replace(/\[((?:Higgaion\. )?Selah)\]?/g, '$1');
      const m = marked[i]?.[j];
      if (book === 'Psalms' && j === 0 && m) {
        const t = titleBefore(text, m.replace(/[[\]]/g, ''));
        if (t) [titles[i + 1], text] = t;
      }
      const done = m ? withBrackets(text, m) : text;
      // John 7:53-8:11 is bracketed as a whole; here brackets mean italics.
      return done.split('[').length === done.split(']').length ? done : done.replace(/[[\]]/g, '');
    }),
  );
  return { chapters, titles };
}

// ------------------------------------------------------------------ JPS
const HEBREW_LETTERS = 'ALEPH|BETH|GIMEL|DALETH|HE|VAV|ZAIN|HETH|TETH|IOD|YOD|CAPH|KAPH|LAMED|MEM|NUN|SAMECH|AIN|AYIN|PE|TZADE|TSADE|ZADE|KOPH|RESH|SHIN|SCHIN|SIN|TAU|TAV';

/** Both copies combined, still divided as in the Hebrew. */
async function jpsHebrew(book, all) {
  const name = book === 'Song of Solomon' ? 'Song of Songs' : roman(book);
  const section = TORAH.includes(book) ? 'Torah' : WRITINGS.includes(book) ? 'Writings' : 'Prophets';
  const { text } = await get(`${SEFARIA}${section}/${encodeURIComponent(name)}/English/${encodeURIComponent('The Holy Scriptures A New Translation JPS 1917.json')}`);
  const other = flat(all, book);
  const curl = (s) =>
    s.replaceAll('G-d', 'God').replaceAll('L-rd', 'Lord').replaceAll('O HaShem', 'O LORD').replaceAll('The HaShem', 'The LORD').replaceAll('HaShem', 'the LORD')
      .replaceAll('--', '—').replace(/(^|[\s—(])'/g, '$1‘').replaceAll("'", '’').replace(/"([^"]*)"/g, '‘$1’');
  return text.map((c, i) => {
    const verses = c.map((raw, j) => {
      if (JPS_OTHER.has(`${book} ${i + 1}:${j + 1}`)) return curl(other[i][j]);
      const known = new Set((other[i]?.[j] ?? '').split(/[^A-Za-z]+/));
      let t = raw
        .replace(/<br>.*$/s, '') // an earlier verse repeated at the close of a book
        .replace(/<[^>]+>/g, '')
        .replace('[,band Ahaz]', ', and Ahaz')
        .replace('[to another[.', '[to another].')
        .replace(/^\[(?=And out of the tribe of Reuben)|(?<=four cities\.)\]$/g, '')
        .replace('‘aMicaiah', '‘Micaiah')
        .replace(/ (?=, well;)|; :$/g, (m) => m.trim().slice(0, 1))
        .replace('was ba pim', 'was a pim')
        .replace('was a—years', 'was — years')
        .replace(/\ba(?=‘)/g, '')
        .replace(/s’(?=[a-z])/g, 's’ ')
        .replace(/([a-z])’(?=[A-Z])/g, '$1’ ')
        .replace(/\bthe(?=LORD)/gi, '$& ')
        // Footnote letters run into the word they mark: "agotten".
        .replace(/\b[a-z][a-z]+\b/g, (w) => (!known.has(w) && known.has(w.slice(1)) ? w.slice(1) : w));
      if (book === 'Psalms' && i === 118) t = t.replace(new RegExp(`^(${HEBREW_LETTERS})\\.\\s*|\\s*(${HEBREW_LETTERS})\\.?\\s*$`, 'g'), '');
      return tidy(t).replace(/(^|[\s—(‘])'/g, '$1‘').replaceAll("'", '’');
    });
    // Four of the Ten Commandments share a verse in Hebrew.
    return verses.flatMap((t) => (t.startsWith('Thou shalt not murder. ') ? t.split(/ (?=(?:Thou|Neither) shalt)/) : t));
  });
}

/** Cuts a text in two at the sentence or clause where the halves best match two others. */
function cut(text, a, b) {
  const ends = [...text.matchAll(/[.;:,!?][’”)]*\s+/g)].map((m) => m.index + m[0].length);
  const best = ends.map((e) => [alike(text.slice(0, e), a) + alike(text.slice(e), b), e]).sort((p, q) => q[0] - p[0])[0];
  if (!best) throw new Error(`Cannot divide: ${text}`);
  return [text.slice(0, best[1]).trim(), text.slice(best[1]).trim()];
}

/** Re-divides the Hebrew chapters and verses to match the English ones, so that a reference means the same text in every translation. */
function renumber(book, hebrew, model) {
  const H = hebrew.flatMap((c, i) => c.map((t, j) => ({ t, c: i, at: `${i + 1}:${j + 1}` })));
  const E = model.chapters.flatMap((c, i) => c.map((t, j) => ({ t: t.replace(/[[\]]/g, ''), c: i, v: j })));
  const W = E.length + 1;
  const cost = new Float64Array((H.length + 1) * W).fill(Infinity);
  const step = new Uint8Array((H.length + 1) * W);
  cost[0] = 0;
  const relax = (h, e, c, s) => {
    if (c < cost[h * W + e]) {
      cost[h * W + e] = c;
      step[h * W + e] = s;
    }
  };
  const BAND = 130; // Hebrew counts psalm titles as verses, so it runs ahead
  for (let h = 0; h <= H.length; h++)
    for (let e = Math.max(0, h - BAND); e <= Math.min(E.length, h + 8); e++) {
      const c = cost[h * W + e];
      if (c === Infinity) continue;
      const [x, y] = [H[h], H[h + 1]];
      const [p, q] = [E[e], E[e + 1]];
      if (book === 'Psalms' && x && p && x.c !== p.c) continue; // the psalms themselves are the same
      if (x && p) relax(h + 1, e + 1, c + 1 - alike(x.t, p.t), 1);
      if (y && p) relax(h + 2, e + 1, c + 1.5 - alike(`${x.t} ${y.t}`, p.t), 2); // two Hebrew verses in one English
      if (x && q) relax(h + 1, e + 2, c + 1.5 - alike(x.t, `${p.t} ${q.t}`), 3); // one in two
      if (x && p?.v === 0 && model.titles[p.c + 1]) relax(h + 1, e, c + 0.5 - alike(x.t, model.titles[p.c + 1]) / 2, 4); // a psalm's title
    }
  const chapters = model.chapters.map(() => []);
  const titles = {};
  const notes = [];
  for (let h = H.length, e = E.length; h || e; ) {
    const s = step[h * W + e];
    if (!s) throw new Error(`${book}: no alignment at ${h}, ${e}`);
    if (s === 1) {
      const p = E[--e];
      const x = H[--h];
      chapters[p.c][p.v] = x.t;
      if (alike(x.t, p.t) < 0.3) notes.push(`${book} ${p.c + 1}:${p.v + 1} <- ${x.at} unlike (${alike(x.t, p.t).toFixed(2)})`);
    } else if (s === 2) {
      const p = E[--e];
      h -= 2;
      chapters[p.c][p.v] = `${H[h].t} ${H[h + 1].t}`;
      notes.push(`${book} ${p.c + 1}:${p.v + 1} <- ${H[h].at} + ${H[h + 1].at}`);
    } else if (s === 3) {
      e -= 2;
      const x = H[--h];
      const [p, q] = [E[e], E[e + 1]];
      [chapters[p.c][p.v], chapters[q.c][q.v]] = cut(x.t, p.t, q.t);
      notes.push(`${book} ${p.c + 1}:${p.v + 1}, ${q.c + 1}:${q.v + 1} <- ${x.at}: ${chapters[p.c][p.v].slice(-40)} | ${chapters[q.c][q.v].slice(0, 40)}`);
    } else {
      const x = H[--h];
      const n = E[e].c + 1;
      titles[n] = titles[n] ? `${x.t} ${titles[n]}` : x.t;
    }
  }
  // Short psalm titles share the first verse in Hebrew too.
  for (const [n, title] of Object.entries(model.titles)) {
    if (titles[n]) continue;
    [titles[n], chapters[n - 1][0]] = cut(chapters[n - 1][0], title, model.chapters[n - 1][0]);
  }
  notes.reverse().forEach((n) => console.log('  ', n));
  return { chapters, titles };
}

// ------------------------------------------------------------------ BSB
/** Paragraphs and poetry from USFX; section headings, cross-references and footnotes are left out. */
function bsb(code, xml) {
  const from = xml.indexOf(`<book id="${code}"`);
  const src = xml
    .slice(from, xml.indexOf('</book>', from))
    .replace(/<f [^>]*>.*?<\/f>/gs, '')
    .replace(/<s( [^>]*)?>.*?<\/s>/gs, '')
    .replace(/<p sfm="(r|mt|ms|mr|qa)"[^>]*>.*?<\/p>/gs, '')
    .replace(/<(h|id|toc)( [^>]*)?>.*?<\/\1>/gs, '')
    .replace(/<\/?(w|ve|it)\b[^>]*>/g, '')
    .replace(/\s+(?=[,.;:?!])/g, '');
  const chapters = [];
  let para = null;
  for (const [token, name, attrs] of src.matchAll(/<\/?([a-z]+)([^>]*)>|[^<]+/g)) {
    if (!name) {
      const t = token.replace(/\s+/g, ' ');
      if (!t.trim()) continue;
      if (!para) throw new Error(`Text outside a paragraph: ${t}`);
      para.items.push({ t });
    } else if (token.startsWith('</')) {
      if (name === 'p' || name === 'q' || name === 'd') para = null;
    } else if (name === 'c') chapters.push([]);
    else if (name === 'd') chapters.at(-1).push((para = { kind: 'title', items: [] }));
    else if (name === 'v' && para.kind === 'title') Object.assign(para, { kind: 'prose' }).items.push({ v: Number(/id="(\d+)"/.exec(attrs)[1]) });
    else if (name === 'p' || name === 'q') {
      if (name === 'q') para = { kind: 'poetry', level: Number(/level="(\d)"/.exec(attrs)?.[1] ?? 1) - 1, items: [] };
      else if (attrs.includes('sfm="qr"')) para = { kind: 'poetry', level: 2, items: [] };
      else para = { kind: 'prose', items: [] };
      chapters.at(-1)?.push(para);
    } else if (name === 'v') para.items.push({ v: Number(/id="(\d+)"/.exec(attrs)[1]) });
  }
  // Verses the translators left out still have their numbers in the source.
  const all = chapters.map((c) => c.flatMap((p) => p.items));
  chapters.forEach((c, i) => {
    const gone = new Set(all[i].filter((it, j) => 'v' in it && !('t' in (all[i][j + 1] ?? {}))));
    for (const p of c) p.items = p.items.filter((it) => !gone.has(it));
  });
  return chapters.map((c) => c.filter((p) => p.items.length));
}

// ------------------------------------------------------------------
const [verses, KJVT, ASV, JPS, zefania, usfx] = await Promise.all([
  get(KJV).then(Object.entries), get(`${SCROLL}KJV.json`), get(`${SCROLL}ASV.json`), get(`${SCROLL}JPS.json`), get(`${OPEN}eng-asv.zefania.xml`, 'text'), get(`${OPEN}eng-bsb.usfx.xml`, 'text'),
]);
for (const v of ['kjv', 'asv', 'bsb', 'jps']) {
  await rm(new URL(`${v}/`, OUT), { recursive: true, force: true });
  await mkdir(new URL(`${v}/`, OUT), { recursive: true });
}
const save = (version, book, { chapters, titles = {} }) =>
  writeFile(
    new URL(`${version.toLowerCase()}/${book.toLowerCase().replaceAll(' ', '-')}.json`, OUT),
    JSON.stringify({ book, translation: version, chapters, ...(Object.keys(titles).length && { titles }) }),
  );
for (const [book, code] of BOOKS) {
  const model = kjv(book, verses, KJVT);
  await save('KJV', book, model);
  await save('ASV', book, asv(book, ASV, zefania));
  await save('BSB', book, { chapters: bsb(code, usfx) });
  if (TANAKH.includes(book)) await save('JPS', book, renumber(book, await jpsHebrew(book, JPS), model));
}
console.log('done');
