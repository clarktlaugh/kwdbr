// Write public/content/schedule.json with one chapter per interval.
//   node scripts/make-schedule.mjs Genesis 2027-01-01 7
import { readFile, writeFile } from 'node:fs/promises';

const [book, start, days = '7'] = process.argv.slice(2);
if (!book || !/^\d{4}-\d{2}-\d{2}$/.test(start ?? '')) {
  console.error('usage: node scripts/make-schedule.mjs <Book> <YYYY-MM-DD> [days per chapter]');
  process.exit(1);
}
const slug = book.toLowerCase().replaceAll(' ', '-');
const { chapters } = JSON.parse(await readFile(new URL(`../public/content/kjv/${slug}.json`, import.meta.url), 'utf8'));
// Keep the podcast playlist when the plan is regenerated.
const OUT = new URL('../public/content/schedule.json', import.meta.url);
const podcast = await readFile(OUT, 'utf8').then((t) => JSON.parse(t).podcast ?? '', () => '');
const readings = chapters.map((_, i) => {
  const d = new Date(`${start}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + i * Number(days));
  return `    { "date": "${d.toISOString().slice(0, 10)}", "passage": "${book} ${i + 1}" }`;
});
await writeFile(OUT, `{\n  "title": "${book}",\n  "podcast": ${JSON.stringify(podcast)},\n  "readings": [\n${readings.join(',\n')}\n  ]\n}\n`);
console.log(`${readings.length} readings`);
