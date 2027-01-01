import '@fontsource/eb-garamond/latin-500.css';
import '@fontsource/eb-garamond/latin-500-italic.css';
import '@fontsource/eb-garamond/latin-600.css';
import '@fontsource/im-fell-english-sc/latin-400.css';
import './style.css';
import { isNative, loadPassage, loadSchedule } from './content/load';
import { hasItems, offered, VERSIONS, type Passage, type Version } from './content/passage';
import { currentIndex, dateLabel, localDate, podcastFor, startsLabel, type Schedule } from './content/schedule';
import { keepApp, keepBooks, offerHomeScreen } from './homescreen';
import { PageTextures } from './pages';
import { Desk } from './scene/desk';
import type { Marker } from './scene/ribbon';
import { loadPlace, locate, mayPass, resume, savePlace, type Place } from './place';
import { FONT, loadSettings, saveSettings, storage } from './settings';
import { BODY, pageOfWord, typeset, type Page } from './typeset';
import { offerRefresh, watchReleases } from './update';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const settings = loadSettings(storage());

let schedule: Schedule;
let today = '';
let reading = 0;
let passage: Passage | null = null;
let pages: Page[] = [];
let page = 0; // in two-page view this is always the left-hand page
let word = 0; // first word in view, so a change of size keeps the reader's place
let done = false; // the end of this reading has been open in front of the reader
let busy = false;
let request = 0;

const canvas = $<HTMLCanvasElement>('scene');
const desk = new Desk(canvas);
if (import.meta.env.DEV) Object.assign(window, { desk, beginTurn: (d: 1 | -1) => beginTurn(d) });

// ------------------------------------------------------------------ typesetting
const ctx = document.createElement('canvas').getContext('2d')!;
const measure = (text: string, font: string) => {
  ctx.font = font;
  return ctx.measureText(text).width;
};

/** A reading, typeset for this window. */
interface Chapter {
  index: number;
  passage: Passage;
  pages: Page[];
  textures: PageTextures;
  /** One page at a time, the text is set to fill the screen; until you lean in, the book lies open at an ordinary spread. */
  spreads: Page[];
  lying: PageTextures;
}

function compose(index: number, text: Passage): Chapter {
  const unit = desk.pxPerUnit;
  const c: Chapter = {
    index,
    passage: text,
    pages: typeset(text, Math.min(110, settings.fontSize / unit), measure, desk.single ? desk.frame : undefined),
    // Those on show or fading out, and those made ready by show().
    textures: new PageTextures(desk.renderer, desk.single ? 5 : 8),
    spreads: desk.single ? typeset(text, 44, measure) : [],
    lying: new PageTextures(desk.renderer, 4),
  };
  c.textures.reset(c.pages, unit);
  c.lying.reset(c.spreads, unit);
  return c;
}

const discard = (c: Chapter) => {
  c.textures.reset([], 1);
  c.lying.reset([], 1);
};

let chapter: Chapter | null = null;
/** The readings before and after, made ready while the reader is at that end of this one. */
let near: { [dir in 1 | -1]?: Chapter } = {};

/** The chapter before this one, whose last page may still be fading out. */
let leaving: Chapter | null = null;

/** Makes a chapter the one being read. */
function adopt(next: Chapter): void {
  for (const c of [leaving, near[1], near[-1]]) if (c && c !== next) discard(c);
  const last = (leaving = chapter);
  setTimeout(() => {
    if (!last || leaving !== last) return;
    discard(last);
    leaving = null;
  }, 2000);
  near = {};
  chapter = next;
  ({ index: reading, passage, pages } = next);
}

function layout(): void {
  if (!passage) return;
  adopt(compose(reading, passage));
  page = pageOfWord(pages, word);
  if (!desk.single) page -= page % 2;
  if (!Number.isFinite(word)) word = pages[page].firstWord;
  show(true);
}

const isReading = () => document.body.classList.contains('reading');
const atEdge = (dir: 1 | -1) => (dir > 0 ? page >= lastStart() : page <= 0);
/** Turning on from here leads into the neighbouring reading. */
const leadsOn = (dir: 1 | -1) => atEdge(dir) && mayPass(schedule, today, reading, dir);

async function prepare(dir: 1 | -1): Promise<void> {
  if (near[dir] || !leadsOn(dir)) return;
  const from = chapter;
  const index = reading + dir;
  // If it cannot be had now, turning the page asks again and says why.
  const text = await loadPassage(settings.version, schedule.readings[index]).catch(() => null);
  if (!text || chapter !== from || near[dir] || !leadsOn(dir)) return;
  const c = (near[dir] = compose(index, text));
  const first = dir > 0 ? 0 : startOfLast(c.pages);
  c.textures.get(first);
  if (!desk.single) c.textures.get(first + 1);
}

function prepareBoth(): void {
  void prepare(1);
  void prepare(-1);
}

/** The ribbon lies on the right-hand side of the spread where the reading ends. */
function marker(of: Page[], right: number): Marker {
  const last = of.length - 1;
  const marked = last - (last % 2) + 1;
  return { open: right === marked, end: of[last].end, under: Math.max(0, (marked - right) / 2) };
}

/** Opens the book at two pages of this reading. */
function open(left: number, right: number, glide = false): void {
  const { textures } = chapter!;
  desk.setPages(textures.get(left), textures.get(right), marker(pages, right), glide);
}

let settling = 0;
function show(glide = false, fade = false): void {
  const { textures, lying, spreads } = chapter!;
  if (desk.single) {
    // The reader's place is on the left-hand page, the one that is leant over.
    const at = pageOfWord(spreads, word);
    desk.setPages(isReading() ? textures.get(page) : lying.get(at), lying.get(at + 1), null, false, fade);
  } else open(page, page + 1, glide);
  controls();
  remember();
  // Once the reader pauses: tapping quickly through the pages only draws those it comes to.
  clearTimeout(settling);
  settling = window.setTimeout(() => {
    if (busy || chapter?.textures !== textures) return;
    textures.prepare(desk.single ? [page + 1, page + 2, page - 1] : [page + 2, page + 3, page - 1, page - 2]);
    prepareBoth();
  }, 60);
}

/** Keeps the reader's place for next time. Looking at another day with ?date= leaves it alone. */
function remember(): void {
  if (isReading()) done = atEdge(1);
  $('open').textContent = word > 0 ? 'Continue the reading' : 'Open the reading';
  if (!pretend) savePlace(storage(), place());
}

function place(): Place {
  const { date, passage: reference } = schedule.readings[reading];
  return { date, passage: reference, word, done, day: today };
}

const startOfLast = (of: Page[]) => (desk.single ? of.length - 1 : of.length - 1 - ((of.length - 1) % 2));
const lastStart = () => startOfLast(pages);

function controls(): void {
  const total = pages.length;
  const both = !desk.single && page + 1 < total;
  $('folio').textContent = total ? `${page + 1}${both ? `–${page + 2}` : ''} of ${total}` : '';
  $<HTMLButtonElement>('prev').disabled = atEdge(-1) && !leadsOn(-1);
  $<HTMLButtonElement>('next').disabled = atEdge(1) && !leadsOn(1);
  $('size').textContent = String(settings.fontSize);
  $<HTMLButtonElement>('smaller').disabled = settings.fontSize <= FONT.min;
  $<HTMLButtonElement>('larger').disabled = settings.fontSize >= FONT.max;
  $<HTMLSelectElement>('version').value = passage?.version ?? settings.version;
}

// ------------------------------------------------------------------ turning
interface Turn { dir: 1 | -1; target: number; t: number; into?: Chapter }
let leaf: Turn | null = null;

/** Picks up a leaf. Returns null when there is nothing that way, or the next reading is not to hand yet. */
function beginTurn(dir: 1 | -1): Turn | null {
  if (busy) return null;
  const into = atEdge(dir) ? near[dir] : undefined;
  if (atEdge(dir) && !into) return null;
  const { textures } = chapter!;
  const there = into ?? chapter!;
  const target = !into ? page + dir * 2 : dir > 0 ? 0 : startOfLast(into.pages);
  busy = true;
  if (dir > 0) {
    desk.lift(textures.get(page + 1), there.textures.get(target), 0);
    desk.setPages(textures.get(page), there.textures.get(target + 1), marker(there.pages, target + 1), false);
  } else {
    desk.lift(there.textures.get(target + 1), textures.get(page), 1);
    // Until the leaf comes down, the ribbon is still under it.
    const m = marker(there.pages, target + 1);
    desk.setPages(there.textures.get(target), textures.get(page + 1), into ? { ...m, open: false, under: 1 } : marker(pages, page + 1), false);
  }
  return { dir, target, t: dir > 0 ? 0 : 1, into };
}

/** Moves the reader to a page, of this reading or the one next to it. */
function goTo(target: number, into?: Chapter): void {
  if (into) {
    adopt(into);
    done = false;
    describe();
    sayVersion(settings.version);
  }
  page = target;
  word = pages[page].firstWord;
}

function finishTurn(turn: Turn, commit: boolean): void {
  const end = commit === turn.dir > 0 ? 1 : 0;
  if (commit) {
    goTo(turn.target, turn.into);
    controls();
    remember();
  }
  desk.releaseSheet(turn.t, end, () => {
    busy = false;
    if (relayout) {
      relayout = false;
      layout();
    } else show(commit && !!turn.into);
  });
}

function turn(dir: 1 | -1): void {
  if (busy) return;
  const into = near[dir];
  if (atEdge(dir) && !into) {
    if (leadsOn(dir)) void openReading(reading + dir, { word: dir > 0 ? 0 : Infinity });
    return;
  }
  if (desk.single) {
    if (atEdge(dir)) goTo(dir > 0 ? 0 : startOfLast(into!.pages), into);
    else goTo(page + dir);
    show(false, true);
    return;
  }
  const go = () => {
    const t = beginTurn(dir);
    if (t) finishTurn(t, true);
  };
  if (dir > 0 && atEdge(1)) {
    // Draw the ribbon back between the leaves before turning on past it.
    busy = true;
    const { textures } = chapter!;
    desk.setPages(textures.get(page), textures.get(page + 1), { ...marker(pages, page + 1), open: false, under: 1 }, true);
    setTimeout(() => {
      busy = false;
      go();
    }, 480);
  } else go();
}

let relayout = false;
function requestLayout(): void {
  if (busy) relayout = true;
  else layout();
}

// ------------------------------------------------------------------ readings
let toastTimer = 0;
function toast(message: string): void {
  $('toast').textContent = message;
  $('toast').classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => $('toast').classList.remove('on'), Math.max(6000, message.length * 100));
}

function mirrorText(p: Passage): void {
  const nodes = p.paras.map((para) => {
    const el = document.createElement(hasItems(para) ? 'p' : 'h2');
    if (para.kind === 'chapter') el.textContent = para.label ?? `Chapter ${para.n}`;
    else if (para.kind === 'heading') el.textContent = para.text;
    else el.textContent = para.items.map((it) => ('v' in it ? `${it.v} ` : it.t)).join('');
    return el;
  });
  if (p.notice) nodes.push(Object.assign(document.createElement('p'), { textContent: p.notice }));
  $('text').replaceChildren(...nodes);
}

/** Puts the name, dates and text of the reading everywhere outside the book itself. */
function describe(): void {
  const { passage: reference, title, date } = schedule.readings[reading];
  mirrorText(passage!);
  const choices = Object.entries(VERSIONS).filter(([id]) => offered(id as Version, reference));
  $('version').replaceChildren(...choices.map(([id, { short, name }]) => Object.assign(new Option(short, id), { title: name })));
  $<HTMLSelectElement>('version').value = passage!.version;
  $('desk-title').textContent = title ?? reference;
  $('desk-title').classList.toggle('long', (title ?? reference).length > 36);
  $('desk-passages').textContent = title ? reference : '';
  $('desk-date').textContent = today < date && reading === 0 ? startsLabel(date) : dateLabel(schedule, reading);
  const podcast = podcastFor(schedule, reading);
  for (const a of document.querySelectorAll<HTMLAnchorElement>('.podcast')) {
    a.hidden = !podcast;
    if (podcast) a.href = podcast;
  }
  document.title = `${title ?? reference} · Daily Bible Reading`;
}

/** Someone reading the Tanakh gets the KJV for the New Testament, and the Tanakh again after it. */
function sayVersion(asked: Version): void {
  if (!offered(asked, passage!.reference)) toast('The Tanakh has no New Testament. Showing the KJV.');
}

async function openReading(index: number, at: { word?: number; done?: boolean } = {}, version: Version = settings.version): Promise<void> {
  const mine = ++request;
  const { passage: reference } = schedule.readings[index];
  let next: Passage;
  try {
    next = await loadPassage(version, schedule.readings[index]);
  } catch (e) {
    if (mine !== request) return;
    const message = e instanceof Error ? e.message : String(e);
    if (version !== 'KJV') {
      if (version !== 'ESV') console.error(e);
      toast(`${version === 'ESV' ? message : `${reference} is not available in the ${VERSIONS[version].name}.`} Showing the KJV.`);
      return openReading(index, at, 'KJV');
    }
    console.error(e);
    toast(`${reference} could not be loaded.`);
    return;
  }
  if (mine !== request) return;
  reading = index;
  passage = next;
  word = at.word ?? 0;
  done = at.done ?? false;
  describe();
  sayVersion(version);
  requestLayout();
}

function renderPlan(): void {
  const current = currentIndex(schedule, today);
  const due = today >= schedule.readings[current].date;
  $('plan-list').replaceChildren(
    ...schedule.readings.map((r, i) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      const when = document.createElement('span');
      when.textContent = [i === current && due && 'Current', dateLabel(schedule, i)].filter(Boolean).join(' · ');
      const name = document.createElement('b');
      name.textContent = r.title ?? r.passage;
      b.append(name, ...(r.title ? [Object.assign(document.createElement('i'), { textContent: r.passage })] : []), when);
      if (i === reading) {
        // The ribbon that marks your place.
        const ribbon = Object.assign(document.createElement('em'), { title: 'Your place' });
        ribbon.setAttribute('role', 'img');
        ribbon.setAttribute('aria-label', 'Your place');
        b.prepend(ribbon);
        li.className = 'here';
      }
      b.onclick = () => {
        $<HTMLDialogElement>('plan').close();
        void openReading(i);
        zoomTo(1);
      };
      if (i === current && due) li.setAttribute('aria-current', 'date');
      li.append(b);
      return li;
    }),
  );
}

// ------------------------------------------------------------------ zoom
function zoomTo(z: 0 | 1): void {
  desk.zoomTarget = z;
  const changed = document.body.classList.contains('reading') !== (z === 1);
  document.body.classList.toggle('reading', z === 1);
  if (!changed || !chapter || busy) return;
  if (desk.single) show(false, true);
  else remember();
  $('bar').inert = z === 0;
}

let snap = 0;
function nudgeZoom(delta: number): void {
  const wasReading = document.body.classList.contains('reading');
  desk.zoomTarget = Math.min(1, Math.max(0, desk.zoomTarget + delta));
  clearTimeout(snap);
  snap = window.setTimeout(() => zoomTo(wasReading ? (desk.zoomTarget < 0.8 ? 0 : 1) : desk.zoomTarget > 0.2 ? 1 : 0), 180);
}

// ------------------------------------------------------------------ input
canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    if (busy) return;
    const px = e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY;
    nudgeZoom(-px * (e.ctrlKey ? 0.01 : 0.0016));
  },
  { passive: false },
);

const touches = new Map<number, { x: number; y: number }>();
let press: { x: number; y: number; moved: boolean; reading: boolean } | null = null;
let pinch = 0;
const spreadOf = () => {
  const [a, b] = [...touches.values()];
  return Math.hypot(a.x - b.x, a.y - b.y);
};

canvas.addEventListener('pointerdown', (e) => {
  if (e.button) return;
  canvas.setPointerCapture(e.pointerId);
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (touches.size === 2) {
    pinch = spreadOf();
    press = null;
    if (leaf) finishTurn(leaf, false);
    leaf = null;
  } else if (touches.size === 1) press = { x: e.clientX, y: e.clientY, moved: false, reading: document.body.classList.contains('reading') };
});

canvas.addEventListener('pointermove', (e) => {
  if (!touches.has(e.pointerId)) return;
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (touches.size === 2) {
    if (desk.single) return; // a phone shows the desk or the page, and nothing between
    const d = spreadOf();
    nudgeZoom((d - pinch) / 260);
    pinch = d;
    return;
  }
  if (!press) return;
  const dx = e.clientX - press.x;
  if (desk.single) {
    // Nothing follows the finger; a sideways swipe counts once it is let go.
    if (Math.hypot(dx, e.clientY - press.y) > 10) press.moved = true;
    return;
  }
  if (!press.reading) return;
  if (!press.moved && Math.abs(dx) > 8) {
    press.moved = true;
    leaf = beginTurn(dx < 0 ? 1 : -1);
  }
  if (leaf) {
    // The free edge travels a page's width either side of the spine.
    const travel = Math.min(canvas.clientWidth, desk.pxPerUnit * 2000);
    const k = Math.min(1, Math.max(0, (-dx * leaf.dir) / travel));
    leaf.t = leaf.dir > 0 ? k : 1 - k;
    desk.poseSheet(leaf.t);
  }
});

function release(e: PointerEvent): void {
  touches.delete(e.pointerId);
  const p = press;
  press = null;
  if (leaf) {
    const travelled = leaf.dir > 0 ? leaf.t : 1 - leaf.t;
    finishTurn(leaf, e.type === 'pointerup' && travelled > 0.12);
    leaf = null;
  } else if (p?.moved && p.reading && desk.single && e.type === 'pointerup') {
    const dx = e.clientX - p.x;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(e.clientY - p.y)) turn(dx < 0 ? 1 : -1);
  } else if (p && !p.moved && e.type === 'pointerup') {
    if (!p.reading) zoomTo(1);
    else {
      const x = e.clientX / canvas.clientWidth;
      const edge = desk.single ? 0.35 : 0.5;
      turn(x < edge ? -1 : 1);
    }
  }
}
// Safari ignores the page's request not to be magnified, but listens to this.
if (matchMedia('(pointer: coarse)').matches) document.addEventListener('gesturestart', (e) => e.preventDefault());
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);

addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (!document.body.classList.contains('reading')) return;
  if (e.key === 'ArrowRight' || e.key === 'PageDown') turn(1);
  else if (e.key === 'ArrowLeft' || e.key === 'PageUp') turn(-1);
  else if (e.key === 'Escape') zoomTo(0);
  else if (e.key === '+' || e.key === '=') resizeText(1);
  else if (e.key === '-') resizeText(-1);
});

function resizeText(dir: 1 | -1): void {
  const size = Math.min(FONT.max, Math.max(FONT.min, settings.fontSize + dir * FONT.step));
  if (size === settings.fontSize) return;
  settings.fontSize = size;
  saveSettings(storage(), settings);
  requestLayout();
}

$('open').onclick = () => {
  zoomTo(1);
  $('bar').focus({ preventScroll: true }); // Tab goes on to Close
};
$('close').onclick = () => {
  zoomTo(0);
  $('open').focus({ preventScroll: true });
};
$('prev').onclick = () => turn(-1);
$('next').onclick = () => turn(1);
$('smaller').onclick = () => resizeText(-1);
$('larger').onclick = () => resizeText(1);
const picker = $<HTMLSelectElement>('version');
picker.onchange = () => {
  settings.version = picker.value as Version;
  saveSettings(storage(), settings);
  keepForOffline();
  void openReading(reading, { word, done }); // translations run close enough in length to keep the place
  picker.blur(); // so the arrow keys go back to turning pages
};
for (const b of document.querySelectorAll<HTMLElement>('[data-dialog]'))
  b.onclick = () => {
    const d = $<HTMLDialogElement>(b.dataset.dialog!);
    if (d.id === 'plan') renderPlan();
    d.showModal();
    d.querySelector<HTMLElement>('.scroll')!.focus({ preventScroll: true }); // the arrow keys scroll it at once
    d.querySelector('.here')?.scrollIntoView({ block: 'center' });
  };
for (const d of document.querySelectorAll('dialog')) d.addEventListener('click', (e) => e.target === d && d.close());

let resizeTimer = 0;
addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(requestLayout, 180);
});

// ------------------------------------------------------------------ start
/** ?date=2027-03-05 previews the reading for another day, and ?time=17:30 the window at another hour. */
const query = new URLSearchParams(location.search);
const pretend = /^\d{4}-\d{2}-\d{2}$/.exec(query.get('date') ?? '')?.[0];
const hour = /^\d{1,2}:\d{2}$/.exec(query.get('time') ?? '')?.[0];
const now = () => pretend ?? localDate(new Date());
if (pretend || hour) {
  desk.clock = () => {
    const real = new Date();
    const [y, m, d] = now().split('-').map(Number);
    const [h, min] = hour?.split(':').map(Number) ?? [real.getHours(), real.getMinutes()];
    return new Date(y, m - 1, d, h, min);
  };
}

const keepForOffline = () => void (isNative || keepBooks(schedule, settings.version).catch(console.warn)); // no connection, or no room

let checking = false;
/** When the date changes, does what opening the app afresh would do, but never moves a page that is being read. */
async function newDay(): Promise<void> {
  if (checking || busy || now() === today) return;
  checking = true;
  const fresh = await loadSchedule().catch(() => schedule); // it may have changed, or gained a podcast
  checking = false;
  if (busy) return; // in the middle of a turn; the next check will do
  const mine = place();
  schedule = fresh;
  keepForOffline();
  today = now();
  const index = locate(schedule, mine);
  if (index < 0 || !isReading()) {
    // Another window may have been read in since, so go by the place it saved.
    const { index: to, ...at } = resume(schedule, today, loadPlace(storage()) ?? mine);
    if (to !== index || at.word !== word) return openReading(to, at);
  }
  reading = chapter!.index = index;
  describe();
  if ($<HTMLDialogElement>('plan').open) renderPlan();
  controls();
  prepareBoth();
}

async function start(): Promise<void> {
  if (isNative) $('apps-link').remove();
  else offerHomeScreen();
  const fonts = [`500 20px ${BODY}`, `italic 500 20px ${BODY}`, `600 20px ${BODY}`, '20px "IM Fell English SC"'].map((f) => document.fonts.load(f));
  const [plan] = await Promise.all([loadSchedule(), desk.load(), ...fonts]);
  schedule = plan;
  today = now();
  const { index, ...at } = resume(schedule, today, pretend ? null : loadPlace(storage()));
  await openReading(index, at);
  document.body.classList.remove('loading');
  // The app may be left open for months, or asleep for days.
  setInterval(newDay, 60_000);
  addEventListener('focus', newDay);
  document.addEventListener('visibilitychange', () => document.hidden || newDay());
  if (isNative) return void watchReleases(toast).catch(console.error); // all of it is on the computer already
  keepApp(offerRefresh).catch(console.error);
  keepForOffline();
}

start().catch((e) => {
  console.error(e);
  document.body.classList.remove('loading');
  toast('The reading could not be loaded. Please reload the page.');
});
