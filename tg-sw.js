/* Suhag Tag Generator — service worker.
   WHAT IT CACHES: the app itself (the page, manifest, icons, and the Firebase / Excel script files it loads), so it opens fast and the page can open
   without internet. It does NOT cache Firebase data (tags, stock, settings): those still come from the database.
   HOW IT STAYS CURRENT: the page is fetched from the network first and the saved copy is used only when the network fails or is very slow, so a new
   tag_generator.html (and its TG_VER lock) is picked up on the next open, with no cache-version bump needed.
   Cache names start with "tg-" and only "tg-" caches are ever deleted here, because other apps on the same github.io address keep their own caches. */
const CACHE = 'tg-cache-v1';
const NAV_TIMEOUT_MS = 6000;
const PRECACHE = [
  './',
  'manifest.json',
  'icon-192.png',
  'icon-512.png',
  'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js',
  'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js',
  'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js',
  'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js'
];
const STATIC_HOSTS = ['cdnjs.cloudflare.com', 'www.gstatic.com']; // versioned third-party files: safe to serve from cache first

self.addEventListener('install', (event) => {
  self.skipWaiting();
  // each file on its own: one missing file (e.g. an icon) must not stop the rest from being cached
  event.waitUntil(caches.open(CACHE).then((cache) => Promise.all(PRECACHE.map((u) => cache.add(u).catch(() => {})))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('tg-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const keep = (cache, req, res) => { try { if (res && res.ok && res.type !== 'opaque') cache.put(req, res.clone()); } catch (e) {} return res; };

async function networkFirst(event, req) {
  const cache = await caches.open(CACHE);
  const net = fetch(req).then((res) => keep(cache, req, res));
  net.catch(() => {});
  event.waitUntil(net.catch(() => {}));
  try {
    return await Promise.race([net, new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), NAV_TIMEOUT_MS))]);
  } catch (e) {
    const hit = (await cache.match(req, { ignoreSearch: true })) || (await cache.match('./'));
    return hit || net; // nothing saved yet: wait for the network after all
  }
}

async function cacheFirst(event, req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  return keep(cache, req, res);
}

async function staleWhileRevalidate(event, req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  const net = fetch(req).then((res) => keep(cache, req, res)).catch(() => null);
  event.waitUntil(net);
  return hit || (await net) || Response.error();
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;
  const url = new URL(req.url);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return;
  if (url.origin === self.location.origin) {
    event.respondWith(req.mode === 'navigate' ? networkFirst(event, req) : staleWhileRevalidate(event, req));
    return;
  }
  if (STATIC_HOSTS.includes(url.hostname)) { event.respondWith(cacheFirst(event, req)); return; }
  // everything else (Firebase database and login calls, the local print server...) is left alone
});
