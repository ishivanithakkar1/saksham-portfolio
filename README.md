# Saksham — *Centre Line*

A museum of one artist: portfolio, print shop, commission studio and download
studio for a contemporary abstract painter.

Every work on every page is hung at **true relative scale** on **one horizontal
line** that never moves, and every price is **stated at rest** — in the markup,
before any click, hover or expansion. A 200cm canvas really is four times taller
than a 50cm study on your screen, and you can get from the front door to a
number in under fifteen seconds without scrolling.

It is a plain static site. No backend, no build step, no bundler, no runtime
dependencies, no CDN, no web fonts, no analytics, no cookies. Plain HTML, CSS
and ES modules, served from any static host.

---

> ### Saksham is not a real artist
>
> This is a demonstration project. **The artist does not exist.** The biography,
> the exhibition history, the collections, the press mentions, the studio address
> and the email address are all invented, and the paintings are generated
> procedurally by [`tools/artgen/`](tools/artgen/) rather than made by anyone.
>
> **No payment is ever taken.** Checkout is simulated end to end, there is no
> payment key in this repository, and there could not be one — a static site has
> no server to keep a secret on.
>
> **Prices are computed in the browser**, which means they can be edited in the
> browser. If you build a real shop on this code, recompute every price on a
> server at checkout and refuse to charge the figure the client sent.
>
> If you reuse this, replace the invented identity with a real one before showing
> it to anybody. The site says all of this in its own
> [colophon](scripts/routes/colophon.js) too, where a visitor can find it.

---

## Contents

1. [Running it](#running-it)
2. [The routes](#the-routes)
3. [How the folder is laid out](#how-the-folder-is-laid-out)
4. [The artwork, and swapping in real paintings](#the-artwork-and-swapping-in-real-paintings)
5. [Tests](#tests)
6. [Deploying](#deploying)
7. [The service worker](#the-service-worker)
8. [SEO, and what a client-rendered site cannot do](#seo-and-what-a-client-rendered-site-cannot-do)
9. [What is real and what is simulated](#what-is-real-and-what-is-simulated)
10. [Wiring a real Stripe integration](#wiring-a-real-stripe-integration)
11. [Conventions worth knowing before you edit anything](#conventions-worth-knowing-before-you-edit-anything)

---

## Running it

```sh
node serve.js                    # http://localhost:5173
node serve.js --port 8080
node serve.js --host 0.0.0.0     # reachable on the LAN, to test on a real phone
node serve.js --no-open          # do not launch a browser
```

Node 18 or newer. `serve.js` has no dependencies — it is Node built-ins only —
and it is a development tool, not part of the deployed site.

### Why it needs a server, and will not work from `file://`

Double-clicking `index.html` will not work, and the two reasons are worth
knowing because both are properties of the browser, not bugs here.

1. **ES modules are fetched with CORS semantics.** Over `file://` every module
   has a null origin, so every `import` is blocked before it starts. Nothing
   renders.

2. **Canvas pixel access taints on `file://`.** The download studio reads pixels
   back out of a canvas with `getImageData()` in order to resample an image. An
   image loaded from `file://` taints the canvas and `getImageData()` throws a
   `SecurityError`. The entire resizing feature is dead over `file://`, and it
   fails in a way that looks like a bug in the resampler rather than a security
   policy.

`serve.js` also sends a Content-Security-Policy close to what a production host
should send, so CSP violations show up while you are working rather than after
you deploy.

---

## The routes

There are no HTML files behind these paths. They are matched in the browser by
`scripts/core/router.js` and rendered into `<main id="view">`.

| Route | What it is |
| --- | --- |
| `/` | **The entrance.** Two doors in identical 11px type — *Walk the wall* and *Price list* — plus the registrar's index on <kbd>⌘K</kbd> / <kbd>Ctrl K</kbd>. Romance and commerce weighted equally. |
| `/works/` | **The corridor.** Every work hung at true scale on the centre line, with the full price ladder in the caption. Scroll horizontally past work rather than down a grid. |
| `/works/:slug/` | **The wall.** One work at true scale, with the wall label beside it: medium, real dimensions, edition, availability, and the price ladder — original, edition from, licence from. |
| `/works/:slug/print/` | **The bench.** Choose a print size against a ruler drawn in real centimetres, choose material, frame and mount, or take a licensed file at any resolution up to the master. Every choice is priced as you make it. |
| `/catalogue/` | **The price list.** The whole catalogue as one sortable, filterable table. Nothing here is behind an interaction. |
| `/rooms/:slug/` | **A room.** A body of work hung together — by series, or by material where the editorial layer says so. |
| `/saksham/` | **The artist.** Biography, training, materials, and a plain statement about how prices are set. |
| `/commissions/` | Price bands, timing, and what the studio will and will not take on. |
| `/commissions/brief/` | The commission brief: a long form that estimates a band as you fill it in. |
| `/collection/` | Everything set aside, listed as a registrar would list it. Shipping and tax shown before checkout. |
| `/consignment/` | **Checkout.** `--stillness` is 0 here: no grain, no gradient, no animation, maximum contrast. Nothing may sit between a buyer and a total. |
| `/accession/:ref/` | The certificate for a completed order, and the place a licensed file is built — resampled in your own browser, from the studio master, to the size on the licence. |
| `/provenance/` | Check an accession code. It validates offline, with no database. |
| `/licences/` | The five licence tiers and what each one permits. |
| `/proof/` | **The resampling bench.** Test targets reduced two ways — a browser-style bilinear resize and the engine behind the download studio — with the measured difference in decibels. Evidence, not a claim. |
| `/colophon/` | How the site is made, and the disclosure that Saksham is a constructed artist. |
| `/terms/`, `/privacy/`, `/shipping/` | The legal and logistical pages. |
| anything else | **The empty wall.** A 120 × 86cm gap drawn at true scale on the same centre line, with the address you asked for quoted on the label. |

Navigate programmatically with `window.__router.navigate('/path/')`.

---

## How the folder is laid out

```
index.html              The shell. Chrome, footer, critical CSS, one module tag.
404.html                A copy of the shell, for hosts that have no rewrite rule.
sw.js                   The service worker: offline, and a polite update flow.
site.webmanifest        Installable-app metadata. Icons are inline SVG data URIs.
robots.txt              Crawl policy. Excludes the multi-megabyte masters.
sitemap.xml             Generated by tools/sitemap.mjs.
_redirects              Netlify's SPA rewrite.
netlify.toml            Netlify build config and cache headers.
serve.js                The development server. Not deployed.

styles/
  index.css             The @import manifest. Every stylesheet, in cascade order.
  tokens.css            Every colour, size, space and duration. The only file
                        allowed to contain a colour literal.
  reset.css             Base elements, focus rings, the shared type classes.
  motion.css            --stillness, and everything that multiplies by it.
  …                     One file per area; each owned by exactly one area.

scripts/
  app.js                Bootstrap: store, routes, theme, service worker.
  core/                 router, dom helpers, stillness, view transitions, search
  lib/                  pricing, resampling, persistence, orders, scale
  commerce/             cart, payment provider, certificate, brief
  ui/                   hang, wall label, loupe, ruler, command palette
  routes/               one module per route
  workers/              the resampling web worker

data/catalogue.js       GENERATED. What the site actually reads.
content/works.json      AUTHORED. Titles, sizes, prices, wall texts, rooms.
assets/artwork/         GENERATED. Masters and responsive derivatives.

tools/
  artgen/               The build-time artwork engine (needs sharp).
  catalogue.mjs         manifest.json + works.json -> data/catalogue.js
  sitemap.mjs           data/catalogue.js -> sitemap.xml, and a robots.txt check
  test.mjs              Runs every Node test suite.
  browser-test.mjs      Runs tests/browser.html in headless Chrome.
  shot.mjs              Screenshots and smoke-tests every route in a browser.
```

The split between `content/works.json` and `assets/artwork/manifest.json` is the
important one. **Everything a machine can know about an image is generated** and
may be regenerated at any time. **Everything that is a decision** — what a work
is called, how big it really is, what it costs — is written by a person and is
never overwritten by a build.

---

## The artwork, and swapping in real paintings

### The generated imagery

The paintings on this site are produced by a build-time generative engine in
`tools/artgen`. It is the only part of the project with a dependency (`sharp`),
and the deployed website never sees it — only the files it writes.

```sh
cd tools/artgen
npm install                       # sharp; build-time only

node render.js                    # everything, at production resolution
node render.js --preview          # fast low-resolution pass, for iterating
node render.js --only drift-1     # one work
node render.js --series drift     # one series
node render.js --check            # resolution-independence check, no output
node render.js --contact-sheet    # one montage of every work
```

From the repository root the same thing is `npm run art`, `npm run art:preview`,
`npm run art:check`.

`render.js` writes, per work, an archival master, a full-resolution JPEG, six
widths in AVIF, WebP and JPEG, an extracted palette, a blur placeholder, and one
`assets/artwork/manifest.json` describing all of it.

### Rebuilding the catalogue

```sh
node tools/catalogue.mjs          # manifest.json + works.json -> data/catalogue.js
node tools/catalogue.mjs --check  # validate without writing
node tools/catalogue.mjs --fixture
```

The whole chain, in order, is `npm run build`:

```sh
node tools/artgen/render.js && node tools/catalogue.mjs && node tools/sitemap.mjs
```

### `--fixture`, and how to tell

`data/catalogue.js` may currently be **fixture data**: twenty plausible works
with no image files behind them, so that the interface could be built while the
artwork was still rendering. It says so at the top of the file and carries
`catalogue.fixture === true`. Every view degrades to the low-quality image
placeholder or the bare plate when a file is missing, so a fixture catalogue
looks composed rather than broken — but nothing should ship in that state.

`tools/sitemap.mjs` warns when it sees the flag, and omits image entries for any
derivative that is not on disk.

### Replacing the generated art with photographs of real paintings

Nothing in the website knows or cares that the imagery is generated. To use
photographs instead:

1. **Produce the derivatives.** For each work, write into
   `assets/artwork/<slug>/`:

   ```
   <slug>-master.png            archival master (optional; see below)
   <slug>-full.jpg              full-resolution JPEG
   <slug>-320.{avif,webp,jpg}   and 640, 960, 1280, 1920, 2560
   ```

   Any tool will do — `sharp`, ImageMagick, a Lightroom export preset. The
   widths are what the templates build `srcset` from; if you provide fewer, list
   only the ones you provide.

2. **Write `assets/artwork/manifest.json`** in the shape `tools/catalogue.mjs`
   expects:

   ```jsonc
   {
     "masterLongEdge": 5400,
     "series": [
       { "id": "drift", "name": "Drift", "statement": "…", "medium": "Ink and acrylic on cotton duck",
         "defaultAspect": 0.75, "palettes": [{ "name": "Monsoon", "colors": ["#1a1f24", "…"] }] }
     ],
     "artworks": [
       {
         "slug": "drift-1", "seriesId": "drift", "title": "Drift no. 1",
         "width": 4050, "height": 5400, "aspectRatio": 0.75,
         "palette": [{ "hex": "#1a1f24", "weight": 0.42, "hue": 220, "chroma": 0.02, "lightness": 0.22 }],
         "lqip": "data:image/…",
         "files": [
           { "file": "drift-1/drift-1-full.jpg", "bytes": 2411002 },
           { "file": "drift-1/drift-1-1280.jpg", "bytes": 184220, "width": 1280 }
         ]
       }
     ]
   }
   ```

   `width` and `height` are the *pixel* dimensions of the photograph. `palette`
   drives the plate colour behind a loading image and the room accents; `lqip`
   is the blur placeholder shown before the photograph arrives.

3. **Write the editorial layer** in `content/works.json`. Keyed by slug, every
   field optional:

   ```jsonc
   "drift-1": {
     "title": "Drift no. 1",
     "longEdgeCm": 200,          // THE REAL SIZE. This is the whole point.
     "year": 2021,
     "medium": "Ink and acrylic on cotton duck",
     "statement": "…",
     "note": "Made standing, at the dark end of the studio…",
     "originalMinor": 1450000,   // integer minor units. 1_450_000 = $14,500.00
     "originalAvailable": true,
     "acquiredYear": null,
     "edition": { "size": 12, "sold": 0 },   // size: null = an open edition
     "rooms": ["drift", "on-paper"]
   }
   ```

   **`longEdgeCm` is not optional in spirit.** The site's entire argument is
   that you can see how big a thing is. A catalogue where every work is the same
   size makes the centre line meaningless. Measure the paintings.

4. `node tools/catalogue.mjs && node tools/sitemap.mjs --base https://your-domain`

5. **Rewrite the alt text.** `describeWork()` and the wall-label templates build
   descriptions from catalogue fields. Photographs of real paintings deserve
   real descriptions — what the work looks like to someone who cannot see it,
   not "abstract painting". This is editorial work and no generator can do it.

6. **Rewrite `/colophon/` and `content/works.json`'s artist block.** They
   currently disclose that Saksham is a constructed artist and that the imagery
   is generated. If either stops being true, the disclosure must change with it.

### A note on the masters

Masters are 40–90MB each. They are gitignored
(`assets/artwork/**/*-master.png`), robots.txt disallows them, and the service
worker refuses to cache them. They belong in a studio archive, not a repository.
The site works without them: `/accession/:ref/` falls back to the
full-resolution JPEG when no master is present, and says so in the UI.

---

## Tests

There is no test framework. Each suite is a plain Node script that asserts and
exits non-zero, which means everything runs with no dependencies, starts
instantly, and will still work in five years.

```sh
node tools/test.mjs              # every Node suite
node tools/test.mjs pricing      # only suites whose name matches
npm test                         # the same thing
```

Four suites, 185 assertions at the time of writing:

| Suite | File | Covers |
| --- | --- | --- |
| `artgen` | `tools/artgen/test.js` | seeded noise, colour science, the painting surface, resolution independence |
| `resample` | `scripts/lib/resample.test.js` | the quality-preserving image resampler |
| `pricing` | `scripts/lib/pricing.test.js` | money, licences, prints, commissions, carts, shipping, tax |
| `state` | `scripts/lib/state.test.js` | the store, persistence, migrations, orders, validation |

### Browser tests

The parts that cannot run under Node — web workers, transferable buffers, canvas
pixel access, the real `<canvas>` encode path:

```sh
node tools/browser-test.mjs      # npm run test:browser
```

It needs Chrome or Edge. Set `CHROME_PATH` if it is somewhere unusual. The page
itself is `tests/browser.html` and can be opened by hand at
`http://localhost:5173/tests/browser.html`.

### Route smoke test and screenshots

```sh
node tools/shot.mjs                        # every route, 1440×900
node tools/shot.mjs --mobile               # 390×844
node tools/shot.mjs --route /catalogue/    # one route
node tools/shot.mjs --port 5173            # against a server you already started
node tools/shot.mjs --dark / --light
```

`curl` only proves the shell was served. This renders every route in a real
browser, asserts the view is not empty, and writes a PNG per route — which is
the only way to catch "the module threw and the outlet stayed blank".

### The sitemap check

```sh
node tools/sitemap.mjs --check   # non-zero exit on a problem; writes nothing
```

Useful in CI. It also audits `robots.txt` against the sitemap it just built.

---

## Deploying

Copy the folder. That is the deploy. `serve.js`, `tools/`, `tests/` and
`content/` are not needed at runtime, but they are harmless if they ship.

**Before every deploy:**

1. `npm run build` — or at least `node tools/sitemap.mjs --base https://your-domain`
2. **Bump `VERSION` in `sw.js`.** See [The service worker](#the-service-worker).
   This is the one manual step that genuinely matters, and forgetting it means
   returning visitors keep the old JavaScript.

### The SPA fallback, which every host needs

The routes are invented in the browser. A request for `/works/drift-1/` has no
file behind it, so the host must be told to answer with the shell and let the
client-side router take over. Each host spells it differently.

**Netlify** — already configured. `_redirects` contains:

```
/*    /index.html   200
```

The `200` rather than `301` is the important part: the browser keeps the
original URL, which is what the router reads. `netlify.toml` adds
immutable caching for `/assets/*` and `no-cache` for the shell.

**Vercel** — add `vercel.json`:

```json
{ "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }] }
```

**Cloudflare Pages** — add a `_redirects` file with the same line as Netlify's;
Cloudflare reads the same format.

**GitHub Pages** — there is nothing to configure, and nothing needs to be. Pages
answers an unmatched path with `/404.html`, at the original URL, with a 404
status. `404.html` in this repository is a copy of the shell, so the app boots
and renders the right view. Two caveats:

- Add an empty `.nojekyll` file at the root. Without it Jekyll processes the
  site and drops anything whose name begins with an underscore.
- The status code stays 404 even though the page renders. Browsers do not care;
  crawlers do. There is no way around this on Pages.

**nginx**

```nginx
location / {
  try_files $uri $uri/ /index.html;
}
```

**Apache** — a `.htaccess`:

```apache
RewriteEngine On
RewriteCond %{REQUEST_FILENAME} !-f
RewriteCond %{REQUEST_FILENAME} !-d
RewriteRule ^ /index.html [L]
```

**A plain S3/GCS bucket** — set both the index document and the *error* document
to `index.html`. The error-document trick is the same one GitHub Pages uses.

### Deploy at the root of a domain

`index.html` and `404.html` reference `/styles/index.css`, `/scripts/app.js` and
`/site.webmanifest` with root-relative paths, and the chrome links to `/works/`
and the rest the same way. That is correct and simple for a site at the root of
a domain or subdomain — including a Netlify site, a Cloudflare Pages site, a
custom domain, or a GitHub *user/organisation* site at `you.github.io`.

It does **not** work unchanged under a subdirectory, such as a GitHub *project*
site at `you.github.io/saksham/`. Adding `<base href="/saksham/">` is not enough,
because `<base>` only affects relative URLs and every path above is absolute.
`scripts/core/router.js` already reads `<base href>` and prefixes the routes it
generates, and `sw.js` and `site.webmanifest` derive their own scope, so the
work needed is confined to the two HTML files:

1. Add `<base href="/saksham/">` to the `<head>` of `index.html` and `404.html`.
2. Change `/styles/…`, `/scripts/…` and `/site.webmanifest` to `styles/…`,
   `scripts/…`, `site.webmanifest` in both files.
3. Change the chrome and footer links from `/works/` to `works/`, and so on.

Cheaper, if you can: put it at a root.

### Headers worth setting

`netlify.toml` sets these for Netlify. On another host, set the equivalents:

```
/assets/*      Cache-Control: public, max-age=31536000, immutable
/index.html    Cache-Control: no-cache
/sw.js         Cache-Control: no-cache
/*             X-Content-Type-Options: nosniff
               Referrer-Policy: no-referrer-when-downgrade
               X-Frame-Options: DENY
```

`sw.js` must not be cached for long. A stale service worker is a stale site.

A Content-Security-Policy close to the one `serve.js` sends is a good idea. The
site needs `blob:` for `img-src`, `connect-src` and `worker-src` — the download
studio hands finished renders to the browser as blobs — and `'unsafe-inline'`
for `style-src` and `script-src`, because the shell inlines its critical CSS and
the tiny 404 fallback script.

---

## The service worker

`sw.js` does three things and refuses to do a fourth.

**It precaches the shell** — `index.html`, `404.html`, the manifest, every
stylesheet, every module, the resampling worker and `data/catalogue.js`, about
sixty files — on install. The unbundled module graph is a deliberate choice, and
precaching is what makes it cheap. A file that fails to precache is a warning, not an error;
six files are marked critical and the install refuses rather than activating a
cache that would serve a broken site offline.

**It caches artwork derivatives**, stale-while-revalidate, capped at 180
entries. The picture appears instantly and a fresh copy is fetched behind it.

**It never caches `*-master.png` or `*-full.jpg`.** Those are 40–90MB and several
MB respectively. Twenty masters is over half a gigabyte; Cache Storage quota is a
share of the device's *free* disk, and exceeding it does not fail politely — the
browser evicts storage for the whole origin, which on some browsers takes the
visitor's saved collection and order history with it. Someone would lose their
basket because they zoomed into a painting. The big files stay on the network and
are paid for only when a visitor deliberately asks for one.

**Navigations are network-first and fall back to the cached shell**, so a deep
link works with no connection at all. If the network returns a 404 — a host with
no rewrite rule — the cached shell is served instead, which turns a misconfigured
host into a working one.

**It never reloads the page underneath anyone.** A new worker waits.
`scripts/app.js` notices it and dispatches a `sw:update-ready` event on
`document`; the update is applied only when something in the page posts
`{ type: 'skip-waiting' }`. Someone halfway through a commission brief does not
lose it because a deploy happened.

Other messages it answers: `ping` → `pong`, `cache-status` → entry counts and a
storage estimate, `clear-artwork-cache` → drops the pictures and keeps the shell.
All reply through `event.ports[0]` if you send a `MessagePort`, and otherwise
broadcast to every window.

### The version rule

There is no build step, so no filename carries a content hash: `app.js` is always
`/scripts/app.js`. The only thing separating one deploy's assets from the next in
the cache is `VERSION` at the top of `sw.js`.

```js
const VERSION = 'v1';   // bump on every deploy that changes a precached file
```

Bumping it changes the bytes of `sw.js`, which is how the browser notices there
is an update at all, and it changes the cache names, which is how the old files
get deleted on activate.

### If you add a module or a stylesheet

Add it to `PRECACHE` in `sw.js`. Nothing will tell you if you forget — the file
is fetched from the network on demand, the site works, and only the offline
experience quietly degrades.

---

## SEO, and what a client-rendered site cannot do

Read this before believing `sitemap.xml`.

```sh
node tools/sitemap.mjs --base https://your-domain
node tools/sitemap.mjs --check            # CI: validate, write nothing
node tools/sitemap.mjs --no-images
```

It lists every static route, every room, every work and every print bench, with
priorities, `lastmod` derived from the
files the content actually comes from, and an `<image:loc>` for each work whose
derivative exists on disk. It deliberately omits `/collection/`, `/consignment/`
and `/accession/:ref/`: a basket, a checkout and a per-order certificate.

It also **checks `robots.txt`** rather than rewriting it, and prints the exact
line to paste when something is wrong. It currently reports one real problem: the
`Sitemap:` directive in `robots.txt` is a relative path, and the sitemaps
protocol requires an absolute URL there. Fix it at deploy time with your real
domain.

**What the sitemap solves:** discovery. Nothing links to every work from one page
in the raw HTML, so a crawler that does not execute scripts would otherwise find
almost nothing.

**What it does not solve, and nothing here does:** content. The HTML a crawler
receives for `/works/drift-1/` is `index.html` — a header, a footer, an empty
`<main>` and a module tag. The title, price, dimensions and statement do not
exist until JavaScript has run. Googlebot renders JavaScript on a second pass,
days later, and not for every URL. Bing is patchier. The crawlers behind link
previews on Slack, iMessage, WhatsApp and most social networks do not execute
scripts at all — so a shared link to a specific painting previews as the site,
not as the painting.

**The only real fix** is server-rendered HTML, or a prerender step that writes a
static file per route with the right `<title>`, description, `og:image` and
JSON-LD baked in. That is a genuine build step and this project deliberately has
none. If discoverability ever matters commercially, that is the trade to
revisit — and it is a day's work, not a rewrite, because every route module
already exposes `title(ctx)`, `description(ctx)` and a pure `render(ctx)` that
returns a string with no DOM access.

---

## What is real and what is simulated

This section is the reason to trust the rest of the file.

### Payments are simulated. No money can move.

`scripts/commerce/payment.js` ships a **mock provider**. It takes realistic time,
it sometimes fails, and it fails for reasons a buyer would recognise — declined,
insufficient funds, expired card, network error — so that every branch of the
checkout is built against real behaviour rather than an optimistic
`return { ok: true }`. The checkout UI says plainly that the processor is
simulated. There is no secret key anywhere in this repository, and there could
not be: it is a static site, and a payment secret in client code is a payment
secret published to the world.

### Prices are computed in the browser and MUST be re-validated on a server

`scripts/lib/pricing.js` is tested and careful — integer minor units throughout,
no floating-point money, 43 assertions — but it runs on the buyer's machine. Any
buyer can open the console and set a total to one cent.

In a real deployment the server recomputes every price from the item identifiers
and refuses the order if its own total does not match. **Never** send an amount
from the client to a payment API. `scripts/commerce/payment.js`'s Stripe adapter
already reflects this: it posts SKUs, quantities and options, and no amounts.

### Downloads cannot truly be gated by a static site

`/accession/:ref/` builds a licensed file by fetching the studio master and
resampling it in a web worker, in the buyer's own tab. That is a real,
high-quality resize — see `/proof/` for the measured evidence — but the master is
a static asset at a guessable URL. Anyone can fetch it directly. The route says
so, in the UI, in as many words.

A real gate needs a server that checks the order and streams the file, or signed,
expiring URLs from object storage. There is no client-side substitute and no
amount of obfuscation is one.

### Orders live in the visitor's own browser

Orders, commissions, the collection, favourites and settings are persisted to
`localStorage` under the `saksham:` prefix, with a schema version and a
migration chain (`scripts/lib/store.js`). This means:

- Clearing site data deletes the order history. The confirmation page says so and
  offers the certificate for download.
- An order placed on a phone is invisible on a laptop.
- The studio never receives anything. Nothing is transmitted anywhere, by design
  — there is no server to transmit to and no analytics of any kind.
- Private-mode and storage-blocked browsers fall back to in-memory state, and
  the site announces that the collection will not survive the tab.

`/provenance/` validates an accession code arithmetically rather than against a
database, which is why it works offline — and why it proves the code is
well-formed, not that an order exists.

### Saksham is a constructed artist

The biography, the works, the prices and the history are invented for a
demonstration site. `/colophon/` says so plainly and `content/works.json` says so
in its own first line. If you put a real artist behind this, change both.

### What is genuinely real

- The resampling engine (`scripts/lib/resample.js`), and the measurements on
  `/proof/`. A black-and-white checkerboard reduces to 188 — correct — where a
  naive bilinear resize gives 128.
- The pricing arithmetic, including shipping zones, tax rates, discount codes,
  licence tiers by megapixel, print materials, framing and commission bands.
- The order state machine and its validators (`scripts/lib/orders.js`).
- True scale. `--cm` converts a real artwork centimetre to CSS pixels, and
  `scripts/lib/scale.js` lets a visitor calibrate it against a bank card or their
  own wall.
- The offline behaviour. Turn the server off and a deep link still renders.

---

## Wiring a real Stripe integration

The adapter is written out to the shape a real integration takes and is complete
apart from the half that cannot exist on a static host. It is in
`scripts/commerce/payment.js`.

**The interface both providers implement:**

```js
provider = {
  id, name,
  simulated,     // true when no money can move; the UI SAYS SO
  needsServer,   // true when this adapter cannot work from a static host
  async pay(order, options) -> { ok, ref, error }
}
```

`pay` never throws. A rejected promise from a payment call is how an order ends
up in the state where the buyer does not know whether they were charged, so every
failure comes back as `{ code, message, retryable, field? }`. `retryable` is the
difference between "try again" and "use another card", and the checkout renders a
different action for each.

**To switch adapters,** change one constant:

```js
export const ACTIVE_PROVIDER = 'stripe';   // was 'mock'
```

With no server behind it, `stripeProvider.pay()` returns
`PAYMENT_ERRORS.no_server` and the checkout says so. That is deliberate: falling
back to the mock would hide exactly the thing you need to see.

**What you must build.** Two endpoints, named in `stripeProvider.endpoints`:

| Endpoint | Responsibility |
| --- | --- |
| `POST /api/checkout/session` | Receives SKUs, quantities and options — **never amounts**. Recomputes every price server-side with the same rules as `scripts/lib/pricing.js`. Reserves the edition slot. Creates a Stripe Checkout Session. Returns `{ url }`. |
| `POST /api/webhooks/stripe` | The only trustworthy source of "paid". Verify the signature. |

The client redirects to the session URL, and the confirmation page must poll the
order's server state and show "confirming payment" until the webhook has landed,
rather than declaring success because the browser arrived at `success_url`.

**Also required, and not optional:**

- `payment_intent.payment_failed` → order pending → failed
- `charge.refunded` → order → refunded
- `checkout.session.expired` → release the reserved edition slot
- a reconciliation job that finds paid sessions with no local order, which is
  what a dropped webhook looks like from the shop's side

Editions make this sharper than a normal shop: an edition of 12 that sells 13
because two sessions were open at once is a legal problem, not a bug report.
Reserve the slot when the session is created and release it on expiry.

---

## Conventions worth knowing before you edit anything

**Colour literals live in `styles/tokens.css` and nowhere else.** Every other
file uses the custom properties. The palette is authored twice — a complete light
palette on `:root`, dark overrides in a guarded media query *and* in a
`[data-theme="dark"]` block — so that the system preference and an explicit
choice both win in both directions.

**`--centre-line` is 48vh and never moves.** Not between routes, not between
breakpoints. It is what makes the corridor read as walking past work rather than
scrolling a grid.

**`--cm` is the unit.** One custom property converts a real artwork centimetre to
CSS pixels. Works are never normalised into an even grid of thumbnails.

**`--stillness` falls from 1 to 0.** One registered custom property, set by
`[data-room]`, that reaches exactly 0 at checkout. Grain, the cove gradient and
every duration multiply by it. At 0 the page is inert and at maximum contrast.
Spectacle cannot sit between a collector and a price, because the CSS forbids it.

**No price is ever behind an interaction.** Not a click, not a hover, not an
expansion, not JavaScript. The corridor caption, the catalogue row and the wall
label all state the full ladder in the markup.

**Artwork is illuminated, never faded.** Brightness and contrast, not opacity
from zero, and never scaled, rotated, parallaxed or tilted. Price digits
cross-fade over `--d-ui`; they never count up.

**`--radius` is 0.** A museum has no rounded corners. No `box-shadow` on anything
that is not artwork.

**Build markup with the `html` tagged template** from `scripts/lib/store.js`, or
escape with `escapeHtml`. Never concatenate anything a visitor typed into
`innerHTML`. A buyer who enters their name as `<img onerror=…>` should see their
name.

**Accessibility is the floor, not a feature.** WCAG 2.2 AA. Every control
keyboard-operable, focus visible and never removed without a replacement, focus
trapped in dialogs and restored on close, price and status changes announced
through `announce()` in `scripts/core/dom.js`. `tokens.css` already zeroes the
durations and `--stillness` under `prefers-reduced-motion`; do not reintroduce
motion in JavaScript.

**A route module is a pure function plus an optional mount:**

```js
export default {
  id: 'work',
  pattern: '/works/:slug/',
  room: 'gallery',                        // sets --stillness via [data-room]
  title: (ctx) => 'Drift no. 1',
  description: (ctx) => '…',
  render(ctx) { return '<h1>…</h1>'; },   // PURE. No DOM access.
  mount(root, ctx) { return () => {}; },  // optional; returns cleanup
};
```

`ctx` is `{ params, query, path, store, signal }`. Anything asynchronous must
check `ctx.signal.aborted` — a visitor who clicks two links quickly must not get
the first one's render.
