// Writes readings into public/content/schedule.json, one every so many days. Readings before the start
// date are kept, so a new year can be added while the last one is still being read.
//   node scripts/make-schedule.mjs Genesis 2027-01-01 7     a chapter at a time
//   node scripts/make-schedule.mjs plan.txt 2028-01-07 7    a list with one reading on each line:
//     The Light of the World | Isaiah 9:2-7; John 1:1-5, 14
//     Psalm 23
import { readFile, writeFile } from 'node:fs/promises';

const [what, start, days = '7'] = process.argv.slice(2);
if (!what || !/^\d{4}-\d{2}-\d{2}$/.test(start ?? '') || !(Number(days) >= 1)) {
  console.error('usage: node scripts/make-schedule.mjs <Book or list.txt> <YYYY-MM-DD> [days for each reading]');
  process.exit(1);
}
const content = new URL('../public/content/', import.meta.url);
let list;
if (what.endsWith('.txt')) {
  list = (await readFile(what, 'utf8')).split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const [passage, ...title] = l.split('|').map((s) => s.trim()).reverse();
    return title.length ? { passage, title: title.reverse().join(' | ') } : { passage };
  });
} else {
  const book = JSON.parse(await readFile(new URL(`kjv/${what.toLowerCase().replaceAll(' ', '-')}.json`, content), 'utf8'));
  list = book.chapters.map((_, i) => ({ passage: `${what === 'Psalms' ? 'Psalm' : what} ${i + 1}` }));
}
const OUT = new URL('schedule.json', content);
const old = await readFile(OUT, 'utf8').then(JSON.parse, () => ({ readings: [] }));
const kept = old.readings.filter((r) => r.date < start);
const added = list.map((r, i) => {
  const d = new Date(`${start}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + i * Number(days));
  return { date: d.toISOString().slice(0, 10), ...r };
});
const line = (r) => `    { ${Object.entries(r).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(', ')} }`;
const title = kept.length || what.endsWith('.txt') ? (old.title ?? '') : what;
await writeFile(OUT, `{\n  "title": ${JSON.stringify(title)},\n  "podcast": ${JSON.stringify(old.podcast ?? '')},\n  "readings": [\n${[...kept, ...added].map(line).join(',\n')}\n  ]\n}\n`);
console.log(`${added.length} readings added, ${kept.length} earlier ones kept, ${old.readings.length - kept.length} replaced`);
console.log('Now run: npx vitest run tests/schedule.test.ts');
