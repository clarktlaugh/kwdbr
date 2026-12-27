import '@fontsource/eb-garamond/latin-500.css';
import '@fontsource/eb-garamond/latin-500-italic.css';
import '@fontsource/eb-garamond/latin-600.css';
import '@fontsource/im-fell-english-sc/latin-400.css';
import './style.css';
import { isNative, loadPassage, loadSchedule } from './content/load';
import { VERSIONS, type Passage, type Version } from './content/passage';
import { currentIndex, dateLabel, localDate, podcastFor, startsLabel, type Schedule } from './content/schedule';
import { PageTextures } from './pages';
import { Desk } from './scene/desk';
import { FONT, loadSettings, saveSettings, storage } from './settings';
import { BODY, pageOfWord, typeset, type Page } from './typeset';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const settings = loadSettings(storage());

let schedule: Schedule;
let today = '';
let reading = 0;
let passage: Passage | null = null;
let pages: Page[] = [];
let page = 0; // in two-page view this is always the left-hand page
let word = 0; // first word in view, so a change of size keeps the reader's place
let busy = false;
let request = 0;

const canvas = $<HTMLCanvasElement>('scene');
const desk = new Desk(canvas);
const textures = new PageTextures(desk.renderer);
/** One page at a time, the text is set to fill the screen; until you lean in, the book lies open at an ordinary spread. */
const lying = new PageTextures(desk.renderer);
let lyingAt = 0;
if (import.meta.env.DEV) Object.assign(window, { desk, beginTurn: (d: 1 | -1) => beginTurn(d) });

// ------------------------------------------------------------------ typesetting
const ctx = document.createElement('canvas').getContext('2d')!;
const measure = (text: string, font: string) => {
  ctx.font = font;
  return ctx.measureText(text).width;
};

function layout(): void {
  if (!passage) return;
  const unit = desk.pxPerUnit;
  pages = typeset(passage, Math.min(110, settings.fontSize / unit), measure, desk.single ? desk.frame : undefined);
  textures.reset(pages, unit);
  if (desk.single) {
    const spreads = typeset(passage, 44, measure);
    lying.reset(spreads, unit);
    lyingAt = pageOfWord(spreads, word);
    lyingAt -= lyingAt % 2;
  }
  page = pageOfWord(pages, word);
  if (!desk.single) page -= page % 2;
  show(true);
}


/** Opens the book at two pages. The ribbon lies on the right-hand side of the spread where the reading ends. */
function open(left: number, right: number, glide = false): void {
  const last = pages.length - 1;
  const marked = last - (last % 2) + 1;
  desk.setPages(textures.get(left), textures.get(right), { open: right === marked, end: pages[last].end, under: Math.max(0, (marked - right) / 2) }, glide);
}

function show(glide = false, fade = false): void {
  if (desk.single) {
    const right = document.body.classList.contains('reading') ? textures.get(page) : lying.get(lyingAt + 1);
    desk.setPages(lying.get(lyingAt), right, null, false, fade);
  } else open(page, page + 1, glide);
  controls();
  setTimeout(() => !busy && textures.settle(page), 60);
}

const lastStart = () => (desk.single ? pages.length - 1 : pages.length - 1 - ((pages.length - 1) % 2));

function controls(): void {
  const total = pages.length;
  const both = !desk.single && page + 1 < total;
  $('folio').textContent = total ? `${page + 1}${both ? `–${page + 2}` : ''} of ${total}` : '';
  $<HTMLButtonElement>('prev').disabled = page <= 0;
  $<HTMLButtonElement>('next').disabled = page >= lastStart();
  $('size').textContent = String(settings.fontSize);
  $<HTMLButtonElement>('smaller').disabled = settings.fontSize <= FONT.min;
  $<HTMLButtonElement>('larger').disabled = settings.fontSize >= FONT.max;
  $<HTMLSelectElement>('version').value = passage?.version ?? settings.version;
}

// ------------------------------------------------------------------ turning
interface Turn { dir: 1 | -1; target: number; t: number }
let leaf: Turn | null = null;

/** The page one step away, or null at either end. */
function pageBeyond(dir: 1 | -1): number | null {
  const target = page + (desk.single ? dir : dir * 2);
  return target < 0 || target > lastStart() ? null : target;
}

/** Picks up a leaf. Returns null when there is nothing that way. */
function beginTurn(dir: 1 | -1): Turn | null {
  if (busy) return null;
  const target = pageBeyond(dir);
  if (target === null) return null;
  const s = page;
  busy = true;
  if (dir > 0) {
    desk.lift(textures.get(s + 1), textures.get(s + 2), 0);
    open(s, s + 3);
  } else {
    desk.lift(textures.get(s - 1), textures.get(s), 1);
    open(s - 2, s + 1);
  }
  return { dir, target, t: dir > 0 ? 0 : 1 };
}

function finishTurn(turn: Turn, commit: boolean): void {
  const end = commit === turn.dir > 0 ? 1 : 0;
  if (commit) {
    page = turn.target;
    word = pages[page].firstWord;
    controls();
  }
  desk.releaseSheet(turn.t, end, () => {
    busy = false;
    if (relayout) {
      relayout = false;
      layout();
    } else show();
  });
}

function turn(dir: 1 | -1): void {
  if (desk.single) {
    const target = busy ? null : pageBeyond(dir);
    if (target === null) return;
    page = target;
    word = pages[page].firstWord;
    show(false, true);
    return;
  }
  const t = beginTurn(dir);
  if (t) finishTurn(t, true);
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
  toastTimer = window.setTimeout(() => $('toast').classList.remove('on'), 6000);
}

function mirrorText(p: Passage): void {
  const nodes = p.paras.map((para) => {
    const el = document.createElement(para.kind === 'chapter' ? 'h2' : 'p');
    el.textContent = para.kind === 'chapter' ? `Chapter ${para.n}` : para.items.map((it) => ('v' in it ? `${it.v} ` : it.t)).join('');
    return el;
  });
  if (p.notice) nodes.push(Object.assign(document.createElement('p'), { textContent: p.notice }));
  $('text').replaceChildren(...nodes);
}

async function openReading(index: number, version: Version = settings.version, keepPage = false): Promise<void> {
  const mine = ++request;
  const { passage: reference } = schedule.readings[index];
  let next: Passage;
  try {
    next = await loadPassage(version, reference);
  } catch (e) {
    if (mine !== request) return;
    const message = e instanceof Error ? e.message : String(e);
    if (version !== 'KJV') {
      if (version !== 'ESV') console.error(e);
      toast(`${version === 'ESV' ? message : `${reference} is not available in the ${VERSIONS[version].name}.`} Showing the KJV.`);
      return openReading(index, 'KJV', keepPage);
    }
    console.error(e);
    toast(`${reference} could not be loaded.`);
    return;
  }
  if (mine !== request) return;
  reading = index;
  passage = next;
  if (!keepPage) word = 0;
  mirrorText(next);
  $('desk-title').textContent = reference;
  $('desk-date').textContent = today < schedule.readings[0].date && index === 0 ? startsLabel(schedule.readings[0].date) : dateLabel(schedule, index);
  const podcast = podcastFor(schedule, index);
  for (const a of document.querySelectorAll<HTMLAnchorElement>('.podcast')) {
    a.hidden = !podcast;
    if (podcast) a.href = podcast;
  }
  document.title = `${reference} · Daily Bible Reading`;
  requestLayout();
}

function renderPlan(): void {
  const current = currentIndex(schedule, today);
  $('plan-list').replaceChildren(
    ...schedule.readings.map((r, i) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      const when = document.createElement('span');
      when.textContent = dateLabel(schedule, i);
      b.append(r.passage, when);
      b.onclick = () => {
        $<HTMLDialogElement>('plan').close();
        void openReading(i);
        zoomTo(1);
      };
      if (i === current && today >= r.date) li.setAttribute('aria-current', 'date');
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
  if (changed && desk.single && pages.length) show(false, true);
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
    const d = spreadOf();
    nudgeZoom((d - pinch) / 260);
    pinch = d;
    return;
  }
  if (!press?.reading) return;
  const dx = e.clientX - press.x;
  if (desk.single) {
    // Nothing follows the finger; a sideways swipe counts once it is let go.
    if (Math.hypot(dx, e.clientY - press.y) > 10) press.moved = true;
    return;
  }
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
  $('close').focus({ preventScroll: true });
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
picker.replaceChildren(...Object.entries(VERSIONS).map(([id, { short, name }]) => Object.assign(new Option(short, id), { title: name })));
picker.onchange = () => {
  settings.version = picker.value as Version;
  saveSettings(storage(), settings);
  void openReading(reading);
  picker.blur(); // so the arrow keys go back to turning pages
};
for (const b of document.querySelectorAll<HTMLElement>('[data-dialog]'))
  b.onclick = () => {
    const d = $<HTMLDialogElement>(b.dataset.dialog!);
    d.showModal();
    d.querySelector('[aria-current]')?.scrollIntoView({ block: 'center' });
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

async function start(): Promise<void> {
  if (isNative) $('apps-link').remove();
  const fonts = [`500 20px ${BODY}`, `italic 500 20px ${BODY}`, `600 20px ${BODY}`, '20px "IM Fell English SC"'].map((f) => document.fonts.load(f));
  const [plan] = await Promise.all([loadSchedule(), desk.load(), ...fonts]);
  schedule = plan;
  today = now();
  renderPlan();
  await openReading(currentIndex(schedule, today));
  document.body.classList.remove('loading');
  // Left open overnight, move to the new reading when its day comes.
  setInterval(() => {
    if (now() === today) return;
    const before = currentIndex(schedule, today);
    today = now();
    renderPlan();
    const after = currentIndex(schedule, today);
    if (after !== before && reading === before) void openReading(after);
  }, 60_000);
}

start().catch((e) => {
  console.error(e);
  document.body.classList.remove('loading');
  toast('The reading could not be loaded. Please reload the page.');
});
