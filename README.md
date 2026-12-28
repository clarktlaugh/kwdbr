# Daily Bible Reading

An open Bible on a stone desk, lit by a candle and turned to the current reading. Lean in (scroll, pinch or click) to read; turn pages by dragging, clicking or with the arrow keys. On a phone, swipe or tap and the next page appears in place. It runs at [kwdbr.netlify.app](https://kwdbr.netlify.app) and as a Mac and Windows app built with Tauri.

## The reading schedule

`public/content/schedule.json` drives everything:

```json
{
  "title": "Genesis",
  "podcast": "https://www.youtube.com/playlist?list=YOUR_PLAYLIST",
  "readings": [
    { "date": "2027-01-01", "passage": "Genesis 1" },
    { "date": "2027-01-08", "passage": "Genesis 2" }
  ]
}
```

Each reading stays open from its date until the next one begins, so weekly, daily and irregular plans all work. Passages can be a chapter (`Genesis 1`), a range (`Genesis 1-2`) or verses (`Genesis 1:1-2:3`). The desktop app fetches this file from the live site, so a new schedule needs a site deploy but not a new app.

`podcast` is the YouTube playlist behind the "Watch the podcast" button; while it is empty the button is hidden. To send one week straight to its episode, give that reading its own link: `{ "date": "2027-01-01", "passage": "Genesis 1", "podcast": "https://youtu.be/..." }`.

To generate one chapter every N days: `node scripts/make-schedule.mjs Genesis 2027-01-01 7`

To add another book: `node scripts/import-kjv.mjs Exodus` for the KJV, and `node scripts/import-translations.mjs Exodus` for the ASV, BSB and Tanakh.

The Tanakh follows Hebrew verse numbering, so a few chapters break one verse earlier or later than in the others (Genesis 31:55 is 32:1).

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
