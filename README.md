# Daily Bible Reading

An open Bible on a stone desk, lit by a candle and turned to the current reading. Lean in (scroll, pinch or click) to read; turn pages by dragging, clicking or with the arrow keys. On a phone, swipe or tap and the next page appears in place. It runs at [kwdbr.netlify.app](https://kwdbr.netlify.app) and as a Mac and Windows app built with Tauri.

## The reading schedule

`public/content/schedule.json` drives everything:

```json
{
  "title": "Genesis",
  "podcast": "https://www.youtube.com/playlist?list=YOUR_PLAYLIST",
  "readings": [
    { "date": "2027-01-03", "passage": "Genesis 1-11" },
    { "date": "2027-01-10", "passage": "Genesis 1" }
  ]
}
```

Each reading stays open from its date until the next one begins, so weekly, daily and irregular plans all work. The desktop app fetches this file from the live site, so a new schedule needs a site deploy but not a new app.

A reading can be anything in the Bible, and several passages at once:

| Passage | |
| --- | --- |
| `Genesis 1`, `Genesis 1-2`, `Jude` | Chapters |
| `Genesis 1:1-2:3` | Verses |
| `Isaiah 9:2-7; Psalm 23; John 1:1-5, 14` | Passages from different places, each under its own heading |

After a semicolon the book may be left out if it is the same; after a comma, the chapter too. A reading can have a name, shown in place of a long list: `{ "date": "2028-01-07", "title": "The Light of the World", "passage": "Isaiah 9:2-7; John 1:1-5, 14" }`.

`podcast` is the YouTube playlist behind the "Podcast" link; while it is empty the link is hidden. To send one week straight to its episode, give that reading its own link: `{ "date": "2027-01-01", "passage": "Genesis 1", "podcast": "https://youtu.be/..." }`.

`scripts/make-schedule.mjs` works out the dates:

```bash
node scripts/make-schedule.mjs Genesis 2027-01-01 7    # a chapter every 7 days
node scripts/make-schedule.mjs plan.txt 2028-01-07 7   # a list of your own
npx vitest run tests/schedule.test.ts                  # check every passage exists
```

The list has one reading on each line, with an optional name before a bar:

```
The Light of the World | Isaiah 9:2-7; John 1:1-5, 14
Psalm 23
```

Readings before the start date are kept, so a new year can be added at any time and anyone behind keeps their place; pages won't turn into it before its day. The check also runs on every deploy: a mistyped passage stops the deploy, and the site stays as it was.

## On a phone's Home Screen

"Add to phone" at the top of the desk shows how to add it, or on Android asks for it directly. Once added it opens full screen and offline, except for the ESV. `public/manifest.webmanifest` names it, and the icons in `public/icons` are drawn from `art/icon.svg`.

`src/sw.js` keeps the app, the schedule and the books in the plan on the device, for visitors in a browser too. A running app looks for a new version when it is opened, every ten minutes, and when its tab is returned to. Once the new one has downloaded, "New version: refresh" appears at the top of the desk; otherwise it is there at the next opening. The desktop app looks once an hour for a newer GitHub release and offers "New version: download". Nothing reloads by itself. Schedule and podcast changes come through without either.

## The Bible text

The whole Bible is included in the KJV, ASV and BSB, and the Old Testament in the Tanakh (JPS 1917), all in the public domain. The Tanakh is only offered for readings wholly from the Old Testament. The ASV and BSB leave out 16 New Testament verses found in the KJV, such as Acts 8:37.

[docs/bible-text.md](docs/bible-text.md) says where each text comes from, how it was checked and what was corrected. `node scripts/import-bible.mjs` rebuilds all of it from the sources.

## Places and previews

The app remembers each reader's place, on their own device. Turning past the last page goes on to the next reading in order, as far as the current one; only the reading plan can go beyond it. Someone who has fallen behind stays where they were and catches up from there. A new reader starts at the current reading.

To preview another day: add `?date=2027-03-05` to the address. The window follows the reader's own clock; `?time=17:30` previews another hour. Previews neither use nor change the saved place.

## ESV setup

The ESV is copyrighted, so its text is not in this repository. A Netlify function (`netlify/functions/esv.mts`) fetches it from Crossway.

1. Create an API application at [api.esv.org](https://api.esv.org/) (free for non-commercial use; read their terms).
2. In Netlify, add the key as the environment variable `ESV_API_KEY`, marked secret.
3. Redeploy.

Until then, choosing ESV shows a notice and the KJV.

## Desktop downloads

`.github/workflows/desktop.yml` builds both installers on every push. On `main` it also publishes them as a GitHub release, which `/download/mac` and `/download/windows` on the site point to. The repository must stay public for those links to work.

The builds are not signed with paid certificates, so macOS and Windows ask for confirmation the first time.

## Development

```bash
npm install
npm run dev        # web
npm test
npm run tauri dev  # desktop; needs Rust
```

## The scene

`art/scene.py` models the desk in Blender and bakes its lighting, with the flame in two positions so the shadows can sway. `art/pack.py` denoises the result into `public/scene`. The app draws the live pages, the flame and the page turns over that. To rebuild (Python 3.13):

```bash
pip install bpy pyoidn pillow numpy
python art/scene.py export build && python art/scene.py bake build
python art/pack.py build public/scene src/scene/bake.json
```

The page curve and cockling in `art/scene.py` and `src/scene/pageCurve.ts` must stay the same.
