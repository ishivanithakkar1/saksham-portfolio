/**
 * The collection — cart operations.
 *
 * A cart is a list of LINES held in the store under `cart.lines`, plus a
 * discount code under `cart.discountCode`. Nothing else is kept: no totals, no
 * counts, no "subtotal" field. Every number a buyer sees is recomputed from the
 * lines by `calculateCart()` at the moment it is shown.
 *
 * That is not fastidiousness. A stored total is a total that can disagree with
 * its lines — after a migration, after a price change, after a quantity edit
 * that updated one field and not the other — and a cart whose parts do not add
 * up to its total destroys the buyer's trust in every other number on the site.
 * So: lines are state, money is a function.
 *
 * ---------------------------------------------------------------------------
 * THE ONE-OF-ONE RULE
 * ---------------------------------------------------------------------------
 * An ORIGINAL is a single physical object. It can be in the collection once,
 * with a quantity of exactly one, and never twice. This is enforced here, in the
 * only place that writes to the cart, rather than in each view that adds to it —
 * a rule enforced at three call sites is a rule that will be broken at the
 * fourth.
 *
 * Editions and licences have their own ceilings: a print cannot exceed what is
 * left of its edition, and a licence is a file, so buying two of the same file
 * at the same size is not a thing that means anything.
 *
 * ---------------------------------------------------------------------------
 * LINE SHAPE (fixed by lib/pricing.js)
 * ---------------------------------------------------------------------------
 *   { id, kind: 'original'|'print'|'licence', title, minor, quantity,
 *     weightGrams?, widthInches?, heightInches?, slug, meta? }
 *
 * `id` identifies a CONFIGURATION, not a work: the same painting as a 24-inch
 * giclée and as a 40-inch canvas are two lines. Adding an id that is already
 * present increments its quantity instead of duplicating the row.
 */

import {
  calculateCart, formatMoney, convert, CURRENCIES, BASE_CURRENCY,
  SHIPPING_ZONES, PRINT_MATERIALS, FRAME_OPTIONS, MOUNT_OPTIONS, LICENCE_TIERS,
  cmToInches,
} from '../lib/pricing.js';
import { announce } from '../core/dom.js';
import { workBySlug } from '../../data/catalogue.js';

/** A ceiling on any one line. Nobody orders thirteen of the same print. */
export const MAX_QUANTITY = 12;

/** Kinds that are inherently singular. */
const SINGULAR = new Set(['original', 'licence']);

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** The raw lines. Always an array, even if storage handed back rubbish. */
export function getLines(store) {
  const lines = store.get()?.cart?.lines;
  return Array.isArray(lines) ? lines : [];
}

export function getDiscountCode(store) {
  const code = store.get()?.cart?.discountCode;
  return typeof code === 'string' && code ? code : null;
}

/** Total number of items, for the header badge. */
export function itemCount(store) {
  return getLines(store).reduce((n, l) => n + (l.quantity ?? 1), 0);
}

export function isEmpty(store) {
  return getLines(store).length === 0;
}

/** True when nothing in the cart has to be posted anywhere. */
export function isDigitalOnly(store) {
  const lines = getLines(store);
  return lines.length > 0 && lines.every((l) => l.kind === 'licence');
}

export function findLine(store, id) {
  return getLines(store).find((l) => l.id === id) || null;
}

/**
 * Cost the cart as it stands.
 *
 * Wrapped, because `calculateCart` throws on a malformed line — a non-integer
 * price, a quantity of zero — and a cart restored from six-month-old storage is
 * exactly where a malformed line comes from. A corrupt line must not blank the
 * page; it is dropped, and the caller is told so it can say what happened.
 *
 * @returns {{cart: object, dropped: object[]}}
 */
export function costCart(store) {
  const zone = zoneOf(store);
  const discountCode = getDiscountCode(store);
  const lines = getLines(store);

  try {
    return { cart: calculateCart(lines, { zone, discountCode }), dropped: [] };
  } catch {
    // Pure: nothing is written here. `costCart` is called from route render(),
    // which must have no side effects. `reconcile()` is what actually removes a
    // malformed line, and every view that shows a cart runs it on mount.
    const dropped = lines.filter((l) => !isWellFormed(l));
    const clean = lines.filter(isWellFormed);
    try {
      return { cart: calculateCart(clean, { zone, discountCode }), dropped };
    } catch {
      // The discount code itself is the problem; drop it and cost the goods.
      return { cart: calculateCart(clean, { zone }), dropped };
    }
  }
}

function isWellFormed(l) {
  return !!l
    && typeof l.id === 'string' && l.id !== ''
    && Number.isInteger(l.minor) && l.minor >= 0
    && Number.isInteger(l.quantity ?? 1) && (l.quantity ?? 1) >= 1
    && typeof l.title === 'string';
}

export function zoneOf(store) {
  const z = store.get()?.zone;
  return SHIPPING_ZONES[z] ? z : 'domestic';
}

export function currencyOf(store) {
  const c = store.get()?.currency;
  return CURRENCIES[c] ? c : BASE_CURRENCY;
}

/**
 * Format a base-currency amount for display in the visitor's chosen currency.
 *
 * Everything in the catalogue is authored in USD and the checkout charges in
 * USD. A converted figure is an indication, and every view that shows one also
 * carries the sentence saying so.
 */
export function money(minor, currency = BASE_CURRENCY) {
  if (!Number.isFinite(minor)) return formatMoney(0, BASE_CURRENCY);
  if (currency === BASE_CURRENCY || !CURRENCIES[currency]) return formatMoney(minor, BASE_CURRENCY);
  return formatMoney(convert(minor, currency), currency);
}

// ---------------------------------------------------------------------------
// The quantity ceiling
// ---------------------------------------------------------------------------

/**
 * How many of this line may the collection hold?
 *
 *   original  exactly one, forever. It is the object.
 *   licence   one. It is a file at a size; two identical files is not a
 *             purchase, it is a mistake, and charging for it would be sharp
 *             practice.
 *   print     what is left of the edition, capped at MAX_QUANTITY. An open
 *             edition has no remaining count, so only the cap applies.
 */
export function maxQuantityFor(line) {
  if (!line) return 1;
  if (SINGULAR.has(line.kind)) return 1;
  const remaining = remainingOf(line);
  return remaining == null ? MAX_QUANTITY : Math.max(1, Math.min(MAX_QUANTITY, remaining));
}

function remainingOf(line) {
  const size = line?.meta?.editionSize ?? null;
  if (size == null) {
    // Fall back to the catalogue, in case the line predates the field.
    const work = line?.slug ? workBySlug(line.slug) : null;
    const s = work?.edition?.size ?? null;
    if (s == null) return null;
    return Math.max(0, s - (work.edition.sold ?? 0));
  }
  return Math.max(0, size - (line?.meta?.sold ?? 0));
}

/** A sentence explaining a ceiling, for the row that has hit it. */
export function ceilingNote(line) {
  if (!line) return null;
  if (line.kind === 'original') return 'One of one. There is only this.';
  if (line.kind === 'licence') return 'A licence is a single file at a single size.';
  const remaining = remainingOf(line);
  if (remaining != null && remaining <= MAX_QUANTITY) {
    return `${remaining} of this edition remain.`;
  }
  return `${MAX_QUANTITY} is the most that can be ordered at once. For more, write to the studio.`;
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

function commit(store, lines, patch = {}) {
  const cart = { ...(store.get().cart || {}), lines, ...patch };
  store.set({ cart });
  return cart;
}

/**
 * Add a line, or increase the quantity of one that is already there.
 *
 * Never throws. Returns a result object so a caller can put the reason in front
 * of the buyer rather than into the console.
 *
 * @returns {{ok: boolean, reason?: string, line?: object, merged?: boolean}}
 */
/**
 * Has this browser already bought this original?
 *
 * data/catalogue.js is a static file: `original.available` is whatever was true
 * when the catalogue was built, and nothing in a static site can ever flip it.
 * So the guards that consult it - here and in reconcile() - were dead code, and
 * a buyer could purchase the same one-of-one painting twice, from the same
 * browser, minutes apart.
 *
 * Recorded orders are the one source of truth a static site actually has. This
 * consults them, which makes "there is only one" true for the person it is being
 * said to.
 *
 * HONEST LIMIT, and it is a real one: this is per browser. Two different buyers
 * cannot see each other's purchases, so the catalogue cannot be authoritative
 * about availability across visitors. Only a server can do that, and the
 * colophon says so. What this fixes is the case the site CAN answer correctly.
 */
export function soldInThisBrowser(store, slug) {
  const orders = store?.get?.().orders;
  if (!Array.isArray(orders) || !slug) return false;
  const PAID = new Set(['paid', 'inProduction', 'shipped', 'delivered']);
  return orders.some((o) =>
    o && PAID.has(o.status) && Array.isArray(o.lines) &&
    o.lines.some((l) => l && l.kind === 'original' && l.slug === slug));
}

export function addLine(store, input, { silent = false } = {}) {
  const prepared = prepare(input);
  if (!prepared.ok) return prepared;
  const line = prepared.line;

  const lines = getLines(store);

  // The one-of-one rule. An original is matched by its WORK, not by its line id,
  // because two views could construct different ids for the same painting.
  if (line.kind === 'original') {
    const already = lines.find((l) => l.kind === 'original' && l.slug === line.slug);
    if (already) {
      const reason = `${already.title} is already in the collection. There is only one.`;
      if (!silent) announce(reason);
      return { ok: false, reason, line: already, merged: false };
    }
    const work = workBySlug(line.slug);
    const gone = (work && work.original && work.original.available === false)
      || soldInThisBrowser(store, line.slug);
    if (gone) {
      const reason = `${line.title} has been acquired and is no longer available.`;
      if (!silent) announce(reason, 'assertive');
      return { ok: false, reason };
    }
  }

  const existing = lines.find((l) => l.id === line.id);
  if (existing) {
    const ceiling = maxQuantityFor(existing);
    const wanted = (existing.quantity ?? 1) + (line.quantity ?? 1);
    if ((existing.quantity ?? 1) >= ceiling) {
      const reason = ceilingNote(existing);
      if (!silent) announce(reason);
      return { ok: false, reason, line: existing, merged: true };
    }
    const next = Math.min(ceiling, wanted);
    const updated = lines.map((l) => (l.id === line.id ? { ...l, quantity: next } : l));
    commit(store, updated);
    if (!silent) announce(`${existing.title}, quantity ${next}. ${summarise(store)}`);
    return { ok: true, line: { ...existing, quantity: next }, merged: true };
  }

  const capped = Math.min(line.quantity, maxQuantityFor(line));
  const added = { ...line, quantity: capped };
  commit(store, [...lines, added]);
  if (!silent) announce(`${added.title} added to the collection. ${summarise(store)}`);
  return { ok: true, line: added, merged: false };
}

/**
 * Coerce and check an incoming line before it is allowed near the store.
 * Views are written by different hands; this is the one gate they all pass.
 */
function prepare(input) {
  if (!input || typeof input !== 'object') return { ok: false, reason: 'Nothing to add.' };

  const kind = input.kind;
  if (!['original', 'print', 'licence'].includes(kind)) {
    return { ok: false, reason: `"${kind}" is not something this collection can hold.` };
  }
  if (!Number.isInteger(input.minor) || input.minor < 0) {
    return { ok: false, reason: 'That item has no settled price, so it cannot be added.' };
  }
  const title = typeof input.title === 'string' && input.title.trim() ? input.title.trim() : null;
  if (!title) return { ok: false, reason: 'That item has no title.' };

  const slug = typeof input.slug === 'string' ? input.slug : '';
  const id = typeof input.id === 'string' && input.id ? input.id : `${kind}:${slug}:${input.minor}`;

  const qtyRaw = Math.trunc(Number(input.quantity ?? 1));
  const quantity = Number.isFinite(qtyRaw) && qtyRaw > 0 ? qtyRaw : 1;

  return {
    ok: true,
    line: {
      ...input,
      id,
      kind,
      title,
      slug,
      minor: input.minor,
      quantity,
    },
  };
}

/** The name the rest of the site is most likely to reach for. */
export const addToCart = addLine;

/**
 * Remove a line.
 * Returns the removed line AND the index it sat at, which is what makes an
 * honest undo possible — restoring to the end of the list is not the same thing.
 */
export function removeLine(store, id, { silent = false } = {}) {
  const lines = getLines(store);
  const index = lines.findIndex((l) => l.id === id);
  if (index === -1) return { ok: false, reason: 'That line is no longer in the collection.' };
  const removed = lines[index];
  commit(store, [...lines.slice(0, index), ...lines.slice(index + 1)]);
  if (!silent) announce(`${removed.title} removed. ${summarise(store)}`);
  return { ok: true, removed, index };
}

/** Put a removed line back where it was. The other half of undo. */
export function restoreLine(store, line, index, { silent = false } = {}) {
  if (!line) return { ok: false, reason: 'Nothing to restore.' };
  const lines = getLines(store);
  if (lines.some((l) => l.id === line.id)) return { ok: false, reason: 'It is already back.' };
  if (line.kind === 'original' && lines.some((l) => l.kind === 'original' && l.slug === line.slug)) {
    return { ok: false, reason: 'That original is already in the collection.' };
  }
  const at = Math.max(0, Math.min(Number.isInteger(index) ? index : lines.length, lines.length));
  commit(store, [...lines.slice(0, at), line, ...lines.slice(at)]);
  if (!silent) announce(`${line.title} restored. ${summarise(store)}`);
  return { ok: true, line };
}

/**
 * Set an absolute quantity. Zero removes the line, which is what a buyer means
 * when they type 0 into the box.
 */
export function setQuantity(store, id, quantity, { silent = false } = {}) {
  const n = Math.trunc(Number(quantity));
  if (!Number.isFinite(n)) return { ok: false, reason: 'That is not a number.' };
  if (n <= 0) return removeLine(store, id, { silent });

  const lines = getLines(store);
  const line = lines.find((l) => l.id === id);
  if (!line) return { ok: false, reason: 'That line is no longer in the collection.' };

  const ceiling = maxQuantityFor(line);
  const next = Math.min(n, ceiling);
  if (next === (line.quantity ?? 1)) {
    if (n > ceiling && !silent) announce(ceilingNote(line));
    return { ok: n <= ceiling, line, reason: n > ceiling ? ceilingNote(line) : undefined };
  }

  commit(store, lines.map((l) => (l.id === id ? { ...l, quantity: next } : l)));
  if (!silent) {
    announce(n > ceiling
      ? `${ceilingNote(line)} Quantity ${next}. ${summarise(store)}`
      : `${line.title}, quantity ${next}. ${summarise(store)}`);
  }
  return { ok: n <= ceiling, line: { ...line, quantity: next }, reason: n > ceiling ? ceilingNote(line) : undefined };
}

/** Nudge a quantity by ±1. */
export function changeQuantity(store, id, delta, opts) {
  const line = findLine(store, id);
  if (!line) return { ok: false, reason: 'That line is no longer in the collection.' };
  return setQuantity(store, id, (line.quantity ?? 1) + delta, opts);
}

/** Empty the collection. Returns the old lines so this too can be undone. */
export function clearCart(store, { silent = false } = {}) {
  const lines = getLines(store);
  commit(store, [], { discountCode: null });
  if (!silent && lines.length) announce('The collection is empty.');
  return { ok: true, lines };
}

/** Put a whole cleared collection back. */
export function restoreCart(store, lines, { silent = false } = {}) {
  if (!Array.isArray(lines) || lines.length === 0) return { ok: false };
  commit(store, lines.filter(isWellFormed));
  if (!silent) announce(`Collection restored. ${summarise(store)}`);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Settings that change the price
// ---------------------------------------------------------------------------

export function setZone(store, zone, { silent = false } = {}) {
  if (!SHIPPING_ZONES[zone]) return { ok: false, reason: 'Unknown destination.' };
  store.set({ zone });
  if (!silent) {
    const { cart } = costCart(store);
    announce(`Shipping to ${SHIPPING_ZONES[zone].name}. Total ${money(cart.totalMinor, currencyOf(store))}.`);
  }
  return { ok: true };
}

export function setCurrency(store, currency, { silent = false } = {}) {
  if (!CURRENCIES[currency]) return { ok: false, reason: 'Unknown currency.' };
  store.set({ currency });
  if (!silent) {
    const { cart } = costCart(store);
    announce(currency === BASE_CURRENCY
      ? `Prices in US dollars. Total ${money(cart.totalMinor, currency)}.`
      : `Prices shown in ${CURRENCIES[currency].code}, charged in US dollars. Total ${money(cart.totalMinor, currency)}.`);
  }
  return { ok: true };
}

/**
 * Apply a discount code.
 *
 * The code is stored only if it actually does something for THIS cart, so a
 * print-only code sitting uselessly on an originals-only order can never quietly
 * appear in the summary as though it had been honoured.
 */
export function setDiscountCode(store, code, { silent = false } = {}) {
  const trimmed = String(code ?? '').trim().toUpperCase();
  if (!trimmed) {
    commit(store, getLines(store), { discountCode: null });
    if (!silent) announce('Discount code removed.');
    return { ok: true, cleared: true };
  }

  const zone = zoneOf(store);
  let costed;
  try {
    costed = calculateCart(getLines(store), { zone, discountCode: trimmed });
  } catch {
    return { ok: false, reason: 'That code could not be applied to this collection.' };
  }

  if (!costed.discount.valid) {
    return { ok: false, reason: costed.discount.error || 'That code is not recognised.' };
  }

  commit(store, getLines(store), { discountCode: trimmed });
  const saved = costed.discount.freeShipping
    ? 'Shipping is now free.'
    : `${money(costed.discount.minor, currencyOf(store))} off.`;
  if (!silent) announce(`${trimmed} applied. ${saved} Total ${money(costed.totalMinor, currencyOf(store))}.`);
  return { ok: true, description: costed.discount.description, saved };
}

// ---------------------------------------------------------------------------
// Housekeeping
// ---------------------------------------------------------------------------

/**
 * Reconcile the cart against the catalogue.
 *
 * A cart can outlive the thing it holds: a persisted collection from last month
 * may contain an original that has since sold, or a print of an edition that has
 * closed. Run on entering the collection and again before checkout. Returns what
 * changed, so the page can say it out loud instead of silently charging less.
 */
export function reconcile(store) {
  const lines = getLines(store);
  if (lines.length === 0) return { changed: false, removed: [], adjusted: [] };

  const removed = [];
  const adjusted = [];
  const kept = [];

  for (const line of lines) {
    if (!isWellFormed(line)) {
      removed.push({ line: line || {}, reason: 'A line in the collection could not be read and has been removed.' });
      continue;
    }

    const work = line.slug ? workBySlug(line.slug) : null;

    if (line.kind === 'original') {
      const gone = (work && work.original && work.original.available === false)
        || soldInThisBrowser(store, line.slug);
      if (gone) {
        removed.push({ line, reason: `${line.title} has been acquired and is no longer available.` });
        continue;
      }
      if ((line.quantity ?? 1) !== 1) {
        adjusted.push({ line, from: line.quantity, to: 1, reason: 'An original is one of one.' });
        kept.push({ ...line, quantity: 1 });
        continue;
      }
    }

    const ceiling = maxQuantityFor(line);
    if ((line.quantity ?? 1) > ceiling) {
      adjusted.push({ line, from: line.quantity, to: ceiling, reason: ceilingNote(line) });
      kept.push({ ...line, quantity: ceiling });
      continue;
    }

    kept.push(line);
  }

  const changed = removed.length > 0 || adjusted.length > 0;
  if (changed) commit(store, kept);
  return { changed, removed, adjusted };
}

/** One short sentence covering count and total, for a live-region message. */
export function summarise(store) {
  const { cart } = costCart(store);
  if (cart.itemCount === 0) return 'The collection is now empty.';
  const n = `${cart.itemCount} item${cart.itemCount === 1 ? '' : 's'}`;
  return `${n}, total ${money(cart.totalMinor, currencyOf(store))}.`;
}

// ---------------------------------------------------------------------------
// Line builders
// ---------------------------------------------------------------------------

/**
 * These exist so the views that sell things do not each invent their own line
 * id. Two views that disagree about how to build an id produce duplicate rows
 * for the same configuration, and the buyer is the one who notices.
 */

export function originalLineId(slug) {
  return `original:${slug}`;
}

export function printLineId(slug, { material, frame = 'none', mount = 'none', widthInches, heightInches }) {
  const w = Number(widthInches).toFixed(2);
  const h = Number(heightInches).toFixed(2);
  return `print:${slug}:${material}:${frame}:${mount}:${w}x${h}`;
}

export function licenceLineId(slug, { tier, width, height }) {
  return `licence:${slug}:${tier}:${width}x${height}`;
}

/** Build the original of a work as a cart line. */
export function buildOriginalLine(work) {
  if (!work?.original || work.original.minor == null) return null;
  const { width, height } = work.dimensionsCm || {};
  return {
    id: originalLineId(work.slug),
    kind: 'original',
    title: work.title,
    slug: work.slug,
    minor: work.original.minor,
    quantity: 1,
    // Crated: the work itself, plus a purpose-built travel crate.
    weightGrams: Math.round((width ?? 40) * (height ?? 50) * 0.55 + 2200),
    widthInches: width ? cmToInches(width) : undefined,
    heightInches: height ? cmToInches(height) : undefined,
    meta: {
      medium: work.medium,
      year: work.year,
      seriesName: work.seriesName,
      widthCm: width,
      heightCm: height,
    },
  };
}

export function addOriginal(store, work, opts) {
  const line = buildOriginalLine(work);
  if (!line) return { ok: false, reason: 'That work has no original for sale.' };
  return addLine(store, line, opts);
}

/**
 * Build a print line from a `pricePrint()` result and the options that produced
 * it. The quote is passed in rather than recomputed so the row can never show a
 * different figure from the bench the buyer just left.
 */
export function buildPrintLine(work, options, quote) {
  if (!work || !quote || quote.soldOut || quote.minor == null) return null;
  const { material, frame = 'none', mount = 'none', widthInches, heightInches } = options;
  return {
    id: printLineId(work.slug, { material, frame, mount, widthInches, heightInches }),
    kind: 'print',
    title: work.title,
    slug: work.slug,
    minor: quote.minor,
    quantity: Math.max(1, Math.trunc(options.quantity ?? 1)),
    weightGrams: quote.weightGrams,
    widthInches,
    heightInches,
    meta: {
      material,
      materialName: PRINT_MATERIALS[material]?.name ?? material,
      frame,
      frameName: FRAME_OPTIONS[frame]?.name ?? frame,
      mount,
      mountName: MOUNT_OPTIONS[mount]?.name ?? mount,
      editionSize: quote.editionSize ?? work.edition?.size ?? null,
      sold: quote.sold ?? work.edition?.sold ?? 0,
      outerInches: quote.outerInches,
      year: work.year,
      seriesName: work.seriesName,
    },
  };
}

export function addPrint(store, work, options, quote, opts) {
  const line = buildPrintLine(work, options, quote);
  if (!line) return { ok: false, reason: 'That print could not be added — the edition is closed.' };
  return addLine(store, line, opts);
}

/** Build a licence line from a `priceLicence()` or `licencePresets()` entry. */
export function buildLicenceLine(work, { tier, width, height, minor, label = null }) {
  if (!work || !Number.isInteger(minor)) return null;
  return {
    id: licenceLineId(work.slug, { tier, width, height }),
    kind: 'licence',
    title: work.title,
    slug: work.slug,
    minor,
    quantity: 1,
    meta: {
      tier,
      tierName: LICENCE_TIERS[tier]?.name ?? tier,
      width,
      height,
      label,
      megapixels: Number(((width * height) / 1e6).toFixed(2)),
      year: work.year,
      seriesName: work.seriesName,
    },
  };
}

export function addLicence(store, work, spec, opts) {
  const line = buildLicenceLine(work, spec);
  if (!line) return { ok: false, reason: 'That licence could not be added.' };
  return addLine(store, line, opts);
}

// ---------------------------------------------------------------------------
// Description
// ---------------------------------------------------------------------------

/**
 * The registrar's second line: what exactly this row is. Written as a museum
 * would write it — medium, then size, then edition — not as a shop would.
 *
 * Deliberately source-agnostic. Lines reach the cart from three different views
 * written by three different hands, and they do not agree about `meta`: one
 * stores `dimensionsCm: {width, height}`, another `widthCm`/`heightCm`; one
 * pre-bakes `materialName`, another only keeps the material id. Rather than
 * make every producer conform, this reads whichever is present and falls back
 * to the pricing tables and the catalogue for the rest. A row that quietly
 * loses its medium because it was added from the bench instead of the wall is
 * the kind of bug nobody notices until a buyer asks what they are paying for.
 */
export function describeLine(line, { units = 'cm' } = {}) {
  const m = line.meta || {};
  const work = line.slug ? workBySlug(line.slug) : null;
  const parts = [];

  if (line.kind === 'original') {
    const medium = m.medium ?? work?.medium;
    if (medium) parts.push(medium);
    const w = m.widthCm ?? m.dimensionsCm?.width ?? work?.dimensionsCm?.width;
    const h = m.heightCm ?? m.dimensionsCm?.height ?? work?.dimensionsCm?.height;
    if (w && h) parts.push(dims(w, h, units));
    parts.push('Unique');

  } else if (line.kind === 'print') {
    const material = m.materialName ?? PRINT_MATERIALS[m.material]?.name ?? m.material;
    if (material) parts.push(material);
    if (line.widthInches && line.heightInches) parts.push(dimsFromInches(line.widthInches, line.heightInches, units));
    if (m.frame && m.frame !== 'none') parts.push(m.frameName ?? FRAME_OPTIONS[m.frame]?.name ?? m.frame);
    if (m.mount && m.mount !== 'none') parts.push(m.mountName ?? MOUNT_OPTIONS[m.mount]?.name ?? m.mount);
    parts.push(editionPhrase(m, work));

  } else if (line.kind === 'licence') {
    const tier = m.tierName ?? LICENCE_TIERS[m.tier]?.name ?? m.tier;
    if (tier) parts.push(`${tier} licence`);
    if (m.width && m.height) parts.push(`${m.width} × ${m.height} px`);
    if (m.format) parts.push(String(m.format).toUpperCase());
    const mp = m.megapixels ?? (m.width && m.height ? Number(((m.width * m.height) / 1e6).toFixed(2)) : null);
    if (mp) parts.push(`${mp} megapixels`);
  }

  return parts.filter(Boolean).join(' · ');
}

function editionPhrase(m, work) {
  const size = m.editionSize ?? work?.edition?.size ?? null;
  if (size == null) return 'Open edition';
  const sold = m.sold ?? work?.edition?.sold ?? 0;
  const remaining = Math.max(0, size - sold);
  return `Edition of ${size}, ${remaining} remaining`;
}

function dims(wCm, hCm, units) {
  if (units === 'in') return dimsFromInches(cmToInches(wCm), cmToInches(hCm), 'in');
  return `${round(wCm)} × ${round(hCm)} cm`;
}

function dimsFromInches(wIn, hIn, units) {
  if (units === 'cm') return `${round(wIn * 2.54)} × ${round(hIn * 2.54)} cm`;
  return `${round(wIn)} × ${round(hIn)} in`;
}

const round = (n) => (Math.abs(n - Math.round(n)) < 0.05 ? String(Math.round(n)) : n.toFixed(1));

/** The word for a kind, as it appears in the accession column. */
export const KIND_LABEL = {
  original: 'Original',
  print: 'Edition',
  licence: 'Licence',
};

/**
 * A plate ground for a row, taken from the work's own palette.
 *
 * The catalogue is fixture data and the image files do not exist yet, so every
 * row would otherwise show a broken-image glyph. Two stops from the work's
 * recorded palette give a plate that is recognisably THAT work rather than a
 * grey box, and when the real files land the image simply covers it.
 *
 * These are artwork data, not design tokens — the ban on colour literals is
 * about the house palette, and a painting's own colours are neither.
 */
export function plateGround(slug) {
  const work = slug ? workBySlug(slug) : null;
  const palette = work?.palette;
  if (!Array.isArray(palette) || palette.length === 0) return null;
  const sorted = [...palette].sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0));
  const a = sorted[0]?.hex;
  const b = sorted[1]?.hex || sorted[0]?.hex;
  if (!isHex(a) || !isHex(b)) return null;
  return `linear-gradient(160deg, ${b} 0%, ${a} 72%)`;
}

const isHex = (s) => typeof s === 'string' && /^#[0-9a-f]{3,8}$/i.test(s);

/**
 * Alt text for a row's plate.
 *
 * Written from the work's own palette and statement, because "abstract
 * painting" tells a blind buyer nothing about the thing they are about to spend
 * money on. What the palette can honestly support is the tonal weight and the
 * dominant colours; the statement supplies the gesture.
 */
export function plateAlt(line) {
  const work = line?.slug ? workBySlug(line.slug) : null;
  if (!work) return line?.title ? `${line.title}.` : '';
  const palette = Array.isArray(work.palette) ? [...work.palette].sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0)) : [];
  const tone = palette.length
    ? (palette[0].lightness ?? 0.5) < 0.35 ? 'dark' : (palette[0].lightness ?? 0.5) > 0.7 ? 'pale' : 'mid-toned'
    : null;
  const bits = [work.title];
  if (tone) bits.push(`a ${tone} ${work.seriesName ? work.seriesName.toLowerCase() : 'abstract'} work`);
  if (work.statement) bits.push(work.statement.replace(/\.$/, ''));
  if (work.dimensionsCm) bits.push(`${round(work.dimensionsCm.width)} by ${round(work.dimensionsCm.height)} centimetres`);
  return `${bits.join('; ')}.`;
}
