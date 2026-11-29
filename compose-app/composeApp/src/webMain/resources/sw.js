// XPost Studio service worker: makes repeat visits load from cache and the app work offline.
// - Navigations: network first (3s timeout), cached index.html as fallback, so new releases show up.
// - Content-hashed files (wasm, fonts, emoji): cache first, kept forever (names change when content does).
// - Other static files: stale-while-revalidate.
// - /api/*: never cached here (the API has its own HTTP caching).
const VERSION = "__XPS_BUILD__";
const CACHE = "xps-" + VERSION;
const PRECACHE = __XPS_PRECACHE__;

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE).catch(() => {})).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith("xps-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const hashed = (p) => /\.[0-9a-f]{8,}\.(wasm|ttf|woff2|js|mjs)$/.test(p) || /^\/[0-9a-f]{16,}\.wasm$/.test(p);

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  const scope = new URL(self.registration.scope).pathname;
  const p = url.pathname;
  if (p.startsWith(scope + "api/") || p.startsWith(scope + "admin") || p.startsWith(scope + "classic")) return;

  if (req.mode === "navigate") {
    e.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const net = await Promise.race([fetch(req), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 3000))]);
        if (net.ok) cache.put(scope, net.clone());
        return net;
      } catch (err) {
        return (await cache.match(scope)) || (await cache.match(scope + "index.html")) || Response.error();
      }
    })());
    return;
  }

  if (hashed(p)) {
    e.respondWith(caches.open(CACHE).then(async (cache) => {
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      const net = await fetch(req);
      if (net.ok) cache.put(req, net.clone());
      return net;
    }));
    return;
  }

  e.respondWith(caches.open(CACHE).then(async (cache) => {
    const hit = await cache.match(req);
    const net = fetch(req).then((r) => { if (r.ok) cache.put(req, r.clone()); return r; }).catch(() => hit);
    return hit || net;
  }));
});
