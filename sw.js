/* =============================================================================
   CENTRE LINE — service worker
   =============================================================================

   WHAT THIS IS FOR

   Three things, in order of how much they matter:

     1. The site keeps working on a bad hotel connection, in a lift, on a phone
        in a gallery basement. A visitor who has been here once can walk the
        wall again with no network at all.
     2. Deep links survive offline. /works/drift-1/ has no file behind it — it
        is the client-side router's job — so an offline navigation to it must be
        answered with the cached shell rather than the browser's error page.
     3. The shell stops costing anything after the first visit. There are
        forty-odd ES modules and sixteen stylesheets here, deliberately
        unbundled; precaching them is what makes that decision cheap.

   WHAT IT DELIBERATELY DOES NOT DO

     It never stores an archival master or a full-resolution JPEG. See
     NEVER_CACHE below — the reasoning is written out there because it is the
     single most important rule in this file.

     It never reloads the page underneath anyone. A waiting worker sits and
     waits. app.js notices it, dispatches 'sw:update-ready', and the update is
     applied only when a person asks for it by posting {type:'skip-waiting'}.
     Someone halfway through a commission brief does not get their form thrown
     away because a deploy happened.

   -----------------------------------------------------------------------------
   VERSION — READ THIS BEFORE YOU DEPLOY
   -----------------------------------------------------------------------------
   This site has no build step, so no filename carries a content hash: app.js is
   always /scripts/app.js. The ONLY thing that separates one deploy's assets
   from the next in the cache is the VERSION string below.

       *** Bump VERSION on every deploy that changes any precached file. ***

   If you do not, returning visitors keep the old JavaScript and CSS, because
   the shell strategy is cache-first. The browser notices that sw.js itself has
   changed — it byte-compares this file — but only if THIS FILE changed, which
   is exactly what bumping VERSION guarantees.
   ========================================================================== */

const VERSION = 'v1';

/* Every cache this worker owns starts with this prefix, so activate() can
   confidently delete the ones it does not recognise without touching anything
   another tool on the same origin might have put there. */
const CACHE_PREFIX = 'saksham-';
const SHELL_CACHE = `${CACHE_PREFIX}shell-${VERSION}`;
const ART_CACHE = `${CACHE_PREFIX}artwork-${VERSION}`;

/* How many artwork derivatives to keep. Twenty works at three sizes each that a
   visitor actually looked at is roughly this. At ~200KB per derivative that is
   about 36MB, which is a polite amount of someone else's disk. */
const MAX_ART_ENTRIES = 180;

/* ---------------------------------------------------------------------------
   Scope

   Deployed to a GitHub Pages project site the whole thing lives under
   /repo-name/, and every absolute path in this file would point at the wrong
   place. The scope is derived from where sw.js itself was served from, which is
   correct in both cases, and at() resolves everything against it.
   -------------------------------------------------------------------------- */
const SCOPE = new URL('./', self.location.href);
const at = (path) => new URL(path, SCOPE).href;

/* ---------------------------------------------------------------------------
   The precache list.

   Hand-maintained, because generating it would need a build step and this
   project does not have one. IF YOU ADD A MODULE OR A STYLESHEET, ADD IT HERE.
   A missing entry is not fatal — install tolerates it and the file is simply
   fetched from the network on demand — but the offline experience quietly
   degrades, and nothing will tell you.
   -------------------------------------------------------------------------- */
const PRECACHE = [
  'index.html',
  '404.html',
  'site.webmanifest',

  // Styles. index.css is only an @import manifest, so every file it names has
  // to be listed too or the offline page loads with no rules at all.
  'styles/index.css',
  'styles/tokens.css',
  'styles/reset.css',
  'styles/motion.css',
  'styles/shell.css',
  'styles/hang.css',
  'styles/label.css',
  'styles/works.css',
  'styles/work.css',
  'styles/bench.css',
  'styles/catalogue.css',
  'styles/palette.css',
  'styles/commissions.css',
  'styles/checkout.css',
  'styles/certificate.css',
  'styles/pages.css',
  'styles/print.css',

  // The module graph. Unbundled on purpose; precached for exactly that reason.
  'scripts/app.js',
  'scripts/core/dom.js',
  'scripts/core/router.js',
  'scripts/core/search.js',
  'scripts/core/stillness.js',
  'scripts/core/transition.js',
  'scripts/lib/orders.js',
  'scripts/lib/pricing.js',
  'scripts/lib/resample.js',
  'scripts/lib/scale.js',
  'scripts/lib/store.js',
  'scripts/commerce/brief.js',
  'scripts/commerce/cart.js',
  'scripts/commerce/certificate.js',
  'scripts/commerce/payment.js',
  'scripts/ui/hang.js',
  'scripts/ui/loupe.js',
  'scripts/ui/palette.js',
  'scripts/ui/proof.js',
  'scripts/ui/ruler.js',
  'scripts/ui/void-frame.js',
  'scripts/ui/wall-label.js',
  'scripts/routes/accession.js',
  'scripts/routes/artist.js',
  'scripts/routes/bench.js',
  'scripts/routes/brief.js',
  'scripts/routes/catalogue.js',
  'scripts/routes/collection.js',
  'scripts/routes/colophon.js',
  'scripts/routes/commissions.js',
  'scripts/routes/consignment.js',
  'scripts/routes/entrance.js',
  'scripts/routes/legal.js',
  'scripts/routes/licences.js',
  'scripts/routes/not-found.js',
  'scripts/routes/proof.js',
  'scripts/routes/provenance.js',
  'scripts/routes/room.js',
  'scripts/routes/work.js',
  'scripts/routes/works.js',

  // The Download Studio's worker. Not reachable from the module graph — it is
  // loaded by URL — so it would never be cached by accident.
  'scripts/workers/resample.worker.js',

  // The catalogue itself. Without it there is no site, only chrome.
  'data/catalogue.js',
];

/* If any of these is missing after install, the install FAILS rather than
   activating a cache that would serve a broken site offline. Everything else in
   PRECACHE is best-effort. */
const CRITICAL = [
  'index.html',
  'styles/index.css',
  'styles/tokens.css',
  'styles/reset.css',
  'scripts/app.js',
  'data/catalogue.js',
];

/* ===========================================================================
   NEVER_CACHE — the rule that protects the visitor's disk
   ===========================================================================

   Two families of file are excluded from every cache in this worker, in both
   directions: they are never stored, and a cached copy is never looked for.

     *-master.png    the archival master, 5400px on the long edge, lossless.
                     40-90MB each.

     *-full.jpg      the full-resolution JPEG. Several MB.

   One route fetches these deliberately: /accession/:ref/, which resamples a
   purchased licence file in the browser and needs the largest source it can
   find. That is a considered, one-off, user-initiated download of exactly one
   file, and it should stay that way rather than becoming twenty files sitting
   in a cache forever.

   Twenty works' masters is upward of half a gigabyte. Cache Storage quota is a
   share of the device's FREE disk, and going over it does not fail politely:
   the browser evicts storage for the whole origin. That takes the shell cache,
   the artwork cache and — where eviction is origin-wide — the visitor's own
   saved collection and order history with it. Someone would lose their basket
   because they zoomed into a painting.

   So the big files stay on the network, every time, and the visitor pays for
   them only when they deliberately ask for one. This is also why robots.txt
   disallows both patterns: nobody, human or crawler, should fetch these by
   accident.
   ======================================================================== */
const NEVER_CACHE = /(?:-master\.png|-full\.jpg)$/i;

/** A responsive derivative: the sizes the corridor and the wall labels use. */
const ARTWORK_DERIVATIVE = /\/assets\/artwork\/.+\.(?:avif|webp|jpe?g|png)$/i;

/* ===========================================================================
   Install — fill the shell cache
   ======================================================================== */

self.addEventListener('install', (event) => {
  event.waitUntil(precache());
  // No skipWaiting(). A new worker waits until it is asked. See the header.
});

async function precache() {
  const cache = await caches.open(SHELL_CACHE);

  const results = await Promise.allSettled(
    PRECACHE.map(async (path) => {
      const url = at(path);
      const response = await fetchFresh(url);
      if (!response || !response.ok) {
        throw new Error(`${response ? response.status : 'no response'} ${path}`);
      }
      await cache.put(url, response);
      return path;
    })
  );

  const failed = results
    .map((r, i) => (r.status === 'rejected' ? PRECACHE[i] : null))
    .filter(Boolean);

  if (failed.length) {
    // Not an error. A stylesheet that has not been written yet, or a module
    // deleted without this list being updated, should not stop the site from
    // working offline for everything else.
    console.warn(`[sw ${VERSION}] ${failed.length} file(s) not precached: ${failed.join(', ')}`);
  }

  const missingCritical = failed.filter((p) => CRITICAL.includes(p));
  if (missingCritical.length) {
    throw new Error(
      `[sw ${VERSION}] refusing to install: critical files unavailable — ${missingCritical.join(', ')}`
    );
  }
}

/**
 * Fetch bypassing the HTTP cache.
 *
 * Without cache:'reload' an install can happily re-cache the very bytes the
 * deploy was meant to replace, straight out of the browser's own HTTP cache,
 * and the new version never appears. The option is not implemented everywhere
 * on the Request constructor, hence the fallback.
 */
async function fetchFresh(url) {
  try {
    return await fetch(url, { cache: 'reload', credentials: 'same-origin' });
  } catch (err) {
    if (err instanceof TypeError) {
      // Either the option was rejected or the network is genuinely down. One
      // plain attempt distinguishes them cheaply.
      try { return await fetch(url, { credentials: 'same-origin' }); } catch { return null; }
    }
    return null;
  }
}

/* ===========================================================================
   Activate — discard old versions, take over
   ======================================================================== */

self.addEventListener('activate', (event) => {
  event.waitUntil(activate());
});

async function activate() {
  // Navigation preload lets the browser start the network request for a page in
  // parallel with booting this worker, which removes the startup latency that
  // otherwise makes a network-first navigation strategy feel slower than having
  // no service worker at all.
  if (self.registration.navigationPreload) {
    try { await self.registration.navigationPreload.enable(); } catch { /* optional */ }
  }

  const keep = new Set([SHELL_CACHE, ART_CACHE]);
  const names = await caches.keys();
  await Promise.all(
    names
      .filter((name) => name.startsWith(CACHE_PREFIX) && !keep.has(name))
      .map((name) => caches.delete(name))
  );

  // Claiming means the pages open right now are controlled from here on. It does
  // NOT reload them and it does not swap the JavaScript they are already
  // running; it only means their next fetch comes through this worker.
  await self.clients.claim();

  await broadcast({ type: 'sw:activated', version: VERSION });
}

/* ===========================================================================
   Fetch
   ======================================================================== */

self.addEventListener('fetch', (event) => {
  const request = event.request;

  // Anything that is not a plain same-origin GET goes straight to the network,
  // untouched. Answering a POST from a cache is how you serve someone
  // yesterday's order confirmation.
  if (request.method !== 'GET') return;

  let url;
  try { url = new URL(request.url); } catch { return; }
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith(SCOPE.pathname)) return;

  // Range requests produce 206 partials. The Cache API will store one and then
  // happily return it as if it were the whole file. Let the network handle
  // these; it is what Range is for.
  if (request.headers.has('range')) return;

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigate(event));
    return;
  }

  // This file. The browser's own update check does not pass through here — a
  // service worker script fetch is never intercepted by the worker it would
  // replace — but a page that fetches /sw.js for any other reason would
  // otherwise put a copy in the shell cache, and a cached service worker is the
  // one thing that could pin a site to an old version permanently.
  if (url.href === self.location.href) return;

  // The masters and the full-resolution JPEGs. Straight through, never stored.
  if (NEVER_CACHE.test(url.pathname)) return;

  if (ARTWORK_DERIVATIVE.test(url.pathname)) {
    event.respondWith(staleWhileRevalidate(event, ART_CACHE));
    return;
  }

  event.respondWith(shellFirst(event));
});

/**
 * Navigations: network first, cached shell second.
 *
 * Network first, because the shell is 5KB and a deploy should be visible on the
 * next reload rather than after a service-worker generation.
 *
 * The 404 branch is deliberate. On a host with no SPA rewrite rule a deep link
 * like /works/drift-1/ comes back 404 even though the site can render it
 * perfectly well from the cached shell. Answering with the shell turns a
 * misconfigured host into a working one, and every HTML route on this site is
 * the same shell anyway.
 *
 * Navigation responses are never written to the cache: they are all identical
 * copies of index.html, and storing one per visited URL would fill the cache
 * with the same 5KB over and over.
 */
async function handleNavigate(event) {
  try {
    const preloaded = await event.preloadResponse;
    if (preloaded) {
      if (preloaded.status !== 404) return preloaded;
    } else {
      const response = await fetch(event.request);
      if (response.status !== 404) return response;
    }
  } catch {
    // Offline, DNS failure, or the server hung up. Fall through.
  }

  const shell = (await caches.match(at('index.html'), { cacheName: SHELL_CACHE }))
    || (await caches.match(at('404.html'), { cacheName: SHELL_CACHE }));

  if (shell) {
    // Re-stamp the status. The cached entry is a 200, and returning it for a URL
    // the server called 404 is the whole point of the branch above.
    return new Response(shell.body, { status: 200, statusText: 'OK', headers: shell.headers });
  }

  return offlineDocument();
}

/**
 * Shell assets — CSS, JS, the catalogue: cache first.
 *
 * There is no revalidation here on purpose. These files are versioned by the
 * cache name, not by their URL, so "is this still current?" is a question only a
 * new service worker can answer. Asking the network on every module load would
 * cost forty conditional requests per page load and answer nothing.
 *
 * A miss — a file added since install, or one that failed to precache — is
 * fetched and stored, so the second visit has it.
 */
async function shellFirst(event) {
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(event.request);
  if (cached) return cached;

  try {
    const response = await fetch(event.request);
    if (response && response.ok && response.type === 'basic') {
      cache.put(event.request, response.clone()).catch(() => { /* quota; not fatal */ });
    }
    return response;
  } catch {
    // Last resort: an entry stored under some other cache, then an honest
    // failure. Never let a rejected promise out of a fetch handler — the page
    // sees that as a network error it cannot interpret.
    const anywhere = await caches.match(event.request);
    if (anywhere) return anywhere;
    return unavailable(event.request);
  }
}

/**
 * Artwork derivatives — stale while revalidate.
 *
 * The picture appears instantly from the cache and a fresh copy is fetched in
 * the background for next time. Right for images, because a slightly stale
 * derivative of a painting is indistinguishable from a fresh one, and being
 * instant is worth a great deal on a page whose whole argument is scale.
 */
async function staleWhileRevalidate(event, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(event.request);

  const network = fetch(event.request)
    .then(async (response) => {
      if (response && response.ok && response.type === 'basic') {
        try {
          await cache.put(event.request, response.clone());
          await trimCache(cache, MAX_ART_ENTRIES);
        } catch { /* quota exceeded: keep serving, stop storing */ }
      }
      return response;
    })
    .catch(() => null);

  if (cached) {
    // Let the revalidation finish after the response has been handed over.
    event.waitUntil(network);
    return cached;
  }

  const fresh = await network;
  return fresh || unavailable(event.request);
}

/**
 * Keep the artwork cache to a fixed number of entries.
 *
 * cache.keys() is in insertion order, so this evicts what was stored longest
 * ago rather than what was USED longest ago. True LRU would need a timestamp
 * per entry in IndexedDB, which is a lot of machinery to choose between two
 * pictures of the same size. Insertion order is close enough and costs nothing.
 */
async function trimCache(cache, maxEntries) {
  const keys = await cache.keys();
  const excess = keys.length - maxEntries;
  if (excess <= 0) return;
  for (let i = 0; i < excess; i++) {
    await cache.delete(keys[i]);
  }
}

/* ===========================================================================
   Honest failures
   ======================================================================== */

/**
 * The offline document.
 *
 * Only ever reached when the shell itself is not cached — a first visit that
 * happened to be offline. It links the real stylesheet (which may also be
 * missing, in which case the page is unstyled but still readable) and uses
 * design tokens rather than colour literals, so where the stylesheet IS present
 * this looks like part of the site.
 */
function offlineDocument() {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Offline — Saksham</title>
<link rel="stylesheet" href="${at('styles/index.css')}">
<style>
  body { margin: 0; background: var(--bg-0); color: var(--fg); font-family: var(--font-ui); }
  .offline { max-width: 34rem; margin: 0 auto; padding: 18vh var(--gutter) 0; }
</style>
</head>
<body>
<main class="offline">
  <h1 class="title">Offline</h1>
  <p class="prose">There is no connection, and this browser has not been here
    before, so there is nothing stored to show you.</p>
  <p class="prose">Reconnect and reload. Once the catalogue has been seen once it
    stays available offline — the paintings included.</p>
  <p class="label"><a href="${at('')}">Try the entrance</a></p>
</main>
</body>
</html>`;
  return new Response(html, {
    status: 503,
    statusText: 'Offline',
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

/**
 * A non-page request that could not be served.
 *
 * Returning a real Response rather than throwing matters: an <img> handles a 504
 * by firing `error`, which lets the LQIP stand, whereas a rejected fetch handler
 * produces an opaque network error and, in some browsers, a console entry that
 * looks like the service worker itself is broken.
 */
function unavailable(request) {
  const destination = request.destination || 'resource';
  return new Response(`Offline: ${destination} unavailable`, {
    status: 504,
    statusText: 'Offline',
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

/* ===========================================================================
   Messages

   The page talks to this worker; this worker never decides anything on its own.
   ======================================================================== */

self.addEventListener('message', (event) => {
  const data = event.data;
  const type = typeof data === 'string' ? data : data && data.type;
  if (!type) return;

  switch (type) {
    case 'skip-waiting':
    case 'SKIP_WAITING':
      // The ONLY way this worker ever takes over early. Something in the page
      // asked, which means a person asked. app.js listens for 'sw:update-ready'
      // and is responsible for offering that choice rather than making it.
      self.skipWaiting();
      break;

    case 'ping':
      event.waitUntil(reply(event, { type: 'pong', version: VERSION }));
      break;

    case 'cache-status':
      event.waitUntil(
        reply(event, cacheStatus().then((status) => ({ type: 'cache-status', ...status })))
      );
      break;

    case 'clear-artwork-cache':
      // For a "free up space" control. The shell is left alone, so the site
      // still works offline afterwards; only the pictures have to be refetched.
      event.waitUntil(
        caches.delete(ART_CACHE).then((cleared) =>
          reply(event, { type: 'artwork-cache-cleared', cleared })
        )
      );
      break;

    default:
      break;
  }
});

async function cacheStatus() {
  const [shell, art] = await Promise.all([caches.open(SHELL_CACHE), caches.open(ART_CACHE)]);
  const [shellKeys, artKeys] = await Promise.all([shell.keys(), art.keys()]);

  let quota = null;
  let usage = null;
  if (self.navigator.storage && self.navigator.storage.estimate) {
    try {
      const estimate = await self.navigator.storage.estimate();
      quota = estimate.quota ?? null;
      usage = estimate.usage ?? null;
    } catch { /* not available everywhere; the counts are the useful part */ }
  }

  return {
    version: VERSION,
    shellEntries: shellKeys.length,
    artworkEntries: artKeys.length,
    artworkLimit: MAX_ART_ENTRIES,
    usage,
    quota,
  };
}

async function reply(event, payload) {
  const message = await payload;
  const port = event.ports && event.ports[0];
  if (port) { port.postMessage(message); return; }
  if (event.source) { event.source.postMessage(message); return; }
  await broadcast(message);
}

async function broadcast(message) {
  const clients = await self.clients.matchAll({ includeUncontrolled: true, type: 'window' });
  for (const client of clients) {
    try { client.postMessage(message); } catch { /* a client that went away */ }
  }
}
