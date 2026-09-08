#!/usr/bin/env node
/**
 * Build sitemap.xml, and check robots.txt against it.
 *
 *   node tools/sitemap.mjs                        write sitemap.xml
 *   node tools/sitemap.mjs --base https://x.com   set the absolute origin
 *   node tools/sitemap.mjs --check                validate only, write nothing
 *   node tools/sitemap.mjs --out ./public         write somewhere else
 *   node tools/sitemap.mjs --no-images            omit the image extension
 *   node tools/sitemap.mjs --quiet                only print problems
 *
 * Zero dependencies, like everything else in tools/.
 *
 * =============================================================================
 * WHAT A SITEMAP CAN AND CANNOT DO FOR A SITE LIKE THIS ONE
 * =============================================================================
 * Be clear-eyed about this before trusting the file it writes.
 *
 * THE PROBLEM. Every page here is rendered in the browser. The HTML a crawler
 * receives for /works/drift-1/ is index.html: a header, a footer, an empty
 * <main>, and a <script type="module">. The title, the price, the dimensions and
 * the statement do not exist until JavaScript has run.
 *
 * WHAT THIS FILE SOLVES.
 *   - Discovery. Nothing links to every work from one page in the raw HTML, so
 *     without a sitemap a crawler that does not execute scripts would find
 *     almost nothing. This lists every public URL explicitly.
 *   - Priority and freshness hints, so re-crawls land on the catalogue and the
 *     work pages rather than the terms of sale.
 *   - Images. Each work URL carries the largest derivative that actually exists
 *     on disk, which is the only way an image search will ever see the work,
 *     because the <img> is written by JavaScript.
 *
 * WHAT IT DOES NOT SOLVE, AND NOTHING IN THIS REPOSITORY DOES.
 *   - Content. Googlebot does render JavaScript, on a second pass, days later
 *     and not for every URL. Bing is patchier. Most other crawlers — including
 *     the ones behind link previews on Slack, iMessage, WhatsApp and several
 *     social networks — do not execute scripts at all. Those see index.html's
 *     one generic <title> and <meta name="description"> for every URL on the
 *     site. A shared link to a specific painting previews as the site, not as
 *     the painting.
 *   - Status codes. On GitHub Pages a deep link is answered by 404.html with a
 *     404 status even though the page renders correctly. Crawlers honour the
 *     status, not the pixels.
 *
 * THE ONLY REAL FIX is server-rendered HTML, or a prerender step that writes a
 * static file per route with the right <title>, description, og:image and
 * JSON-LD baked in. That is a genuine build step and this project deliberately
 * has none. If SEO ever matters commercially, that is the trade to revisit, and
 * README.md says so too.
 * =============================================================================
 */

import { readFile, writeFile, stat } from 'node:fs/promises';
import { existsSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

/* A placeholder that is obviously a placeholder. If it ends up in a deployed
   sitemap.xml, the URLs point nowhere and someone notices immediately — which is
   a great deal better than a plausible-looking wrong domain. */
const PLACEHOLDER_BASE = 'https://saksham.example';

/* ---------------------------------------------------------------------------
   Arguments
   -------------------------------------------------------------------------- */
function parseArgs(argv) {
  const a = { base: null, check: false, out: ROOT, images: true, quiet: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--base' || arg === '-b') a.base = argv[++i];
    else if (arg === '--out' || arg === '-o') a.out = path.resolve(process.cwd(), argv[++i]);
    else if (arg === '--check') a.check = true;
    else if (arg === '--no-images') a.images = false;
    else if (arg === '--quiet' || arg === '-q') a.quiet = true;
    else if (arg === '--help' || arg === '-h') { usage(); process.exit(0); }
    else { console.error(`Unknown argument: ${arg}`); usage(); process.exit(1); }
  }
  return a;
}

function usage() {
  console.log(`
  node tools/sitemap.mjs [options]

    --base <url>   absolute origin for every URL, e.g. https://saksham.art
                   falls back to $SITE_URL, then to the Sitemap: line in
                   robots.txt, then to ${PLACEHOLDER_BASE}
    --out <dir>    where to write sitemap.xml (default: the repository root)
    --check        validate and report; write nothing; non-zero exit on a problem
    --no-images    omit the <image:image> entries
    --quiet        print only problems
`);
}

const args = parseArgs(process.argv.slice(2));

/* ---------------------------------------------------------------------------
   Output helpers
   -------------------------------------------------------------------------- */
const problems = [];
const notes = [];
const say = (msg) => { if (!args.quiet) console.log(msg); };
const problem = (msg) => { problems.push(msg); };
const note = (msg) => { notes.push(msg); };

const dim = (s) => `\x1b[2m${s}\x1b[0m`;
const bold = (s) => `\x1b[1m${s}\x1b[0m`;

/**
 * XML text escaping.
 *
 * & and < are mandatory; > is escaped because a lone ">" in text is legal but
 * confuses enough downstream tools to be worth avoiding. Quotes are escaped so
 * the same function is safe inside an attribute.
 */
function xml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/* ---------------------------------------------------------------------------
   The base URL
   -------------------------------------------------------------------------- */

/** The Sitemap: directive in robots.txt, if it is an absolute URL. */
function baseFromRobots(robotsText) {
  if (!robotsText) return null;
  const line = /^\s*Sitemap:\s*(\S+)\s*$/im.exec(robotsText);
  if (!line) return null;
  try {
    const url = new URL(line[1]);
    return url.origin;
  } catch {
    return null; // relative — reported separately by checkRobots()
  }
}

function resolveBase(robotsText) {
  const candidates = [
    [args.base, '--base'],
    [process.env.SITE_URL, '$SITE_URL'],
    [baseFromRobots(robotsText), 'robots.txt'],
  ];
  for (const [value, source] of candidates) {
    if (!value) continue;
    try {
      const url = new URL(value);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        problem(`${source} gave "${value}", which is not an http(s) URL.`);
        continue;
      }
      // Keep any subdirectory (GitHub Pages project sites live under /repo/).
      const prefix = url.pathname.replace(/\/+$/, '');
      return { origin: url.origin, prefix, source, placeholder: false };
    } catch {
      problem(`${source} gave "${value}", which is not a URL.`);
    }
  }
  return { origin: PLACEHOLDER_BASE, prefix: '', source: 'placeholder', placeholder: true };
}

/* ---------------------------------------------------------------------------
   Freshness

   A sitemap's <lastmod> is a promise about the content, so it is derived from
   the files the content actually comes from rather than from "now". Running the
   generator twice must not tell every crawler that the whole site changed.
   -------------------------------------------------------------------------- */
function mtimeOf(relative) {
  const file = path.join(ROOT, relative);
  if (!existsSync(file)) return null;
  try { return statSync(file).mtime; } catch { return null; }
}

function newest(...dates) {
  const valid = dates.filter(Boolean);
  if (!valid.length) return new Date();
  return valid.reduce((a, b) => (a > b ? a : b));
}

const isoDay = (date) => date.toISOString().slice(0, 10);

/* ---------------------------------------------------------------------------
   The route table

   Every public route, with the reasoning for its priority. Priorities are only
   relative weights within one sitemap; they say "spend your crawl budget here
   first", nothing more.

   DELIBERATELY ABSENT, and why:

     /collection/      the visitor's own basket. It lives in their browser and
                       is different for every person; there is nothing at that
                       URL to index.
     /consignment/     checkout. Same reason, and no shop wants a crawler
                       walking a payment flow.
     /accession/:ref/  a certificate for one order, addressed by a code printed
                       on it. Listing those would publish order references.

   None of these carries a noindex tag today, because a static shell cannot vary
   its meta per route before JavaScript runs. Leaving them out of the sitemap is
   the honest half-measure available here; see the header for the rest.
   -------------------------------------------------------------------------- */
const STATIC_ROUTES = [
  { url: '/', priority: 1.0, changefreq: 'weekly', source: 'scripts/routes/entrance.js' },
  { url: '/works/', priority: 0.9, changefreq: 'weekly', source: 'scripts/routes/works.js' },
  { url: '/catalogue/', priority: 0.9, changefreq: 'weekly', source: 'scripts/routes/catalogue.js' },
  { url: '/commissions/', priority: 0.7, changefreq: 'monthly', source: 'scripts/routes/commissions.js' },
  { url: '/commissions/brief/', priority: 0.5, changefreq: 'monthly', source: 'scripts/routes/brief.js' },
  { url: '/saksham/', priority: 0.6, changefreq: 'monthly', source: 'scripts/routes/artist.js' },
  { url: '/licences/', priority: 0.5, changefreq: 'monthly', source: 'scripts/routes/licences.js' },
  { url: '/proof/', priority: 0.4, changefreq: 'yearly', source: 'scripts/routes/proof.js' },
  { url: '/provenance/', priority: 0.3, changefreq: 'yearly', source: 'scripts/routes/provenance.js' },
  { url: '/colophon/', priority: 0.3, changefreq: 'yearly', source: 'scripts/routes/colophon.js' },
  { url: '/shipping/', priority: 0.3, changefreq: 'yearly', source: 'scripts/routes/legal.js' },
  { url: '/terms/', priority: 0.2, changefreq: 'yearly', source: 'scripts/routes/legal.js' },
  { url: '/privacy/', priority: 0.2, changefreq: 'yearly', source: 'scripts/routes/legal.js' },
];

/* ---------------------------------------------------------------------------
   Build
   -------------------------------------------------------------------------- */

async function readIfPresent(relative) {
  const file = path.join(ROOT, relative);
  if (!existsSync(file)) return null;
  try { return await readFile(file, 'utf8'); } catch { return null; }
}

async function loadCatalogue() {
  const file = path.join(ROOT, 'data/catalogue.js');
  if (!existsSync(file)) {
    problem('data/catalogue.js does not exist. Run: node tools/catalogue.mjs');
    return null;
  }
  try {
    // A cache-busting query, so a long-running process re-reads a rebuilt file.
    return await import(`${pathToFileURL(file).href}?t=${Date.now()}`);
  } catch (err) {
    problem(`data/catalogue.js could not be imported: ${err.message}`);
    return null;
  }
}

/**
 * The largest derivative of a work that is actually on disk.
 *
 * "Actually on disk" matters: the catalogue is generated and can describe images
 * the renderer has not produced yet. Listing a URL that 404s in an image sitemap
 * is worse than listing nothing.
 *
 * Masters and full-resolution JPEGs are never offered — they are tens of
 * megabytes, robots.txt disallows them, and the service worker refuses to cache
 * them for the same reason.
 */
function largestExistingDerivative(work) {
  const formats = work?.images?.formats;
  if (!formats) return null;

  // JPEG first: universally decodable by crawlers, unlike AVIF.
  for (const key of ['jpeg', 'webp', 'avif']) {
    const list = formats[key];
    if (!Array.isArray(list) || !list.length) continue;
    const sorted = [...list].sort((a, b) => (b.width || 0) - (a.width || 0));
    for (const entry of sorted) {
      if (!entry?.file) continue;
      if (/-master\.png$|-full\.jpg$/i.test(entry.file)) continue;
      const relative = path.posix.join('assets/artwork', entry.file.replace(/\\/g, '/'));
      if (existsSync(path.join(ROOT, relative))) return `/${relative}`;
    }
  }
  return null;
}

function urlEntry({ loc, lastmod, changefreq, priority, image, title }) {
  const lines = [`  <url>`, `    <loc>${xml(loc)}</loc>`];
  if (lastmod) lines.push(`    <lastmod>${lastmod}</lastmod>`);
  if (changefreq) lines.push(`    <changefreq>${changefreq}</changefreq>`);
  lines.push(`    <priority>${priority.toFixed(1)}</priority>`);
  if (image) {
    // Only <image:loc>. The other members of the image extension — caption,
    // title, geo_location, license — were dropped by Google in 2022 and are
    // ignored by everyone else, so emitting them would be decoration.
    lines.push(`    <image:image>`);
    lines.push(`      <image:loc>${xml(image)}</image:loc>`);
    lines.push(`    </image:image>`);
  }
  if (title) lines.push(`    <!-- ${xml(title).replace(/--+/g, '-')} -->`);
  lines.push(`  </url>`);
  return lines.join('\n');
}

async function build() {
  const robotsText = await readIfPresent('robots.txt');
  const base = resolveBase(robotsText);
  const origin = base.origin + base.prefix;

  const catalogue = await loadCatalogue();
  if (!catalogue) return { ok: false };

  const works = catalogue.works || [];
  const rooms = catalogue.rooms || [];

  if (catalogue.catalogue?.fixture) {
    note('The catalogue is still FIXTURE data. Slugs and therefore URLs will change '
      + 'when it is regenerated from real work — regenerate the sitemap at the same time.');
  }

  const contentDate = newest(mtimeOf('data/catalogue.js'), mtimeOf('content/works.json'));
  const entries = [];

  for (const route of STATIC_ROUTES) {
    const routeDate = newest(mtimeOf(route.source), contentDate);
    entries.push(urlEntry({
      loc: `${origin}${route.url}`,
      lastmod: isoDay(routeDate),
      changefreq: route.changefreq,
      priority: route.priority,
    }));
  }

  // Rooms: a series hung together. Above the individual bench pages, below the
  // two indexes, because a room is how most people arrive at a work.
  for (const room of rooms) {
    if (!room?.slug) continue;
    entries.push(urlEntry({
      loc: `${origin}/rooms/${encodeURIComponent(room.slug)}/`,
      lastmod: isoDay(contentDate),
      changefreq: 'monthly',
      priority: 0.7,
      title: room.name,
    }));
  }

  // The works themselves, and their print benches.
  let withImage = 0;
  for (const work of works) {
    if (!work?.slug) continue;
    const image = args.images ? largestExistingDerivative(work) : null;
    if (image) withImage++;

    entries.push(urlEntry({
      loc: `${origin}/works/${encodeURIComponent(work.slug)}/`,
      lastmod: isoDay(contentDate),
      changefreq: 'monthly',
      priority: 0.8,
      image: image ? `${origin}${image}` : null,
      title: work.title,
    }));

    // The Download Studio / print bench for that work. Real, linkable, and
    // lower priority: it is a configurator, not a page anyone should land on
    // from a search.
    entries.push(urlEntry({
      loc: `${origin}/works/${encodeURIComponent(work.slug)}/print/`,
      lastmod: isoDay(contentDate),
      changefreq: 'monthly',
      priority: 0.4,
    }));
  }

  if (args.images && works.length && withImage === 0) {
    note('No image entries: none of the derivatives named in the catalogue exist on disk yet. '
      + 'Run "node tools/artgen/render.js" then "node tools/catalogue.mjs".');
  } else if (args.images && withImage < works.length) {
    note(`${works.length - withImage} of ${works.length} works have no derivative on disk and so carry no image entry.`);
  }

  // The published limits, worth failing loudly on rather than shipping a file
  // no search engine will read.
  if (entries.length > 50000) {
    problem(`${entries.length} URLs exceeds the 50,000 limit for a single sitemap. Split it into a sitemap index.`);
  }

  const generated = new Date().toISOString();
  const doc = `<?xml version="1.0" encoding="UTF-8"?>
<!--
  Generated by tools/sitemap.mjs on ${generated}. Do not edit by hand.
  Regenerate with: node tools/sitemap.mjs --base ${origin || 'https://your-domain'}

  This site renders in the browser. A crawler that does not execute JavaScript
  sees the same generic title and description at every URL below. The sitemap
  makes the URLs discoverable; it cannot make their content visible. See the
  header of tools/sitemap.mjs for what would.
-->
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${entries.join('\n')}
</urlset>
`;

  return {
    ok: true,
    doc,
    base,
    origin,
    counts: {
      total: entries.length,
      static: STATIC_ROUTES.length,
      rooms: rooms.length,
      works: works.length,
      benches: works.length,
      images: withImage,
    },
    robotsText,
  };
}

/* ---------------------------------------------------------------------------
   robots.txt

   Not rewritten — robots.txt is authored, and a generator that silently edits a
   hand-written policy file is a generator nobody trusts. It is CHECKED, and the
   exact line to paste is printed when something is wrong.
   -------------------------------------------------------------------------- */

/**
 * Turn one robots.txt path pattern into a regular expression.
 *
 * The original 1994 standard had no wildcards at all; `*` and `$` are the two
 * extensions every major crawler now implements, and they are the two used in
 * this project's robots.txt to exclude the masters.
 */
function robotsPatternToRegExp(pattern) {
  let source = '';
  for (const char of pattern) {
    if (char === '*') source += '.*';
    else if (char === '$') source += '$';
    else source += char.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + source);
}

/** The rules that apply to `User-agent: *`. */
function wildcardGroup(text) {
  const rules = [];
  let inGroup = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const match = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!match) continue;
    const field = match[1].toLowerCase();
    const value = match[2].trim();

    if (field === 'user-agent') {
      inGroup = value === '*';
      continue;
    }
    if (!inGroup) continue;
    if (field === 'disallow' || field === 'allow') {
      if (value) rules.push({ type: field, pattern: value, test: robotsPatternToRegExp(value) });
    }
  }
  return rules;
}

/**
 * Does the wildcard group block this path?
 *
 * Longest-match-wins, with Allow beating Disallow on a tie, which is what
 * Google and Bing both implement.
 */
function blocked(rules, pathname) {
  let best = null;
  for (const rule of rules) {
    if (!rule.test.test(pathname)) continue;
    if (!best || rule.pattern.length > best.pattern.length
      || (rule.pattern.length === best.pattern.length && rule.type === 'allow')) {
      best = rule;
    }
  }
  return best && best.type === 'disallow' ? best : null;
}

function checkRobots(robotsText, origin, doc) {
  if (robotsText === null) {
    problem('robots.txt does not exist. Crawlers will assume everything is allowed, '
      + 'including the multi-megabyte masters. Add one.');
    return;
  }

  if (!/^\s*User-agent\s*:/im.test(robotsText)) {
    problem('robots.txt has no User-agent line, so none of its rules apply to anyone.');
  }

  const sitemapUrl = `${origin}/sitemap.xml`;
  const sitemapLine = /^\s*Sitemap:\s*(\S+)/im.exec(robotsText);
  if (!sitemapLine) {
    problem(`robots.txt has no Sitemap: line. Add:\n      Sitemap: ${sitemapUrl}`);
  } else {
    let absolute = null;
    try { absolute = new URL(sitemapLine[1]); } catch { /* relative */ }
    if (!absolute) {
      problem(`robots.txt says "Sitemap: ${sitemapLine[1]}". The sitemaps protocol requires an `
        + `absolute URL there; a relative path is ignored by every crawler. Replace it with:\n`
        + `      Sitemap: ${sitemapUrl}`);
    } else if (absolute.href !== sitemapUrl) {
      note(`robots.txt points at ${absolute.href}; this run generated URLs for ${origin}. `
        + 'That is fine if the deploy origin differs from --base, and a mistake otherwise.');
    }
  }

  // Would robots.txt block anything this sitemap advertises? Listing a URL in a
  // sitemap and disallowing it in robots.txt is a contradiction, and it is
  // reported as a warning in Search Console rather than silently ignored.
  const rules = wildcardGroup(robotsText);
  const locs = [...doc.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  const imageLocs = [...doc.matchAll(/<image:loc>([^<]+)<\/image:loc>/g)].map((m) => m[1]);
  const conflicts = [];

  for (const loc of [...locs, ...imageLocs]) {
    let pathname;
    try { pathname = new URL(loc).pathname; } catch { continue; }
    const rule = blocked(rules, pathname);
    if (rule) conflicts.push(`${pathname}  (Disallow: ${rule.pattern})`);
  }

  if (conflicts.length) {
    problem(`robots.txt disallows ${conflicts.length} URL(s) that this sitemap lists:\n      `
      + conflicts.slice(0, 8).join('\n      ')
      + (conflicts.length > 8 ? `\n      ...and ${conflicts.length - 8} more` : ''));
  }

  // A positive check on the rule that actually matters here.
  const masterBlocked = blocked(rules, '/assets/artwork/drift-1/drift-1-master.png');
  const fullBlocked = blocked(rules, '/assets/artwork/drift-1/drift-1-full.jpg');
  if (!masterBlocked || !fullBlocked) {
    problem('robots.txt does not disallow the archival masters and full-resolution JPEGs. '
      + 'They are 30-60MB each and there is no reason for a crawler to fetch one. Add:\n'
      + '      Disallow: /assets/artwork/*-master.png\n'
      + '      Disallow: /assets/artwork/*-full.jpg');
  }
}

/* ---------------------------------------------------------------------------
   Run
   -------------------------------------------------------------------------- */

const result = await build();

if (!result.ok) {
  for (const p of problems) console.error(`  \x1b[31m✕\x1b[0m ${p}`);
  process.exit(1);
}

checkRobots(result.robotsText, result.origin, result.doc);

if (result.base.placeholder) {
  problem(`No origin was given, so every URL points at ${PLACEHOLDER_BASE}, which does not exist.\n`
    + '      Re-run with the real one:  node tools/sitemap.mjs --base https://your-domain');
}

const outFile = path.join(args.out, 'sitemap.xml');

if (!args.check) {
  await writeFile(outFile, result.doc, 'utf8');
}

if (!args.quiet) {
  const { counts } = result;
  console.log('');
  console.log(`  ${bold('sitemap')}  ${args.check ? dim('(check only, nothing written)') : path.relative(ROOT, outFile) || 'sitemap.xml'}`);
  console.log(`  origin    ${result.origin}  ${dim(`from ${result.base.source}`)}`);
  console.log('');
  console.log(`  ${String(counts.total).padStart(4)} URLs`);
  console.log(dim(`       ${String(counts.static).padStart(4)} static routes`));
  console.log(dim(`       ${String(counts.rooms).padStart(4)} rooms`));
  console.log(dim(`       ${String(counts.works).padStart(4)} works`));
  console.log(dim(`       ${String(counts.benches).padStart(4)} print benches`));
  console.log(dim(`       ${String(counts.images).padStart(4)} with an image on disk`));
  console.log('');
  console.log(dim('  Not listed, on purpose: /collection/, /consignment/, /accession/:ref/'));
  console.log('');
}

for (const n of notes) console.log(`  \x1b[33m!\x1b[0m ${n}`);
for (const p of problems) console.error(`  \x1b[31m✕\x1b[0m ${p}`);

if (!args.quiet && !problems.length && !notes.length) {
  console.log('  \x1b[32m✓\x1b[0m robots.txt agrees with the sitemap.\n');
} else {
  console.log('');
}

// --check is for CI: it fails on a problem. A normal run writes the file anyway,
// because a sitemap with a placeholder origin is still useful to look at, and
// refusing to write would only mean nobody ever sees the warning above.
if (args.check && problems.length) process.exit(1);
