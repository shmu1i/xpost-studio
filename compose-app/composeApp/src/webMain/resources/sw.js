// XPost Studio service worker: makes repeat visits load from cache and the app work offline.
// - Navigations: network first (3s timeout), cached index.html as fallback, so new releases show up.
// - Content-hashed files (wasm, fonts, emoji): cache first, in one cache that survives deploys
//   ("xps-assets"). A deploy only downloads the hashed files whose bytes changed (usually just the
//   app wasm); skiko's wasm and the fonts keep their URLs and stay cached. Files no longer part of
//   the current build are pruned when the new worker activates.
// - Other static files: stale-while-revalidate, in a per-build cache.
// - /api/*: never cached here (the API has its own HTTP caching).
const VERSION = "__XPS_BUILD__";
const CACHE = "xps-" + VERSION;
const ASSETS = "xps-assets";
const PRECACHE = __XPS_PRECACHE__; // unhashed files, cached per build
const PRECACHE_HASHED = __XPS_PRECACHE_HASHED__; // hashed files fetched at install (if not cached yet)
const HASHED = __XPS_HASHED__; // every hashed file of this build (others are pruned from ASSETS)

const hashed = (p) => /\.[0-9a-f]{8,}\.(wasm|ttf|woff2|js|mjs)$/.test(p) || /\/[0-9a-f]{16,}\.wasm$/.test(p);
const scopePath = () => new URL(self.registration.scope).pathname;
const keyOf = (url) => new URL(url, self.registration.scope).href; // hashed entries are keyed without query

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const [cache, assets] = await Promise.all([caches.open(CACHE), caches.open(ASSETS)]);
    await Promise.all([
      // One by one: a single failing file must not leave the whole precache empty.
      ...PRECACHE.map((p) => cache.add(p).catch(() => {})),
      ...PRECACHE_HASHED.map(async (p) => {
        const key = keyOf(p);
        if (await assets.match(key)) return;
        try {
          // Reuse a copy from an older worker's per-build cache (workers before "xps-assets" existed).
          const old = await caches.match(key);
          if (old) return await assets.put(key, old);
          const net = await fetch(key);
          if (net.ok) await assets.put(key, net);
        } catch (err) {}
      }),
    ]);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith("xps-") && k !== CACHE && k !== ASSETS).map((k) => caches.delete(k)));
    const keep = new Set(HASHED.map(keyOf));
    const assets = await caches.open(ASSETS);
    for (const req of await assets.keys()) if (!keep.has(req.url)) await assets.delete(req);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  const scope = scopePath();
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
        return (await cache.match(scope)) || (await cache.match(scope + "index.html")) || (await caches.match(scope)) || Response.error();
      }
    })());
    return;
  }

  if (hashed(p)) {
    e.respondWith((async () => {
      const assets = await caches.open(ASSETS);
      const key = url.origin + p;
      const hit = (await assets.match(key)) || (await caches.match(key, { ignoreSearch: true }));
      if (hit) return hit;
      const net = await fetch(req);
      if (net.ok && net.type === "basic") assets.put(key, net.clone());
      return net;
    })());
    return;
  }

  e.respondWith(caches.open(CACHE).then(async (cache) => {
    const hit = await cache.match(req);
    const net = fetch(req).then((r) => { if (r.ok) cache.put(req, r.clone()); return r; }).catch(() => hit);
    return hit || net;
  }));
});
