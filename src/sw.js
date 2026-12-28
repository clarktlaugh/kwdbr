// The service worker: the scene and the code are kept on the device, so the app opens at once and without a connection.
// vite.config.ts fills in SHELL, every file of this build and its hash, when it writes dist/sw.js.
const SHELL = new Map(Object.entries(__SHELL__));
const APP = 'app';
const CONTENT = 'content'; // src/homescreen.ts fills this one too
const key = (path) => `${path}?v=${SHELL.get(path)}`;

/** Fetches only the files that changed since the last build. The version in use stays whole until this one takes over. */
async function install() {
  const cache = await caches.open(APP);
  const missing = [];
  for (const path of SHELL.keys()) if (!(await cache.match(key(path)))) missing.push(path);
  const fetchNext = async () => {
    for (let path; (path = missing.pop()); ) {
      const res = await fetch(path, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
      await cache.put(key(path), res);
    }
  };
  await Promise.all(Array.from({ length: 6 }, fetchNext));
}

async function activate() {
  const cache = await caches.open(APP);
  const current = new Set([...SHELL.keys()].map((path) => new URL(key(path), location.origin).href));
  await Promise.all((await cache.keys()).map((req) => current.has(req.url) || cache.delete(req)));
  await clients.claim();
}

const fromShell = async (path) => (await (await caches.open(APP)).match(key(path))) ?? fetch(path);

/** The newest schedule, or the last one seen when the connection is missing or slow. */
async function newest(request) {
  const cache = await caches.open(CONTENT);
  try {
    const res = await fetch(request, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await cache.put(request, res.clone());
    return res;
  } catch {
    return (await cache.match(request)) ?? fetch(request);
  }
}

/** The kept copy of a book at once, refreshed behind it for next time. */
async function kept(event) {
  const cache = await caches.open(CONTENT);
  const hit = await cache.match(event.request);
  const fresh = fetch(event.request).then(async (res) => {
    if (res.ok) await cache.put(event.request, res.clone());
    return res;
  });
  if (!hit) return fresh;
  event.waitUntil(fresh.catch(() => {}));
  return hit;
}

addEventListener('install', (e) => e.waitUntil(install()));
addEventListener('activate', (e) => e.waitUntil(activate()));
addEventListener('message', (e) => e.data === 'take over' && skipWaiting());
addEventListener('fetch', (e) => {
  const { origin, pathname } = new URL(e.request.url);
  if (e.request.method !== 'GET' || origin !== location.origin) return;
  if (SHELL.has(pathname)) e.respondWith(fromShell(pathname));
  else if (pathname === '/content/schedule.json') e.respondWith(newest(e.request));
  else if (pathname.startsWith('/content/')) e.respondWith(kept(e));
  // Anything else goes to the network as usual, the ESV above all: Crossway limits how much of it may be stored.
});
