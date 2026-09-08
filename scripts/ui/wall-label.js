/**
 * THE WALL LABEL.
 *
 * The most trusted commercial object in the art world, and on this site it IS
 * the storefront. There is no separate shop: the label states what the thing
 * is, how big it really is, how many exist, whether you can have it, and what
 * it costs — all of it, in the markup, before anyone touches anything.
 *
 * =============================================================================
 * PRICE AT REST
 * =============================================================================
 *
 * No figure produced by this module is behind a click, a hover, a disclosure,
 * or JavaScript. `wallLabel()` returns a complete HTML string containing the
 * full ladder — Original, Edition from, Licence from — already formatted. Every
 * enhancement in this file (currency conversion) rewrites text that was already
 * correct; nothing reveals a price that was hidden.
 *
 * =============================================================================
 * "FROM" MEANS SOMETHING
 * =============================================================================
 *
 * A "from" price that was invented is a lie with a number in it. The two here
 * are computed with the same tested functions the bench charges with:
 *
 *   Edition from   pricePrint() across every material that can make the
 *                  smallest size in PRINT_LADDER_INCHES, unframed and unmounted,
 *                  carrying the work's real edition scarcity. The cheapest
 *                  survivor wins, and the label says which one it was.
 *
 *   Licence from   priceLicence() across every PAID tier and every preset from
 *                  licencePresets(). The free watermarked preview is excluded
 *                  from the ladder and mentioned separately, because "Licence
 *                  from free" would be true and misleading at the same time.
 *
 * PRINT_LADDER_INCHES and `cheapestPrint()` are exported so that the bench
 * offers exactly the sizes the label quotes from. If the bench ever offers
 * something smaller than the ladder's first rung, this label becomes wrong —
 * import from here rather than declaring a second list.
 */

import { html, raw, escapeHtml } from '../lib/store.js';
import { announce } from '../core/dom.js';
import { formatDimensions } from '../lib/scale.js';
import {
  formatMoney, convert, CURRENCIES, BASE_CURRENCY,
  PRINT_MATERIALS, pricePrint,
  LICENCE_TIERS, licencePresets,
} from '../lib/pricing.js';

/* ---------------------------------------------------------------------------
   Deploy base path. Mirrors core/router.js's `withBase`, guarded so this module
   can also be imported by a build tool with no document. See the same note in
   ui/hang.js.
   ------------------------------------------------------------------------ */
let cachedBase = null;
function siteBase() {
  if (cachedBase !== null) return cachedBase;
  if (typeof document === 'undefined') return '';
  const tag = document.querySelector('base[href]');
  if (!tag) return (cachedBase = '');
  try {
    const p = new URL(tag.href, location.origin).pathname;
    cachedBase = p.endsWith('/') ? p.slice(0, -1) : p;
  } catch { cachedBase = ''; }
  return cachedBase;
}
const routeUrl = (path) => `${siteBase()}${path}`;

/* ---------------------------------------------------------------------------
   Money
   ------------------------------------------------------------------------ */

/**
 * Format a base-currency amount for display in the visitor's chosen currency.
 * Conversion is indicative; the checkout charges in USD and every label that
 * shows a converted figure says so.
 */
function money(minorBase, currency) {
  const code = currency && CURRENCIES[currency] ? currency : BASE_CURRENCY;
  const minor = code === BASE_CURRENCY ? minorBase : convert(minorBase, code);
  return formatMoney(minor, code);
}

/**
 * Machine-readable value for a `<data>` element: major units of the amount as
 * DISPLAYED, two decimals. A `<data>` whose value said 4200.00 beside text
 * reading "3.864 €" would be a machine-readable lie, and `applyCurrency()`
 * keeps the two in step for the same reason.
 */
const dataValue = (minorBase, currency) => {
  const code = currency && CURRENCIES[currency] ? currency : BASE_CURRENCY;
  const minor = code === BASE_CURRENCY ? minorBase : convert(minorBase, code);
  return (minor / CURRENCIES[code].minorPerMajor).toFixed(2);
};

/* ---------------------------------------------------------------------------
   The print ladder
   ------------------------------------------------------------------------ */

/**
 * The long-edge sizes offered for an edition print, in inches.
 *
 * Real paper sizes a printer actually cuts to, ascending. The first rung is
 * what "Edition from" quotes.
 */
export const PRINT_LADDER_INCHES = [12, 16, 20, 24, 30, 36, 44];

/** Print dimensions in inches for a work at a given long edge, keeping aspect. */
export function printDimensionsAt(work, longEdgeInches) {
  const w = Number(work?.dimensionsCm?.width) || 1;
  const h = Number(work?.dimensionsCm?.height) || 1;
  const aspect = w / h;
  return aspect >= 1
    ? { widthInches: longEdgeInches, heightInches: longEdgeInches / aspect }
    : { widthInches: longEdgeInches * aspect, heightInches: longEdgeInches };
}

/**
 * The genuinely cheapest edition print of this work.
 *
 * Unframed and unmounted, at the smallest rung of the ladder, across every
 * material that can produce it. Carries the work's real edition scarcity, so a
 * three-quarters-sold edition quotes the higher figure a buyer would actually
 * pay rather than the opening one.
 *
 * @returns {{soldOut:boolean, minor:number|null, material:string|null,
 *            materialName:string|null, longEdgeInches:number|null,
 *            widthInches:number, heightInches:number,
 *            editionSize:number|null, sold:number, remaining:number|null}}
 */
export function cheapestPrint(work) {
  const editionSize = work?.edition?.size ?? null;
  const sold = Number(work?.edition?.sold) || 0;

  for (const longEdge of PRINT_LADDER_INCHES) {
    const { widthInches, heightInches } = printDimensionsAt(work, longEdge);
    let best = null;

    for (const material of Object.keys(PRINT_MATERIALS)) {
      let quote;
      try {
        quote = pricePrint({
          widthInches, heightInches, material,
          frame: 'none', mount: 'none', sold, editionSize,
        });
      } catch {
        continue;   // this material cannot make this size
      }
      if (quote.soldOut) {
        return {
          soldOut: true, minor: null, material: null, materialName: null,
          longEdgeInches: longEdge, widthInches, heightInches,
          editionSize, sold, remaining: 0,
        };
      }
      if (!best || quote.minor < best.minor) best = { ...quote, material };
    }

    if (best) {
      return {
        soldOut: false,
        minor: best.minor,
        material: best.material,
        materialName: PRINT_MATERIALS[best.material].name,
        longEdgeInches: longEdge,
        widthInches: Number(widthInches.toFixed(1)),
        heightInches: Number(heightInches.toFixed(1)),
        editionSize, sold,
        remaining: editionSize == null ? null : editionSize - sold,
      };
    }
  }

  // Every material refused every rung. Possible only for an aspect ratio no
  // process can cut; the label omits the line rather than guessing.
  return {
    soldOut: false, minor: null, material: null, materialName: null,
    longEdgeInches: null, widthInches: 0, heightInches: 0,
    editionSize, sold, remaining: editionSize == null ? null : editionSize - sold,
  };
}

/** Paid tiers, cheapest multiplier first. The free preview is not a price. */
const PAID_TIERS = Object.values(LICENCE_TIERS)
  .filter((t) => t.multiplier > 0)
  .sort((a, b) => a.multiplier - b.multiplier)
  .map((t) => t.id);

/**
 * The genuinely cheapest paid licence: every paid tier against every preset
 * size the master can actually deliver.
 *
 * @returns {{minor:number|null, tier:string|null, tierName:string|null,
 *            preset:string|null, presetLabel:string|null,
 *            width:number, height:number, freePreview:boolean}}
 */
export function cheapestLicence(work) {
  const w = Number(work?.pixels?.width) || 0;
  const h = Number(work?.pixels?.height) || 0;
  const freePreview = Boolean(LICENCE_TIERS.preview);
  if (!(w > 0 && h > 0)) {
    return { minor: null, tier: null, tierName: null, preset: null, presetLabel: null, width: 0, height: 0, freePreview };
  }

  let best = null;
  for (const tierId of PAID_TIERS) {
    let presets;
    try { presets = licencePresets(w, h, tierId); } catch { continue; }
    for (const p of presets) {
      if (!(p.minor > 0)) continue;
      if (!best || p.minor < best.minor) best = { ...p, tier: tierId };
    }
  }
  if (!best) {
    return { minor: null, tier: null, tierName: null, preset: null, presetLabel: null, width: w, height: h, freePreview };
  }
  return {
    minor: best.minor,
    tier: best.tier,
    tierName: LICENCE_TIERS[best.tier].name,
    preset: best.id,
    presetLabel: best.label,
    width: best.width,
    height: best.height,
    freePreview,
  };
}

/* ---------------------------------------------------------------------------
   The ladder, as data
   ------------------------------------------------------------------------ */

/**
 * Memoised because a corridor renders twenty labels and a room renders them
 * again on the way back. The key is the slug plus everything that changes an
 * answer; the catalogue is a build-time constant, so nothing can go stale
 * within a session.
 */
const ladderCache = new Map();

/**
 * The full price ladder for a work, computed with the tested pricing engine.
 *
 * Exported because the catalogue's price list, the index, and any structured
 * data need the SAME three figures the label prints. Two implementations of
 * "from" is one implementation too many.
 */
export function priceLadder(work, { currency = BASE_CURRENCY } = {}) {
  if (!work) return null;
  const code = CURRENCIES[currency] ? currency : BASE_CURRENCY;
  const key = `${work.slug}|${code}|${work.edition?.sold ?? 0}|${work.original?.available ? 1 : 0}`;
  const hit = ladderCache.get(key);
  if (hit) return hit;

  const print = cheapestPrint(work);
  const licence = cheapestLicence(work);
  const available = Boolean(work.original?.available);
  const originalMinor = Number(work.original?.minor) || null;

  const ladder = {
    currency: code,
    converted: code !== BASE_CURRENCY,
    original: {
      available,
      minor: originalMinor,
      text: originalMinor ? money(originalMinor, code) : null,
      acquiredYear: work.original?.acquiredYear ?? null,
    },
    edition: {
      soldOut: print.soldOut,
      minor: print.minor,
      text: print.minor != null ? money(print.minor, code) : null,
      basis: print.minor != null && print.materialName
        ? `${formatInches(print.widthInches)} × ${formatInches(print.heightInches)} in, ${print.materialName.toLowerCase()}, unframed`
        : null,
      editionSize: print.editionSize,
      sold: print.sold,
      remaining: print.remaining,
    },
    licence: {
      minor: licence.minor,
      text: licence.minor != null ? money(licence.minor, code) : null,
      basis: licence.minor != null
        ? `${licence.tierName} use, ${licence.presetLabel.toLowerCase()} file at ${licence.width} × ${licence.height} px`
        : null,
      freePreview: licence.freePreview,
    },
  };

  ladderCache.set(key, ladder);
  return ladder;
}

const formatInches = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/* ---------------------------------------------------------------------------
   The three statements a museum label always makes
   ------------------------------------------------------------------------ */

/**
 * Edition statement: "Edition of 30, 12 remaining" / "Open edition" / "Unique".
 * A count, never an adjective.
 */
export function editionStatement(work) {
  const size = work?.edition?.size ?? null;
  const sold = Number(work?.edition?.sold) || 0;
  if (size === null) return { text: 'Open edition', state: 'open', remaining: null };
  if (size === 1) return { text: 'Unique', state: 'unique', remaining: Math.max(0, 1 - sold) };
  const remaining = size - sold;
  if (remaining <= 0) return { text: `Edition of ${size}, sold out`, state: 'sold-out', remaining: 0 };
  return { text: `Edition of ${size}, ${remaining} remaining`, state: 'open', remaining };
}

/**
 * Availability as a WORD and a SHAPE.
 *
 * Never colour alone: a filled disc for a work that can be bought, a struck
 * ring for one that cannot, and the sentence beside it either way. The shapes
 * are `currentColor` so they survive forced-colors mode, where the palette is
 * replaced with the user's own and any colour-coded status would vanish.
 */
export function availability(work) {
  const available = Boolean(work?.original?.available);
  const year = work?.original?.acquiredYear ?? null;
  return available
    ? { state: 'available', word: 'Available', detail: 'The original is available from the studio.' }
    : {
      state: 'acquired',
      word: 'In a private collection',
      detail: year ? `Acquired ${year}. The edition and the licensed file remain available.` : 'The edition and the licensed file remain available.',
    };
}

const SHAPE_AVAILABLE = raw(
  '<svg class="wall-label__shape" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false">' +
  '<circle cx="6" cy="6" r="4.25" fill="currentColor"></circle></svg>'
);

const SHAPE_ACQUIRED = raw(
  '<svg class="wall-label__shape" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false">' +
  '<circle cx="6" cy="6" r="4.25" fill="none" stroke="currentColor" stroke-width="1.4"></circle>' +
  '<line x1="2.4" y1="9.6" x2="9.6" y2="2.4" stroke="currentColor" stroke-width="1.4"></line></svg>'
);

/* ---------------------------------------------------------------------------
   wallLabel()
   ------------------------------------------------------------------------ */

/**
 * The museum wall label, and the commercial heart of the site.
 *
 * @param {object} work catalogue work
 * @param {object} [opts]
 * @param {'label'|'caption'} [opts.variant='label']
 *        'label'   the full card: title, date, medium, both unit systems,
 *                  edition, availability, the ladder, the statement, actions.
 *        'caption' the corridor's didactic strip. Shorter prose, IDENTICAL
 *                  ladder — a caption never withholds a figure the card gives.
 * @param {string} [opts.currency='USD']
 * @param {'cm'|'in'} [opts.units='cm'] which unit is stated first. Both always
 *        appear; this only decides the order.
 * @param {number} [opts.headingLevel=2]
 * @param {boolean} [opts.actions=true]
 * @param {boolean} [opts.statement] the artist's line. Defaults on for 'label'.
 * @param {boolean} [opts.titleLink=false] link the title to the work's page.
 * @param {string} [opts.acquireHref] defaults to /works/<slug>/
 * @param {string} [opts.id] root element id, for aria-labelledby elsewhere.
 * @param {string} [opts.class] extra classes.
 * @returns {string} HTML
 */
export function wallLabel(work, opts = {}) {
  if (!work) return '';

  const {
    variant = 'label',
    currency = BASE_CURRENCY,
    units = 'cm',
    headingLevel = 2,
    actions = true,
    titleLink = false,
    id = '',
  } = opts;

  const showStatement = opts.statement ?? (variant === 'label');
  const level = Math.min(6, Math.max(1, Number(headingLevel) || 2));
  const H = `h${level}`;
  const slug = String(work.slug || '');
  const acquireHref = opts.acquireHref || routeUrl(`/works/${slug}/`);
  const printHref = routeUrl(`/works/${slug}/print/`);

  const widthCm = Number(work.dimensionsCm?.width) || 0;
  const heightCm = Number(work.dimensionsCm?.height) || 0;
  const primary = units === 'in' ? formatDimensions(widthCm, heightCm, 'in') : formatDimensions(widthCm, heightCm, 'cm');
  const secondary = units === 'in' ? formatDimensions(widthCm, heightCm, 'cm') : formatDimensions(widthCm, heightCm, 'in');

  const ladder = priceLadder(work, { currency });
  const edition = editionStatement(work);
  const avail = availability(work);

  const titleInner = html`<cite class="wall-label__work">${work.title}</cite>`;
  const heading = html`<${raw(H)} class="wall-label__title">${
    titleLink ? html`<a class="wall-label__title-link" href="${acquireHref}">${titleInner}</a>` : titleInner
  }</${raw(H)}>`;

  /* --- the ladder ------------------------------------------------------- */

  const originalLine = html`<div class="wall-label__line" data-line="original">
    <dt class="label">Original</dt>
    <dd class="wall-label__figure">${
      ladder.original.available && ladder.original.text
        ? html`<data class="price" value="${dataValue(ladder.original.minor, ladder.currency)}" data-price-minor="${ladder.original.minor}">${ladder.original.text}</data>
             <span class="wall-label__basis">The work itself, signed, with a certificate of authenticity. Shipping quoted at checkout.</span>`
        : html`<span class="wall-label__unpriced">Not available</span>
             <span class="wall-label__basis">${avail.detail}</span>`
    }</dd>
  </div>`;

  const editionLine = ladder.edition.soldOut
    ? html`<div class="wall-label__line" data-line="edition">
        <dt class="label">Edition</dt>
        <dd class="wall-label__figure">
          <span class="wall-label__unpriced">Sold out</span>
          <span class="wall-label__basis">All ${ladder.edition.editionSize} prints of the edition have been issued.</span>
        </dd>
      </div>`
    : ladder.edition.text
      ? html`<div class="wall-label__line" data-line="edition">
          <dt class="label">Edition from</dt>
          <dd class="wall-label__figure">
            <data class="price" value="${dataValue(ladder.edition.minor, ladder.currency)}" data-price-minor="${ladder.edition.minor}">${ladder.edition.text}</data>
            <span class="wall-label__basis">${ladder.edition.basis}</span>
          </dd>
        </div>`
      : raw('');

  const licenceLine = ladder.licence.text
    ? html`<div class="wall-label__line" data-line="licence">
        <dt class="label">Licence from</dt>
        <dd class="wall-label__figure">
          <data class="price" value="${dataValue(ladder.licence.minor, ladder.currency)}" data-price-minor="${ladder.licence.minor}">${ladder.licence.text}</data>
          <span class="wall-label__basis">${ladder.licence.basis}${
            ladder.licence.freePreview ? raw('. A watermarked preview is free.') : raw('')
          }</span>
        </dd>
      </div>`
    : raw('');

  const conversionNote = ladder.converted
    ? html`<p class="wall-label__note wall-label__note--conversion">Shown in ${CURRENCIES[ladder.currency].code} at an indicative rate. Payment is taken in ${CURRENCIES[BASE_CURRENCY].code}.</p>`
    : raw('');

  /* --- actions ----------------------------------------------------------
     Links, not buttons, and never a gate: every figure above is already on the
     page. These go somewhere; they do not reveal anything.                  */
  const actionBlock = actions
    ? html`<p class="wall-label__actions">${
        ladder.original.available
          ? html`<a class="wall-label__action wall-label__action--primary" href="${acquireHref}">Acquire<span class="visually-hidden"> ${work.title}, the original</span></a>`
          : html`<a class="wall-label__action" href="${routeUrl('/commissions/')}">Commission something like it</a>`
      }<a class="wall-label__action" href="${printHref}">Editions and files<span class="visually-hidden"> for ${work.title}</span></a></p>`
    : raw('');

  return html`<div
      class="wall-label wall-label--${variant}${opts.class ? ` ${opts.class}` : ''}"
      ${id ? raw(`id="${escapeHtml(id)}"`) : raw('')}
      data-work="${slug}"
      data-wall-label
    >
    ${heading}
    <p class="wall-label__meta">
      <span class="wall-label__year num">${work.year}</span>
      <span class="wall-label__sep" aria-hidden="true">·</span>
      <span class="wall-label__medium">${work.medium}</span>
    </p>
    <p class="wall-label__dims" data-dimension>
      <span class="wall-label__dim wall-label__dim--primary num">${primary}</span>
      <span class="wall-label__dim wall-label__dim--secondary num">${secondary}</span>
    </p>
    <p class="wall-label__edition" data-edition data-edition-state="${edition.state}">${edition.text}</p>
    <p class="wall-label__availability" data-availability="${avail.state}">${
      avail.state === 'available' ? SHAPE_AVAILABLE : SHAPE_ACQUIRED
    }<span class="wall-label__availability-word">${avail.word}</span></p>
    <dl class="wall-label__ladder">${originalLine}${editionLine}${licenceLine}</dl>
    ${conversionNote}
    ${showStatement && work.statement ? html`<p class="wall-label__statement">${work.statement}</p>` : raw('')}
    ${showStatement && work.note ? html`<p class="wall-label__note">${work.note}</p>` : raw('')}
    ${actionBlock}
  </div>`.value;
}

/** `wallLabel()` as a `raw()` fragment, for composing inside an html`` template. */
export function wallLabelFragment(work, opts) {
  return raw(wallLabel(work, opts));
}

/* ---------------------------------------------------------------------------
   Runtime: the currency switch
   ------------------------------------------------------------------------ */

/**
 * Rewrite every figure inside `root` into `currency`.
 *
 * Each `<data>` carries its base-currency minor units in `data-price-minor`, so
 * this is a pure re-format of a number that is already in the document. The
 * amount never changes; only the way it is written does. Cross-fade is left to
 * label.css over `--d-ui` — a price on this site never counts up.
 *
 * @returns {number} how many figures were rewritten
 */
export function applyCurrency(root = document, currency = BASE_CURRENCY) {
  if (!root || typeof document === 'undefined') return 0;
  const code = CURRENCIES[currency] ? currency : BASE_CURRENCY;
  const nodes = root.querySelectorAll('[data-price-minor]');
  let n = 0;

  for (const node of nodes) {
    const minorBase = Number(node.getAttribute('data-price-minor'));
    if (!Number.isFinite(minorBase)) continue;
    node.textContent = money(minorBase, code);
    if (node.tagName === 'DATA') {
      node.setAttribute('value', dataValue(minorBase, code));
    }
    n += 1;
  }

  // The conversion caveat has to appear and disappear with the conversion, or a
  // visitor could read a converted figure with no warning that it is indicative.
  for (const label of root.querySelectorAll('[data-wall-label]')) {
    let note = label.querySelector('.wall-label__note--conversion');
    if (code === BASE_CURRENCY) { note?.remove(); continue; }
    if (!note) {
      note = document.createElement('p');
      note.className = 'wall-label__note wall-label__note--conversion';
      label.querySelector('.wall-label__ladder')?.after(note);
    }
    note.textContent =
      `Shown in ${CURRENCIES[code].code} at an indicative rate. Payment is taken in ${CURRENCIES[BASE_CURRENCY].code}.`;
  }

  return n;
}

/**
 * Keep the labels inside `root` in the visitor's chosen currency.
 *
 * Call from a view's `mount()` and return the cleanup. If there is no store, or
 * no currency in it, this does nothing and the markup's own figures stand — the
 * labels are correct in USD without it.
 *
 * @returns {() => void} cleanup
 */
export function mountWallLabels(root = document, { store, announceChanges = true } = {}) {
  if (!root || typeof document === 'undefined') return () => {};
  if (!store || typeof store.subscribe !== 'function') return () => {};

  let first = true;
  return store.subscribe(
    (s) => s.currency,
    (currency) => {
      const changed = applyCurrency(root, currency);
      if (first) { first = false; return; }
      if (announceChanges && changed > 0) {
        const code = CURRENCIES[currency] ? currency : BASE_CURRENCY;
        announce(`Prices now shown in ${CURRENCIES[code].code}. ${changed} ${changed === 1 ? 'figure' : 'figures'} updated.`);
      }
    },
    { immediate: true },
  );
}

export default wallLabel;
