const CACHE_NAME = "tcs-mobile-v2.39c";
const STATIC_ASSETS = [
  "./",
  "./index.html",
  "./style.css",
  "./mobile.css",
  "./mobile.js",
  "./manifest.json",
  "./assets/icon.png",
  "./assets/tcs-logo-white.png",
  "./assets/soldier-bg.jpg",
  "./vendor/fonts/fonts.css"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS).catch(() => {}))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  // Never intercept Socket.IO, API, uploads, or live map tile proxy calls
  if (
    event.request.method !== "GET" ||
    url.pathname === "/socket.io" ||
    url.pathname.startsWith("/socket.io/") ||
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/uploads/")
  ) {
    return;
  }
  event.respondWith(
    fetch(event.request)
      .then((resp) => {
        if (resp && resp.ok && url.origin === self.location.origin) {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then((c) => c.put(event.request, clone)).catch(() => {});
        }
        return resp;
      })
      .catch(() => caches.match(event.request))
  );
});
