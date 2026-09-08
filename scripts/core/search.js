/**
 * The registrar's index — local search over the catalogue and the site.
 *
 * No dependency, no index server, no fuzzy toy. Twenty works and fifteen pages
 * is a small enough corpus that a linear scan over a pre-normalised index is
 * both instant and completely predictable, and predictability is the point: a
 * registrar looking up "drift 3" wants row three of Drift, not the seventh-best
 * trigram cosine.
 *
 * =============================================================================
 * WHAT IS INDEXED
 * =============================================================================
 *   works    title, series, medium, year, colour names, room, statement, slug
 *   rooms    name, the series statement, the slugs of the works hung there
 *   pages    the site's own routes, so the index is navigation as well as search
 *
 * Colour is indexed by NAME, derived from the hex in the catalogue palette
 * rather than from the hue/chroma figures beside it — those are authored
 * metadata and can drift from the actual pixel, and a buyer typing "rust" is
 * describing what they can see.
 *
 * =============================================================================
 * THE RANKING, IN FULL
 * =============================================================================
 * The query is normalised (lower-cased, diacritics folded, punctuation reduced
 * to spaces) and split into tokens. EVERY token must match something, or the
 * entry is rejected: that is AND semantics, so "drift 2023" narrows rather than
 * broadens. This is the single most useful property for a price list.
 *
 * A token scores against each field as
 *
 *     fieldWeight × matchQuality
 *
 * and the token takes its BEST field. The entry's score is the sum over tokens,
 * multiplied by a small per-kind factor.
 *
 *   FIELD WEIGHTS       title 10 · slug 8 · series 7 · room 6 · year 5
 *                       colour 4 · medium 3 · statement 1.5
 *
 *   MATCH QUALITY       1.00  the whole field is exactly the token
 *                       0.92  a word in the field is exactly the token
 *                       0.78  a word in the field starts with the token
 *                       0.50  a word in the field contains the token
 *                       0.30  the token matches the field's initials
 *                       0     no match — rejects the entry
 *
 *   KIND FACTOR         page 1.10 · work 1.00 · room 0.95
 *
 *   SHORT TOKENS        a token of one or two characters is only allowed to
 *                       match title, slug, series, room and year — the fields
 *                       that are visible on the result row. See MIN_TOKEN_LENGTH.
 *
 * So a title match always beats a medium match, an exact word always beats a
 * prefix, and a page (which is a destination, not a result) edges ahead of a
 * work at equal strength because someone typing "price" wants the price list.
 *
 * Ties break on the entry's build order, which is stable, so the same query
 * always produces the same order. Nothing here is random and nothing decays.
 */

import { works as ALL_WORKS, rooms as ALL_ROOMS } from '../../data/catalogue.js';
import { escapeHtml, raw } from '../lib/store.js';
import { pricePrint, licencePresets } from '../lib/pricing.js';

// ---------------------------------------------------------------------------
// Normalisation
// ---------------------------------------------------------------------------

/**
 * Fold a string to its comparable form: lower case, diacritics removed,
 * anything that is not a letter or a digit reduced to a single space.
 *
 * "Jali no. 4" and "jali 4" must be the same query, and "Bloom—2" must not
 * become one word because of an em dash.
 */
export function normalise(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Split a query into search tokens. Empty query yields an empty list. */
export function tokenize(value) {
  const n = normalise(value);
  return n ? n.split(' ') : [];
}

// ---------------------------------------------------------------------------
// Colour names
// ---------------------------------------------------------------------------

/** #rrggbb (or #rgb) to {h, s, l}, h in degrees, s and l in 0..1. */
export function hexToHsl(hex) {
  const clean = String(hex || '').replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return { h, s, l };
}

/**
 * Hue bands, named the way a painter or a buyer names them rather than the way
 * a colour picker does. Each band carries every word someone might reasonably
 * type for it, because the index has to answer "terracotta" and "rust" and
 * "burnt orange" with the same works.
 */
const HUE_BANDS = [
  { to: 14, names: ['red', 'crimson', 'scarlet'] },
  { to: 32, names: ['rust', 'terracotta', 'burnt orange', 'sienna', 'orange'] },
  { to: 48, names: ['ochre', 'amber', 'orange'] },
  { to: 66, names: ['gold', 'mustard', 'yellow'] },
  { to: 100, names: ['olive', 'moss', 'green'] },
  { to: 160, names: ['green', 'verdigris'] },
  { to: 195, names: ['teal', 'green', 'blue'] },
  { to: 235, names: ['blue', 'slate blue', 'steel'] },
  { to: 265, names: ['indigo', 'blue'] },
  { to: 295, names: ['violet', 'purple'] },
  { to: 330, names: ['magenta', 'plum', 'purple'] },
  { to: 360, names: ['rose', 'pink', 'red'] },
];

/** The achromatic ladder, by lightness. */
const GREY_STEPS = [
  { to: 0.14, names: ['black', 'ink'] },
  { to: 0.3, names: ['charcoal', 'ink', 'grey'] },
  { to: 0.46, names: ['graphite', 'slate', 'grey'] },
  { to: 0.62, names: ['grey', 'ash'] },
  { to: 0.78, names: ['grey', 'stone', 'pale grey'] },
  { to: 0.9, names: ['bone', 'chalk', 'off white'] },
  { to: 1.01, names: ['white', 'chalk'] },
];

/**
 * Name a colour from its hex. Returns several words, most specific first — the
 * index wants breadth here, since a name is only ever an approximation and the
 * cost of an extra synonym is a few bytes.
 */
export function colourNames(hex) {
  const hsl = hexToHsl(hex);
  if (!hsl) return [];
  const greys = () => (GREY_STEPS.find((g) => hsl.l < g.to) || GREY_STEPS[GREY_STEPS.length - 1]).names;

  if (hsl.s < 0.12) return greys().slice();

  const band = HUE_BANDS.find((b) => hsl.h < b.to) || HUE_BANDS[HUE_BANDS.length - 1];
  const names = band.names.slice();
  if (hsl.l < 0.28) names.push(`deep ${names[0]}`, 'dark');
  else if (hsl.l > 0.78) names.push(`pale ${names[0]}`, 'light');

  // A colour that is nearly black or nearly white still reads as black or white
  // to the eye whatever its residual hue. #1a1f24 is technically a deep blue and
  // is unmistakably charcoal on the wall, so it answers to both.
  if (hsl.s < 0.34 && (hsl.l < 0.2 || hsl.l > 0.88)) {
    for (const g of greys()) if (!names.includes(g)) names.push(g);
  }
  return names;
}

/** The names for a work's palette, heaviest colours first, de-duplicated. */
export function paletteNames(palette, take = 3) {
  const out = [];
  const entries = Array.isArray(palette) ? palette.slice(0, take) : [];
  for (const p of entries) {
    for (const n of colourNames(p?.hex)) if (!out.includes(n)) out.push(n);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Prices carried on the index
// ---------------------------------------------------------------------------

/**
 * The smallest print the studio offers, on the long edge, in inches. The price
 * list and the index both quote "prints from" at this size, so they must agree,
 * which is why the figure lives here rather than in either of them.
 */
export const PRINT_FROM_LONG_EDGE_IN = 12;

/** The material a "from" price is quoted on: the archival standard, unframed. */
export const PRINT_FROM_MATERIAL = 'giclee';

/**
 * Print dimensions in inches for a work, at a given long edge, preserving the
 * work's own proportion. A print of a tall work is tall.
 */
export function printInchesFor(work, longEdgeInches = PRINT_FROM_LONG_EDGE_IN) {
  const w = work?.dimensionsCm?.width || 1;
  const h = work?.dimensionsCm?.height || 1;
  const aspect = w / h;
  const width = aspect >= 1 ? longEdgeInches : longEdgeInches * aspect;
  const height = aspect >= 1 ? longEdgeInches / aspect : longEdgeInches;
  return { width: Number(width.toFixed(2)), height: Number(height.toFixed(2)) };
}

/**
 * The whole price ladder for one work: original, edition print, digital licence.
 *
 * This lives in the index module because the index and the price list must
 * quote identical figures — a "from" price that differs between the Cmd-K
 * results and the catalogue row would be the single most damaging bug on a site
 * whose promise is that the price is never hidden.
 *
 * Every amount is integer minor units in the base currency. Conversion and
 * formatting are the caller's job.
 */
export function workPriceLadder(work) {
  const edition = work?.edition || { size: null, sold: 0 };
  const original = {
    available: Boolean(work?.original?.available),
    minor: work?.original?.available ? work.original.minor : null,
    acquiredYear: work?.original?.acquiredYear ?? null,
  };

  let print = { minor: null, soldOut: false, material: PRINT_FROM_MATERIAL, inches: null, error: null };
  try {
    const inches = printInchesFor(work, PRINT_FROM_LONG_EDGE_IN);
    const p = pricePrint({
      widthInches: inches.width,
      heightInches: inches.height,
      material: PRINT_FROM_MATERIAL,
      frame: 'none',
      mount: 'none',
      sold: edition.sold ?? 0,
      editionSize: edition.size ?? null,
    });
    print = { minor: p.minor, soldOut: Boolean(p.soldOut), material: PRINT_FROM_MATERIAL, inches, error: null };
  } catch (err) {
    print.error = err.message;
  }

  let licence = { minor: null, preset: null, tier: 'personal' };
  try {
    const presets = licencePresets(work.pixels.width, work.pixels.height, 'personal');
    const first = presets[0];
    if (first) licence = { minor: first.minor, preset: first, tier: 'personal' };
  } catch { /* a work with no pixel dimensions simply has no licence to sell */ }

  return { original, print, licence, edition };
}

// ---------------------------------------------------------------------------
// The site's own routes
// ---------------------------------------------------------------------------

/**
 * Every destination on the site that is not a work or a room.
 *
 * Kept here, by hand, rather than derived from the router: the router's route
 * objects are owned by fifteen different modules and half of them are titled by
 * a function of the URL parameters. A hand-written list of the pages a visitor
 * would actually navigate to is shorter, more accurate, and can carry the
 * search words that do not appear in the page title — "checkout" for
 * Consignment, "certificate" for Provenance.
 */
export const SITE_ROUTES = [
  { slug: 'entrance', title: 'Entrance', href: '/', subtitle: 'The front of the museum.', words: 'home front door start' },
  { slug: 'works', title: 'Walk the wall', href: '/works/', subtitle: 'Every work at true scale, on one line.', words: 'corridor gallery browse hang all works' },
  { slug: 'catalogue', title: 'Price list', href: '/catalogue/', subtitle: 'The whole catalogue as a table, every price at rest.', words: 'catalogue prices cost table registrar list' },
  { slug: 'commissions', title: 'Commissions', href: '/commissions/', subtitle: 'How a commissioned work is made, and what it costs.', words: 'commission bespoke custom private' },
  { slug: 'brief', title: 'Commission brief', href: '/commissions/brief/', subtitle: 'Describe a commission and see the estimate.', words: 'commission brief estimate enquiry request' },
  { slug: 'collection', title: 'Your collection', href: '/collection/', subtitle: 'What you have set aside.', words: 'cart basket bag saved' },
  { slug: 'consignment', title: 'Consignment', href: '/consignment/', subtitle: 'Checkout. No motion, no atmosphere, maximum contrast.', words: 'checkout pay payment buy order shipping' },
  { slug: 'artist', title: 'Saksham', href: '/saksham/', subtitle: 'The artist, the studio, the method.', words: 'artist about biography studio saksham' },
  { slug: 'licences', title: 'Licences', href: '/licences/', subtitle: 'What each digital licence permits, in plain terms.', words: 'licence license rights usage commercial editorial download' },
  { slug: 'provenance', title: 'Provenance lookup', href: '/provenance/', subtitle: 'Check a certificate against its accession number.', words: 'provenance certificate authenticity verify accession' },
  { slug: 'proof', title: 'Proof', href: '/proof/', subtitle: 'The resampling engine, measured against a naive one.', words: 'proof quality resample test evidence' },
  { slug: 'colophon', title: 'Colophon', href: '/colophon/', subtitle: 'How the site is built, and what it does not do.', words: 'colophon credits build technology privacy' },
  { slug: 'shipping', title: 'Shipping and returns', href: '/shipping/', subtitle: 'Crating, zones, timings, returns.', words: 'shipping delivery returns crate post freight' },
  { slug: 'terms', title: 'Terms', href: '/terms/', subtitle: 'Terms of sale.', words: 'terms conditions sale legal' },
  { slug: 'privacy', title: 'Privacy', href: '/privacy/', subtitle: 'What is stored, which is almost nothing.', words: 'privacy data cookies storage' },
];

// ---------------------------------------------------------------------------
// Building the index
// ---------------------------------------------------------------------------

const FIELD_WEIGHTS = {
  title: 10,
  slug: 8,
  series: 7,
  room: 6,
  year: 5,
  colour: 4,
  medium: 3,
  statement: 1.5,
};

const KIND_FACTOR = { page: 1.1, work: 1, room: 0.95 };

/**
 * The shortest token that may match a descriptive field.
 *
 * Without this, typing "dr" returns four Bloom works, because the word "dries"
 * appears in their statement. The match is real and the ranking puts them last,
 * but the row shows no highlight and no reason, and a result you cannot explain
 * is worse than no result. So one and two-character tokens are restricted to the
 * fields a person is deliberately typing into — title, slug, series, room, year —
 * all of which are visible on the row.
 */
const MIN_TOKEN_LENGTH = { colour: 3, medium: 3, statement: 3 };

/** Pre-normalise one field into the shape the scorer needs. */
function field(value) {
  const whole = normalise(value);
  return { whole, words: whole ? whole.split(' ') : [], initials: whole ? whole.split(' ').map((w) => w[0]).join('') : '' };
}

function makeEntry(base, fields, order) {
  const built = {};
  for (const key of Object.keys(FIELD_WEIGHTS)) built[key] = field(fields[key] ?? '');
  return { ...base, order, fields: built };
}

/**
 * Build the full index. Pure: it reads the catalogue module and nothing else,
 * so it is safe to call during prerendering.
 */
export function buildEntries({ includeRoutes = true, includeRooms = true } = {}) {
  const entries = [];
  let order = 0;

  for (const work of ALL_WORKS) {
    const ladder = workPriceLadder(work);
    const roomNames = (work.rooms || [])
      .map((slug) => ALL_ROOMS.find((r) => r.slug === slug)?.name || slug)
      .join(' ');
    const colours = paletteNames(work.palette).join(' ');
    entries.push(makeEntry({
      id: `work:${work.slug}`,
      kind: 'work',
      slug: work.slug,
      title: work.title,
      href: `/works/${work.slug}/`,
      benchHref: `/works/${work.slug}/print/`,
      subtitle: `${work.seriesName} · ${work.year} · ${work.dimensionsCm.width} × ${work.dimensionsCm.height} cm`,
      work,
      ladder,
    }, {
      title: work.title,
      slug: work.slug,
      series: work.seriesName,
      room: roomNames,
      year: String(work.year),
      colour: colours,
      medium: work.medium,
      statement: [work.statement, work.note].filter(Boolean).join(' '),
    }, order++));
  }

  if (includeRooms) {
    for (const room of ALL_ROOMS) {
      const inRoom = ALL_WORKS.filter((w) => (w.rooms || []).includes(room.slug));
      entries.push(makeEntry({
        id: `room:${room.slug}`,
        kind: 'room',
        slug: room.slug,
        title: room.name,
        href: `/rooms/${room.slug}/`,
        subtitle: `Room · ${inRoom.length} work${inRoom.length === 1 ? '' : 's'}`,
        room,
        works: inRoom,
      }, {
        title: room.name,
        slug: room.slug,
        series: room.name,
        room: room.name,
        year: '',
        colour: paletteNames(inRoom[0]?.palette).join(' '),
        medium: inRoom[0]?.medium ?? '',
        statement: [room.note, room.scaleNote].filter(Boolean).join(' '),
      }, order++));
    }
  }

  if (includeRoutes) {
    for (const route of SITE_ROUTES) {
      entries.push(makeEntry({
        id: `page:${route.slug}`,
        kind: 'page',
        slug: route.slug,
        title: route.title,
        href: route.href,
        subtitle: route.subtitle,
      }, {
        title: route.title,
        slug: route.slug,
        series: '',
        room: '',
        year: '',
        colour: '',
        medium: '',
        statement: `${route.subtitle} ${route.words}`,
      }, order++));
    }
  }

  return entries;
}

let cached = null;
/** The default index, built once per page load. */
export function indexEntries() {
  if (!cached) cached = buildEntries();
  return cached;
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

/** How well one token matches one pre-normalised field. See the header. */
export function matchQuality(token, f) {
  if (!f || !f.whole) return 0;
  if (f.whole === token) return 1;
  let best = 0;
  for (const word of f.words) {
    if (word === token) return 0.92;
    if (word.startsWith(token)) { best = Math.max(best, 0.78); continue; }
    if (token.length >= 3 && word.includes(token)) best = Math.max(best, 0.5);
  }
  if (best === 0 && token.length >= 2 && f.initials.startsWith(token)) best = 0.3;
  return best;
}

/**
 * Search the index.
 *
 * @param {string} query
 * @param {object} [opts]
 * @param {Array}  [opts.entries]  defaults to the whole catalogue index
 * @param {number} [opts.limit]
 * @param {string[]} [opts.kinds]  restrict to 'work' | 'room' | 'page'
 * @param {boolean} [opts.emptyReturnsAll] an empty query lists everything in
 *        build order rather than returning nothing. The index opens on an empty
 *        query, and an empty index would be useless.
 * @returns {Array<{entry:object, score:number, tokens:string[]}>}
 */
export function search(query, { entries = indexEntries(), limit = 0, kinds = null, emptyReturnsAll = true } = {}) {
  const tokens = tokenize(query);
  const pool = kinds ? entries.filter((e) => kinds.includes(e.kind)) : entries;

  if (tokens.length === 0) {
    if (!emptyReturnsAll) return [];
    const all = pool.map((entry) => ({ entry, score: 0, tokens }));
    return limit > 0 ? all.slice(0, limit) : all;
  }

  const hits = [];
  for (const entry of pool) {
    let total = 0;
    let rejected = false;
    for (const token of tokens) {
      let best = 0;
      for (const [name, weight] of Object.entries(FIELD_WEIGHTS)) {
        if (token.length < (MIN_TOKEN_LENGTH[name] || 1)) continue;
        const q = matchQuality(token, entry.fields[name]);
        if (q > 0) best = Math.max(best, weight * q);
      }
      if (best === 0) { rejected = true; break; }
      total += best;
    }
    if (rejected) continue;
    hits.push({ entry, score: total * (KIND_FACTOR[entry.kind] ?? 1), tokens });
  }

  // Stable: Array.prototype.sort is stable in every engine we target, and the
  // explicit order tiebreak makes that guarantee independent of the engine.
  hits.sort((a, b) => (b.score - a.score) || (a.entry.order - b.entry.order));
  return limit > 0 ? hits.slice(0, limit) : hits;
}

// ---------------------------------------------------------------------------
// Highlighting
// ---------------------------------------------------------------------------

const REGEX_SPECIAL = /[.*+?^${}()|[\]\\]/g;

/**
 * Mark the matched parts of a string for display.
 *
 * Matching happens on the lower-cased original rather than the fully normalised
 * form, so that the returned offsets line up with the characters actually being
 * rendered. The cost is that a token typed without an accent will not highlight
 * inside an accented word — it still MATCHES, because scoring uses the folded
 * form; it simply is not underlined. That is the right trade: a wrong offset
 * would cut a word in half.
 *
 * Returns a `raw()` value, already escaped, safe to drop into an html`` slot.
 */
export function highlight(text, tokens) {
  const source = String(text ?? '');
  if (!tokens || tokens.length === 0) return raw(escapeHtml(source));
  const usable = tokens.filter((t) => t && t.length > 0).map((t) => t.replace(REGEX_SPECIAL, '\\$&'));
  if (usable.length === 0) return raw(escapeHtml(source));

  let out = '';
  let last = 0;
  const re = new RegExp(`(${usable.join('|')})`, 'gi');
  let m;
  while ((m = re.exec(source)) !== null) {
    if (m.index === re.lastIndex) { re.lastIndex++; continue; }
    out += escapeHtml(source.slice(last, m.index));
    out += `<mark>${escapeHtml(m[0])}</mark>`;
    last = m.index + m[0].length;
  }
  out += escapeHtml(source.slice(last));
  return raw(out);
}

