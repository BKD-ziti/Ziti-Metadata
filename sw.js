// Offline support: the app shell is cached so the tool keeps working without a connection.
// Videos are never fetched or cached; they stay in the page as local Blobs.

const CACHE = "ziti-metadata-v1";
const SHELL = [
  "./",
  "index.html",
  "manifest.webmanifest",
  "assets/css/app.css",
  "assets/css/fonts.css",
  "assets/js/app.js",
  "assets/js/ui/presets.js",
  "assets/js/ui/checks.js",
  "assets/js/engine/index.js",
  "assets/js/engine/bytes.js",
  "assets/js/engine/boxes.js",
  "assets/js/engine/metadata.js",
  "assets/js/engine/inspect.js",
  "assets/js/engine/rewrite.js",
  "assets/icons/icon.svg",
  "assets/icons/icon-192.png",
  "assets/icons/icon-512.png",
  "assets/fonts/atkinson-hyperlegible-next-latin.woff2",
  "assets/fonts/atkinson-hyperlegible-mono-latin.woff2",
  "assets/fonts/big-shoulders-display-latin.woff2",
  "assets/fonts/big-shoulders-stencil-display-latin.woff2",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  // Pages: network first so updates show up; fall back to the cached shell offline.
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
          return res;
        })
        .catch(() => caches.match(req).then((r) => r || caches.match("index.html"))),
    );
    return;
  }
  // Assets: serve from cache, refresh in the background.
  event.respondWith(
    caches.match(req).then((cached) => {
      const fresh = fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || fresh;
    }),
  );
});
