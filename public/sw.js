// Offline support: cache the app shell on install, serve from cache, refresh in the background.
// Bump when the shell changes in a way installed copies must pick up promptly.
const CACHE = "exploding-chickens-v3";
const SHELL = ["./", "./index.html", "./manifest.webmanifest", "./icons/icon-192.png", "./icons/icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  // Which build is latest: always ask the network, never answer from the cache.
  if (url.pathname.endsWith("/version.json")) return;
  const fresh = fetch(e.request).then((res) => {
    if (res.ok) {
      // Copy it now: once the page starts reading the response its body can't be copied, and a
      // copy taken later would fail and leave nothing cached for offline.
      const copy = res.clone();
      e.waitUntil(caches.open(CACHE).then((c) => c.put(e.request, copy)));
    }
    return res;
  });
  // Keep the worker alive until the refreshed copy is stored, even when the cached one answered.
  e.waitUntil(fresh.catch(() => {}));
  e.respondWith(caches.match(e.request).then((cached) => cached || fresh.catch(() => cached)));
});
