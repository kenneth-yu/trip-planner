const CACHE = "trips-offline-d9977effcdeb";
const NAVIGATION_TIMEOUT_MS = 15000;
const OFFLINE_PATH = "/offline";
const NAVIGATION_FAILED = "navigation-failed";
const ICON_PATHS = ["/icon-192.png", "/icon-512.png", "/icon-maskable-512.png", "/apple-touch-icon.png", "/icon.svg", "/favicon.svg", "/favicon-32.png"];
const CACHED_PATHS = [OFFLINE_PATH, ...ICON_PATHS];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(CACHED_PATHS)));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name))))
      .then(refill),
  );
});

async function refill() {
  const cache = await caches.open(CACHE);
  for (const path of CACHED_PATHS) {
    if (!(await cache.match(path))) await cache.add(path);
  }
}

function isHardNavigation(request) {
  if (request.cache === "reload" || request.cache === "no-cache" || !request.referrer) return true;
  return new URL(request.referrer).origin !== self.location.origin;
}

async function keepPageOnScreen(event) {
  try {
    return await fetch(event.request);
  } catch {
    const pages = await self.clients.matchAll({ type: "window" });
    for (const page of pages) if (page.id === event.clientId || page.url === event.request.referrer) page.postMessage(NAVIGATION_FAILED);
    return new Response(null, { status: 204 });
  }
}

async function navigate(request) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), NAVIGATION_TIMEOUT_MS);
  try {
    return await fetch(request, { signal: controller.signal });
  } catch (error) {
    const offline = await caches.match(OFFLINE_PATH);
    if (offline) return offline;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  if (request.mode === "navigate") {
    event.respondWith(isHardNavigation(request) ? navigate(request) : keepPageOnScreen(event));
    event.waitUntil(refill());
    return;
  }
  const url = new URL(request.url);
  if (url.origin === self.location.origin && ICON_PATHS.includes(url.pathname)) {
    event.respondWith(caches.match(request).then((hit) => hit ?? fetch(request)));
  }
});
