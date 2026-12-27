// Vayal service worker: lets the app open without a connection and makes repeat visits fast.
// Pages: network first, falling back to the saved copy. Photos and icons: saved copy first.
// /api/* (AI, accounts) and /attendance/* are never cached.
const CACHE = "vayal-v1";
const SHELL = ["/", "/manifest.webmanifest", "/assets/app/icon-192.png", "/privacy.html", "/delete-account.html"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/attendance") || url.pathname.startsWith("/.netlify/")) return;
  if (req.mode === "navigate" || url.pathname.endsWith(".html")) {
    const key = url.pathname.endsWith(".html") ? url.pathname : "/"; // the shop is one page, whatever the query
    e.respondWith(fetch(req).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(key, copy)); } return res; })
      .catch(() => caches.match(key).then((r) => r || caches.match("/"))));
    return;
  }
  if (url.pathname.startsWith("/assets/") || url.pathname === "/manifest.webmanifest") {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); } return res; })));
  }
});
