const CACHE_NAME = "gts-field-shell-v2-2";

const PRECACHE_URLS = [
  "/",
  "/os",
  "/demo",
  "/demo/walkthrough",
  "/icon.png",
  "/brand/gts-field-symbol.png",
  "/brand/gts-field-wordmark.png",
  "/demo-assets/sample-coverage-entrance.png",
  "/demo-assets/sample-device-mount.png",
  "/demo-assets/sample-headend-rack.png",
];

const EXCLUDED_PATH_PREFIXES = ["/login", "/workspace", "/auth", "/api"];

function isAllowedCachePath(pathname) {
  if (EXCLUDED_PATH_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))) {
    return false;
  }
  if (
    pathname === "/" ||
    pathname === "/os" ||
    pathname === "/demo" ||
    pathname === "/demo/walkthrough" ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/icon.png" ||
    pathname.startsWith("/_next/static/") ||
    pathname.startsWith("/brand/") ||
    pathname.startsWith("/demo-assets/")
  ) {
    return true;
  }
  return false;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      for (const url of PRECACHE_URLS) {
        try {
          const response = await fetch(url, { cache: "reload" });
          if (response.ok) {
            await cache.put(url, response);
          }
        } catch {
          // Ignore individual precache failures during install
        }
      }
    }),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.map((key) => {
            if (key.startsWith("gts-field-") && key !== CACHE_NAME) {
              return caches.delete(key);
            }
            return Promise.resolve(false);
          }),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (!isAllowedCachePath(url.pathname)) return;

  // Navigation requests: network-first with cached shell fallback so field technicians can reload offline
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === "basic") {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(url.pathname, copy));
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_NAME);
          return (
            (await cache.match(url.pathname)) ||
            (await cache.match("/demo")) ||
            (await cache.match("/")) ||
            new Response("Offline — GTS Field shell is not cached for this route.", {
              status: 503,
              headers: { "Content-Type": "text/plain; charset=utf-8" },
            })
          );
        }),
    );
    return;
  }

  // Static hashed assets and brand imagery: cache-first, background refresh
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(request);
      if (cached) {
        return cached;
      }
      const response = await fetch(request);
      if (response && response.ok && response.type === "basic") {
        cache.put(request, response.clone());
      }
      return response;
    }),
  );
});
