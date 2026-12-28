// Import the public-domain KJV (1769), ASV, BSB and JPS 1917 (Tanakh) into public/content/<version>/<book>.json
//   node scripts/import-bible.mjs [cache folder]
// Behind a proxy, run with NODE_USE_ENV_PROXY=1. With a cache folder, downloads are kept and reused. Needs `unzip`.
// Words the translators supplied are kept in [brackets]; the app sets them in italics. Printed brackets are kept as ⟦ ⟧.
// docs/bible-text.md says where the texts come from, how they were checked and why each correction below was made.
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';

const KJV = 'https://raw.githubusercontent.com/farskipper/kjv/master/json/verses-1769.json';
const KJV_EBIBLE = 'https://ebible.org/Scriptures/eng-kjv2006_usfm.zip'; // psalm titles
const ASV = 'https://ebible.org/Scriptures/eng-asv_usfm.zip';
const BSB = 'https://github.com/BSB-publishing/bsb2usfm/releases/download/v5.24/BSB_usfm.zip';
const BSB_MASTER = 'https://bereanbible.com/bsb.txt'; // the publisher's plain text, to check against
const SEFARIA = 'https://storage.googleapis.com/sefaria-export/json/Tanakh/';
const JPS_SECOND = 'https://raw.githubusercontent.com/scrollmapper/bible_databases/master/formats/json/JPS.json';
const OUT = new URL('../public/content/', import.meta.url);

// Name and USFM code, in English order; the first 39 are the Old Testament.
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

// Where the KJV copy stands alone against both the eBible.org and the CrossWire editions, theirs is used.
const KJV_FIXES = {
  'Genesis 31:47': ['Jegarsahadutha', 'Jegar-sahadutha'], 'Joshua 17:11': ['En-dor', 'Endor'], 'Joshua 19:19': ['Haphraim', 'Hapharaim'],
  'Judges 6:11': ['Abiezrite', 'Abi-ezrite'], 'Judges 6:24': ['Abiezrites', 'Abi-ezrites'], 'Judges 6:34': ['Abiezer', 'Abi-ezer'], 'Judges 8:2': ['Abiezer', 'Abi-ezer'], 'Judges 8:32': ['Abiezrites', 'Abi-ezrites'],
  '1 Samuel 6:9': ['smote us: it', 'smote us; it'], '1 Samuel 23:28': ['Selahammahlekoth', 'Sela-hammahlekoth'], '1 Samuel 30:30': ['Chorashan', 'Chor-ashan'], '1 Kings 19:16': ['Abelmeholah', 'Abel-meholah'],
  ...Object.fromEntries(['18:17', '18:19', '18:26', '18:27', '18:28', '18:37', '19:4', '19:8'].map((v) => [`2 Kings ${v}`, ['Rabshakeh', 'Rab-shakeh']])),
  '1 Chronicles 2:47': ['Gesham', 'Geshan'], '1 Chronicles 2:49': ['Achsa.', 'Achsah.', 'Achsa]', 'Achsah]'], '1 Chronicles 7:19': ['Shemidah', 'Shemida'], '1 Chronicles 11:28': ['Abiezer', 'Abi-ezer'],
  '2 Chronicles 2:16': ['flotes', 'floats'], '2 Chronicles 17:7': ['Benhail', 'Ben-hail'], '2 Chronicles 17:8': ['Tobadonijah', 'Tob-adonijah'], '2 Chronicles 26:7': ['Gurbaal', 'Gur-baal'],
  'Jeremiah 2:22': ['sope', 'soap'], 'Ezekiel 47:3': ['ancles', 'ankles'], 'Hosea 2:1': ['Ruhamah', 'Ru-hamah'], 'Malachi 3:2': ['sope', 'soap'], 'Acts 3:7': ['ancle', 'ankle'], 'Romans 4:18': ['many nations,', 'many nations;'],
  'Exodus 38:28': ['seventy and five shekels', 'seventy and five [shekels]'],
};

// Slips in the digital copies of the 1917 Tanakh (English numbering).
const JPS_FIXES = {
  'Genesis 36:9': ['of a the', 'of the'], 'Genesis 49:6': ['not be not', 'not be'], 'Genesis 49:29': ['And be charged', 'And he charged'],
  'Exodus 4:18': ['and unto my', 'and return unto my'], 'Exodus 6:3': ['‘the LORD’', 'יהוה'], 'Exodus 38:19': ['sockets four of', 'sockets four, of'],
  'Leviticus 4:9': ['by kidneys', 'by the kidneys'], 'Leviticus 11:24': ['until even', 'until the even'], 'Leviticus 11:26': ['that to toucheth', 'that toucheth'],
  'Deuteronomy 4:35': ['mightiest', 'mightest'], 'Deuteronomy 6:11': ['thou the didst', 'thou didst'], 'Deuteronomy 13:16': ['shall burn', 'shalt burn'], 'Deuteronomy 16:11': ['they gates', 'thy gates'],
  'Judges 1:8': ['fought Jerusalem', 'fought against Jerusalem'], 'Judges 1:30': ['nor the:', 'nor the'], 'Judges 3:24': ['they, said', 'they said'], 'Judges 16:11': ['no work, hath', 'no work hath'], 'Judges 20:6': ['in Israel', 'in Israel.'],
  '2 Samuel 15:14': ['or else', 'for else'], '1 Kings 18:18': ['And be answered', 'And he answered'], '1 Kings 20:36': ['heartened', 'hearkened'], '2 Kings 23:17': ['I see’', 'I see?’'],
  '1 Chronicles 6:10': ['—:', '—'], '2 Chronicles 1:7': ['God, appear', 'God appear'],
  '1 Chronicles 19:2': ['‘l will', '‘I will'], 'Ecclesiastes 1:1': ['WORDs', 'WORDS'],
  'Job 32:22': ['me away', 'me away.'], 'Job 41:33': ['like who', 'like, who'],
  'Psalms 77:1': ['an cry', 'and cry'], 'Psalms 89:10': ['didst scattered', 'didst scatter'],
  'Isaiah 10:14': ['opened mouth', 'opened the mouth'], 'Isaiah 14:30': ['be slain', 'be slain.'], 'Isaiah 27:1': ['with is sore', 'with His sore'], 'Isaiah 45:10': ['father. ‘Wherefore', 'father: ‘Wherefore'], 'Isaiah 50:6': ['checks', 'cheeks'], 'Isaiah 55:7': ['abundantly pardon', 'abundantly pardon.'], 'Isaiah 66:12': ['river. And', 'river, And', 'river. and', 'river, and'],
  'Jeremiah 23:6': ['called, the LORD', 'called, The LORD'], 'Jeremiah 23:31': ['use there', 'use their'], 'Jeremiah 23:40': ['be forgotten', 'be forgotten.'], 'Jeremiah 30:24': ['His heart In', 'His heart; In', 'His heart in', 'His heart; in'],
  'Lamentations 3:30': ['smiteth him Let', 'smiteth him, Let', 'smiteth him let', 'smiteth him, let'], 'Ezekiel 24:11': ['be consumed', 'be consumed.'], 'Ezekiel 37:19': ['say into', 'say unto'], 'Daniel 2:23': ['who hath given', 'who hast given'],
  'Zephaniah 1:18': ['make and end', 'make an end'], 'Zephaniah 3:2': ['not the voice', 'not to the voice'], 'Zechariah 7:6': ['when ye did drink', 'when ye drink'], 'Zechariah 8:14': ['LORD of host:', 'LORD of hosts:'], 'Zechariah 14:4': ['shall cleft', 'shall be cleft'],
};

/** Applies the corrections, each of which must fit exactly one place. */
function correct(book, chapters, fixes) {
  for (const [ref, pairs] of Object.entries(fixes)) {
    const [, name, c, v] = /^(.+) (\d+):(\d+)$/.exec(ref);
    if (name !== book) continue;
    const text = chapters[c - 1][v - 1];
    const at = pairs.findIndex((from, i) => i % 2 === 0 && text.split(from).length === 2);
    if (at < 0) throw new Error(`Correction does not fit ${ref}: ${text}`);
    chapters[c - 1][v - 1] = text.replace(pairs[at], () => pairs[at + 1]);
  }
  return chapters;
}

const cache = process.argv[2] ?? (await mkdtemp(`${tmpdir()}/bible-`));
await mkdir(cache, { recursive: true });
async function download(url) {
  const file = `${cache}/${url.replace(/[^\w.]+/g, '_').slice(-150)}`;
  if (!(await readFile(file).catch(() => null))) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    await writeFile(file, Buffer.from(await res.arrayBuffer()));
  }
  return file;
}
const get = async (url) => JSON.parse(await readFile(await download(url), 'utf8'));

/** The USFM books in a zip file, by code. */
async function books(url) {
  const all = execFileSync('unzip', ['-p', await download(url), '*.usfm'], { maxBuffer: 2 ** 28, encoding: 'utf8' });
  return new Map(all.split(/(?=\\id \w{3}\b)/).map((t) => [/\\id (\w+)/.exec(t)?.[1], t]));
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

/** USFM without notes, word tags and other marks inside the text; supplied words in [brackets]. */
const plainUsfm = (text) =>
  text
    .replace(/\\(f|x|fe) .*?\\\1\*/gs, '')
    .replace(/\\(\+?w) ([^|\\]*)(?:\|[^\\]*)?\\\1\*/g, '$2')
    .replace(/\\ref ([^|\\]*)(?:\|[^\\]*)?\\ref\*/g, '$1');

/** Chapters of plain verses, and psalm titles, from USFM. */
function verses(usfm) {
  const chapters = [];
  const titles = {};
  let title = false;
  let v = 0;
  const src = plainUsfm(usfm).replace(/\\\+?add\*/g, ']').replace(/\\\+?add /g, '[').replace(/\\qs \[?(.*?)\]?\\qs\*/g, '$1').replace(/\\\+?(nd|wj|sc|it|bd|tl)\b[ *]?/g, '');
  // Each piece is a marker and the text after it.
  for (const [, tag, body] of src.matchAll(/\\([a-z]+\d?)\s*([^\\]*)/g)) {
    if (tag === 'c') chapters.push([]) && (v = 0);
    else if (tag === 'v') {
      const [, n, text] = /^(\d+)\s*(.*)$/s.exec(body);
      title = false;
      chapters.at(-1)[(v = Number(n)) - 1] = text;
    } else if (tag === 'd') {
      title = true;
      if (v === 0) titles[chapters.length] = tidy(body);
    } else if (/^(p|m|q\d?|qc|nb|pi\d?|b)$/.test(tag)) {
      if (v && !title && body.trim()) chapters.at(-1)[v - 1] += ` ${body}`;
    } else if (chapters.length && !/^(ms|s|is|qa)\d?$/.test(tag)) throw new Error(`Unknown marker \\${tag}`);
  }
  return { chapters: chapters.map((c) => Array.from(c, (t) => tidy(t ?? ''))), titles };
}

// ------------------------------------------------------------------ KJV
function kjv(book, entries, ebible) {
  const name = book === 'Song of Solomon' ? "Solomon's Song" : book;
  const chapters = [];
  for (const [ref, raw] of entries) {
    const m = /^(.+) (\d+):(\d+)$/.exec(ref);
    if (m?.[1] === name) (chapters[m[2] - 1] ??= [])[m[3] - 1] = tidy(raw.replace(/^#\s*/, '')).replace(/\b(our|your|their)'s\b/gi, '$1s');
  }
  return { chapters: correct(book, chapters, KJV_FIXES), titles: book === 'Psalms' ? verses(ebible).titles : {} };
}

// ------------------------------------------------------------------ ASV
function asv(usfm) {
  // John 7:53-8:11 stands in brackets of its own.
  const { chapters, titles } = verses(usfm.replace('\\v 53 [', '\\v 53 ⟦').replace(/(sin.*?no.*?more.*?\.)\]/, '$1⟧'));
  // The letters that head the parts of Psalm 119, which stand at the end of the verse before.
  return { chapters: chapters.map((c) => c.map((v) => tidy(v.replace(/\s*[א-ת]\s*[A-Z]+\.?\s*$/, '')))), titles };
}

// ------------------------------------------------------------------ JPS
const HEBREW_LETTERS = 'ALEPH|BETH|GIMEL|DALETH|HE|VAV|ZAIN|HETH|TETH|IOD|JOD|YOD|CAPH|KAPH|LAMED|MEM|NUN|SAMECH|AIN|AYIN|PE|TZADE|TSADE|ZADE|KOPH|RESH|SHIN|SCHIN|SIN|TAU|TAV';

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
        .replace(/\b[a-z][a-z]+\b/g, (w) => (w !== 'the' && !known.has(w) && known.has(w.slice(1)) ? w.slice(1) : w))
        .replace(/([.,;:!?—][’”']?)\s*\.\s*$/, '$1'); // a second full stop
      if (book === 'Psalms' && i === 118) t = t.replace(new RegExp(`^(${HEBREW_LETTERS})\\.\\s*|\\s*(${HEBREW_LETTERS})\\.?\\s*$`, 'g'), '');
      return tidy(t).replace(/(^|[\s—(‘])'/g, '$1‘').replaceAll("'", '’')
        .replace(/([.,;!?]) (?=[’”])/g, '$1').replace(/Selah ?\.$/, 'Selah').replace(', .', ',').replace('me,and', 'me, and').replace('ass’ s ', 'ass’s ').replace(/(?<=Beer|\bto)- (?=sheba|morrow)/, '-').replace(/(?<=\w)(\[?)‘(?=s\b)/, '$1’');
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
  correct(book, chapters, JPS_FIXES);
  // Short psalm titles share the first verse in Hebrew too.
  for (const [n, title] of Object.entries(model.titles)) {
    if (titles[n]) continue;
    [titles[n], chapters[n - 1][0]] = cut(chapters[n - 1][0], title, model.chapters[n - 1][0]);
  }
  notes.reverse().forEach((n) => console.log('  ', n));
  return { chapters, titles };
}

// ------------------------------------------------------------------ BSB
/** Paragraphs and poetry from USFM; section headings, cross-references and footnotes are left out. */
function bsb(usfm) {
  const src = plainUsfm(usfm)
    .replace(/ \. \. \./g, '')
    .replace(/[[\]]/g, '')
    .replace(/\s*—\s*/g, '—')
    .replace(/\\\+?(add|wj|fv|it|nd)[ *]/g, '')
    .replace(/’’(?=\s*\\c )/g, '') // closes a speech that goes on in the next chapter
    .replace(/([a-zD][,.:])(?=[A-Za-z“‘])/g, '$1 ')
    .replace('evenif', 'even if')
    .replace(/([\w,?’]) ”/g, '$1”')
    .replace(/([“‘]) (?=[A-Z])/g, '$1')
    .replace(/\s+(?=[,.;:?!])/g, '');
  const psalms = usfm.startsWith('\\id PSA');
  const chapters = [];
  let para = null;
  for (const [, tag, body] of src.matchAll(/\\([a-z]+\d?)[ \n]?([^\\]*)/g)) {
    const add = (t) => t.trim() && para.items.push({ t: t.replace(/\s+/g, ' ') });
    const start = (p) => chapters.at(-1).push((para = { ...p, items: [] }));
    if (tag === 'c') chapters.push([]), (para = null);
    else if (tag === 'd') {
      if (/^Psalms \d+–\d+/.test(body)) continue; // heads a division of the Psalter
      start({ kind: psalms ? 'title' : 'prose' }); // elsewhere it is part of a verse: Habakkuk 3:19, Zechariah 12:1
      add(body);
    } else if (tag === 'v') {
      const [, n, text] = /^(\d+)\s*(.*)$/s.exec(body);
      if (para.kind !== 'title') para.items.push({ v: Number(n) });
      else para.verse = true;
      add(text);
    } else if (/^(p|m|pc|lf|li\d|q\d|qr)$/.test(tag)) {
      const after = para?.verse;
      start(tag === 'qr' ? { kind: 'poetry', level: 2 } : tag[0] === 'q' ? { kind: 'poetry', level: Number(tag[1]) - 1 } : { kind: 'prose' });
      if (after) para.items.push({ v: 1 }); // a psalm's title carries the number of its first verse
      add(body);
    } else if (!/^(id|h|toc\d|mt\d|ms|s\d|r|b|qa)$/.test(tag)) throw new Error(`Unknown marker \\${tag}`);
  }
  // Verses the translators left out still have their numbers in the source.
  const all = chapters.map((c) => c.flatMap((p) => p.items));
  chapters.forEach((c, i) => {
    const gone = new Set(all[i].filter((it, j) => 'v' in it && !('t' in (all[i][j + 1] ?? {}))));
    for (const p of c) {
      p.items = p.items.filter((it) => !gone.has(it));
      delete p.verse;
    }
  });
  return chapters.map((c) => c.filter((p) => p.items.length));
}

/** Every verse must read exactly as in the publisher's own plain text. */
function checkBsb(book, chapters, master) {
  const squeeze = (t) => t.replace(/\s+/g, ' ').replace(/— (?=\S)/g, '—').trim(); // a dash may end a line
  chapters.forEach((c, i) => {
    const found = new Map();
    let v = 1;
    for (const p of c) {
      for (const it of p.items) 'v' in it ? (v = it.v) : found.set(v, `${found.get(v) ?? ''}${it.t}`);
      found.set(v, `${found.get(v) ?? ''} `);
    }
    const name = book === 'Psalms' ? 'Psalm' : book;
    for (const [n, text] of found) if (squeeze(text) !== squeeze(master.get(`${name} ${i + 1}:${n}`) ?? '')) console.log(`BSB ${book} ${i + 1}:${n}\n  ${squeeze(text)}\n  ${master.get(`${name} ${i + 1}:${n}`)}`);
  });
}

// ------------------------------------------------------------------
const [entries, KJVT, ASVB, BSBB, master, JPS] = await Promise.all([
  get(KJV).then(Object.entries), books(KJV_EBIBLE), books(ASV), books(BSB), download(BSB_MASTER).then((f) => readFile(f, 'utf8')), get(JPS_SECOND),
]);
const bsbVerses = new Map(master.split(/\r?\n/).map((l) => l.split('\t')));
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
  const model = kjv(book, entries, KJVT.get(code));
  await save('KJV', book, model);
  await save('ASV', book, asv(ASVB.get(code)));
  const chapters = bsb(BSBB.get(code));
  checkBsb(book, chapters, bsbVerses);
  await save('BSB', book, { chapters });
  if (TANAKH.includes(book)) await save('JPS', book, renumber(book, await jpsHebrew(book, JPS), model));
}
console.log('done');
