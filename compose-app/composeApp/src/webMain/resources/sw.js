// XPost Studio service worker: makes repeat visits load from cache and the app work offline,
// without ever holding an online user on an old release.
// - Navigations: network first (3s timeout); offline, this build's precached index.html.
// - Content-hashed files (wasm, fonts, emoji): cache first, in one cache that survives deploys
//   ("xps-assets"). A deploy only downloads the hashed files whose bytes changed (usually just the
//   app wasm); skiko's wasm and the fonts keep their URLs and stay cached. Files no longer part of
//   the current build are pruned when the new worker activates.
// - Unhashed app code (the .js/.mjs loaders, which decide which hashed wasm runs): index.html and the
//   loaders ask for each other as `name.js?v=<build>`. A request stamped with THIS worker's build is
//   effectively content-addressed: it comes from this build's cache, so a page never mixes its own
//   build with another build's loaders. Everything else (a page newer than this worker, unstamped
//   requests) goes to the network first, revalidated past the HTTP cache (`cache: "no-cache"`, a
//   cheap 304 via ETag), with the cache only as the offline fallback.
// - Other unhashed files (manifest, icons): stale-while-revalidate, refreshed past the HTTP cache.
// - Caches are keyed by path without the query, so `?v=<build>` never fragments them.
// - Every cache of an older worker ("xps-<build>") is deleted when this one activates.
// - /api/*, /admin, /classic: never handled here.
const VERSION = "__XPS_BUILD__";
const CACHE = "xps-" + VERSION;
const ASSETS = "xps-assets";
const PRECACHE = __XPS_PRECACHE__; // unhashed files, cached per build
const PRECACHE_HASHED = __XPS_PRECACHE_HASHED__; // hashed files fetched at install (if not cached yet)
const HASHED = __XPS_HASHED__; // every hashed file of this build (others are pruned from ASSETS)

const hashed = (p) => /\.[0-9a-f]{8,}\.(wasm|ttf|woff2|js|mjs)$/.test(p) || /\/[0-9a-f]{16,}\.wasm$/.test(p);
const code = (p) => /\.m?js$/.test(p) || p.endsWith(".webmanifest");
const scopePath = () => new URL(self.registration.scope).pathname;
const keyOf = (url) => { const u = new URL(url, self.registration.scope); return u.origin + u.pathname; }; // no query
const timeout = (ms) => new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms));
/** The same request, but revalidated with the server instead of trusting the HTTP cache. */
function fresh(req) {
  try { return fetch(new Request(req, { cache: "no-cache" })); } catch (err) { return fetch(req.url, { cache: "no-cache", credentials: "same-origin" }); }
}

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const [cache, assets] = await Promise.all([caches.open(CACHE), caches.open(ASSETS)]);
    await Promise.all([
      // One by one: a single failing file must not leave the whole precache empty. "reload" skips
      // the HTTP cache so this build's cache never starts out with an older build's loaders.
      ...PRECACHE.map(async (p) => {
        let net;
        try { net = await fetch(new Request(p, { cache: "reload" })); } catch (err) { return; }
        if (!net.ok || net.redirected) return;
        // A newer deploy landed while this worker was installing: give up, so the browser installs
        // that build's worker instead of caching its files under this build's name.
        if (p === "./" && !(await net.clone().text()).includes(`__xpsBuild="${VERSION}"`)) throw new Error("index.html is from another build");
        await cache.put(keyOf(p), net);
      }),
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

// index.html asks the new controller for its build to decide whether the open page is outdated.
self.addEventListener("message", (e) => {
  if (e.data === "xps:version" && e.ports && e.ports[0]) e.ports[0].postMessage(VERSION);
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
      try {
        return await Promise.race([fetch(req), timeout(3000)]);
      } catch (err) {
        // Only this build's own index.html (precached at install), so it always matches the cached loaders.
        const cache = await caches.open(CACHE);
        return (await cache.match(keyOf(scope))) || (await caches.match(keyOf(scope))) || Response.error();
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

  // A file stamped with another build (?v=) belongs to that build: never store it in this build's cache.
  const v = url.searchParams.get("v");
  const mine = !v || v === VERSION;
  const key = url.origin + p;

  if (code(p)) {
    e.respondWith((async () => {
      const cache = await caches.open(CACHE);
      if (v === VERSION) { const hit = await cache.match(key); if (hit) return hit; }
      try {
        const net = await fresh(req);
        if (net.ok && net.type === "basic" && mine) cache.put(key, net.clone());
        return net;
      } catch (err) {
        return (await cache.match(key)) || (await caches.match(key)) || Response.error();
      }
    })());
    return;
  }

  e.respondWith(caches.open(CACHE).then(async (cache) => {
    const hit = (await cache.match(key)) || (await caches.match(key));
    const net = fresh(req).then((r) => { if (r.ok && r.type === "basic" && mine) cache.put(key, r.clone()); return r; });
    if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
    return net;
  }));
});
