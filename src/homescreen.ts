import { bookPath } from './content/load';
import { offered, type Version } from './content/passage';
import { parseSections } from './content/reference';
import type { Schedule } from './content/schedule';

/** What Chrome on Android hands over so that a page can offer its own button. */
interface InstallPrompt extends Event {
  prompt(): Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const installed = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
const touch = matchMedia('(pointer: coarse)').matches;
const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/** On a phone or tablet the desktop app is no use, so its link gives way to one for the Home Screen. */
export function offerHomeScreen(): void {
  if (!touch) return;
  document.getElementById('apps-link')!.remove();
  if (installed) return;
  document.getElementById('home-link')!.hidden = false;
  document.getElementById(apple ? 'home-apple' : 'home-android')!.hidden = false;

  const add = document.getElementById('home-add')!;
  let offer: InstallPrompt | undefined;
  const show = (prompt?: InstallPrompt) => {
    offer = prompt;
    add.hidden = !prompt;
    if (!apple) document.getElementById('home-android')!.hidden = !!prompt;
  };
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    show(e as InstallPrompt);
  });
  add.onclick = async () => {
    const asked = offer;
    show(); // it can be used only once
    (document.getElementById('home') as HTMLDialogElement).close();
    await asked?.prompt();
  };
  addEventListener('appinstalled', () => document.getElementById('home-link')!.remove());
  if (apple) darkOpening();
}

/** An iPhone opens a Home Screen app on a white screen unless it is given a picture of exactly its own size. */
function darkOpening(): void {
  const canvas = document.createElement('canvas');
  canvas.width = Math.min(screen.width, screen.height) * devicePixelRatio;
  canvas.height = Math.max(screen.width, screen.height) * devicePixelRatio;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0b0705';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  document.head.append(Object.assign(document.createElement('link'), { rel: 'apple-touch-startup-image', href: canvas.toDataURL() }));
}

/** Keeps the app on the device, and brings in a new version once the reader is away from the page. */
export async function keepApp(reading: () => boolean): Promise<void> {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  if (installed) void navigator.storage?.persist?.();
  const sw = navigator.serviceWorker;
  let replaced = false;
  if (sw.controller) sw.addEventListener('controllerchange', () => (replaced = true));

  const registration = await sw.register('/sw.js');
  // This page has everything it needs by now, so a new version may take over behind it.
  const takeOver = (worker: ServiceWorker | null) => {
    const ready = () => worker?.state === 'installed' && registration.active && worker.postMessage('take over');
    ready();
    worker?.addEventListener('statechange', ready);
  };
  takeOver(registration.waiting);
  takeOver(registration.installing);
  registration.addEventListener('updatefound', () => takeOver(registration.installing));

  // Registering again does not look for a new version by itself, and browsers may put off doing so.
  if (sw.controller) registration.update().catch(() => {}); // offline; there will be another chance
  let checked = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (replaced && !reading() && !document.querySelector('dialog[open]')) return location.reload();
    if (Date.now() - checked < 3_600_000) return;
    checked = Date.now();
    registration.update().catch(() => {});
  });
}

/** Every book in the plan, in the reader's translation and in the KJV that stands in for it. */
export function booksIn(schedule: Schedule, version: Version): string[] {
  const paths = schedule.readings.flatMap(({ passage }) => {
    const stored: Version[] = version !== 'ESV' && offered(version, passage) ? [version, 'KJV'] : ['KJV'];
    return parseSections(passage).flatMap((s) => s.refs.flatMap((r) => stored.map((v) => bookPath(v, r.book))));
  });
  return [...new Set(paths)];
}

/** Puts the plan and its books where src/sw.js finds them without a connection. */
export async function keepBooks(schedule: Schedule, version: Version): Promise<void> {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator) || !('caches' in window)) return;
  const cache = await caches.open('content');
  for (const path of ['content/schedule.json', ...booksIn(schedule, version)]) if (!(await cache.match(`/${path}`))) await cache.add(`/${path}`);
}
