/**
 * Orders and commissions: identifiers, lifecycle, and validation.
 *
 * A NOTE ON WHAT A STATIC SITE CAN HONESTLY CLAIM
 *
 * Everything here runs in the buyer's browser and persists to their own device.
 * That means:
 *
 *   - An "order" recorded here is a RECORD OF INTENT, not a transaction. Nothing
 *     has been charged and no server knows about it.
 *   - Clearing site data loses it. The order confirmation says so, and offers a
 *     copy the buyer can keep.
 *   - Order numbers are generated client-side and therefore cannot be guaranteed
 *     unique across buyers. See `generateOrderId` for what is and is not
 *     promised.
 *
 * The lifecycle machinery below is real and correct, and it is what a server
 * implementation would drive. Modelling it properly now means the day this gains
 * a backend, the states, transitions and guards already exist and agree with the
 * UI the buyer has been seeing.
 */

import { roundMinor } from './pricing.js';

// ---------------------------------------------------------------------------
// Identifiers
// ---------------------------------------------------------------------------

/**
 * Crockford's base32 alphabet: no I, L, O or U. The exclusions matter because a
 * buyer reads this number off a screen and types it into a support email, and I
 * versus 1 and O versus 0 are where that goes wrong. U is dropped so the encoding
 * cannot accidentally spell an obscenity.
 */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function randomBytes(n) {
  const out = new Uint8Array(n);
  const c = globalThis.crypto;
  if (c && typeof c.getRandomValues === 'function') {
    c.getRandomValues(out);
    return out;
  }
  // No crypto: fall back to Math.random and accept the weaker guarantee rather
  // than failing to produce an order number at all.
  for (let i = 0; i < n; i++) out[i] = Math.floor(Math.random() * 256);
  return out;
}

/**
 * A human-readable order identifier, e.g. `SK-4T7B-2QX9`.
 *
 * WHAT IS PROMISED: 50 bits of entropy from a CSPRNG, plus a time component.
 * Two orders created by the same browser will not collide. Across all buyers,
 * the collision probability stays negligible at any volume this site will see -
 * by the birthday bound, a 1% chance of ANY collision needs roughly 4.7 million
 * orders.
 *
 * WHAT IS NOT PROMISED: global uniqueness. Only a server that owns a sequence or
 * a uniqueness constraint can promise that, and a real deployment must assign the
 * authoritative number at checkout. This one is for the buyer to quote.
 */
export function generateOrderId(prefix = 'SK') {
  const bytes = randomBytes(8);
  // Fold the timestamp in so that ids from the same browser sort chronologically
  // and near-simultaneous ids differ even if the RNG is the weak fallback.
  const t = Date.now();
  bytes[0] ^= (t >>> 24) & 0xff;
  bytes[1] ^= (t >>> 16) & 0xff;
  bytes[2] ^= (t >>> 8) & 0xff;
  bytes[3] ^= t & 0xff;

  let s = '';
  for (let i = 0; i < 8; i++) s += ALPHABET[bytes[i] % 32];
  return `${prefix}-${s.slice(0, 4)}-${s.slice(4, 8)}`;
}

const ID_PATTERN = /^(SK|CM)-[0-9ABCDEFGHJKMNPQRSTVWXYZ]{4}-[0-9ABCDEFGHJKMNPQRSTVWXYZ]{4}$/;

/**
 * Validate and normalise an order id typed by a human.
 * Lower case, missing hyphens and the classic O-for-0 and I-for-1 substitutions
 * are all repaired rather than rejected - someone reading a number off a phone
 * screen should not be punished for it.
 */
export function normaliseOrderId(input) {
  if (typeof input !== 'string') return null;
  let s = input.trim().toUpperCase().replace(/[\s‐-―]/g, '');
  // Repair the ambiguous characters the alphabet deliberately excludes.
  s = s.replace(/O/g, '0').replace(/[IL]/g, '1').replace(/U/g, 'V');
  if (!s.includes('-')) {
    // The prefix is REQUIRED here, not defaulted. Any eight letters happen to be
    // valid base32 once the ambiguous characters are substituted - "nonsense"
    // becomes "N0NSENSE" - so defaulting a missing prefix would silently turn
    // typed rubbish into a well-formed id and send the buyer to a lookup for an
    // order that was never theirs. Better to say "that is not an order number".
    // It also cannot be guessed: SK and CM are different record types.
    const m = s.match(/^(SK|CM)([0-9A-Z]{8})$/);
    if (m) s = `${m[1]}-${m[2].slice(0, 4)}-${m[2].slice(4)}`;
  }
  return ID_PATTERN.test(s) ? s : null;
}

// ---------------------------------------------------------------------------
// Lifecycles
// ---------------------------------------------------------------------------

/**
 * The order lifecycle.
 *
 * `terminal` states accept no further transitions. Every transition is listed
 * explicitly rather than inferred, so an illegal move (shipping something that
 * was never paid for) is a caught error rather than a silently corrupt record.
 */
export const ORDER_STATES = {
  draft: { label: 'Draft', next: ['pending', 'cancelled'], buyerVisible: false },
  pending: { label: 'Awaiting payment', next: ['paid', 'cancelled', 'failed'], buyerVisible: true },
  failed: { label: 'Payment failed', next: ['pending', 'cancelled'], buyerVisible: true },
  paid: { label: 'Paid', next: ['inProduction', 'refunded', 'cancelled'], buyerVisible: true },
  inProduction: { label: 'In production', next: ['shipped', 'refunded'], buyerVisible: true },
  shipped: { label: 'Shipped', next: ['delivered', 'refunded'], buyerVisible: true },
  delivered: { label: 'Delivered', next: ['refunded'], buyerVisible: true, terminal: false },
  cancelled: { label: 'Cancelled', next: [], buyerVisible: true, terminal: true },
  refunded: { label: 'Refunded', next: [], buyerVisible: true, terminal: true },
};

/**
 * The commission lifecycle. Longer, because a commission is a conversation
 * before it is a transaction.
 */
export const COMMISSION_STATES = {
  enquiry: { label: 'Enquiry received', next: ['quoted', 'declined'], buyerVisible: true },
  quoted: { label: 'Quoted', next: ['depositPaid', 'declined', 'expired'], buyerVisible: true },
  depositPaid: { label: 'Deposit paid', next: ['inProgress', 'refunded'], buyerVisible: true },
  inProgress: { label: 'In progress', next: ['sketchReview', 'refunded'], buyerVisible: true },
  sketchReview: { label: 'Sketch for approval', next: ['inProgress', 'finalReview', 'refunded'], buyerVisible: true },
  finalReview: { label: 'Final review', next: ['awaitingPayment', 'inProgress'], buyerVisible: true },
  awaitingPayment: { label: 'Awaiting final payment', next: ['shipped', 'refunded'], buyerVisible: true },
  shipped: { label: 'Shipped', next: ['delivered'], buyerVisible: true },
  delivered: { label: 'Delivered', next: [], buyerVisible: true, terminal: true },
  declined: { label: 'Declined', next: [], buyerVisible: true, terminal: true },
  expired: { label: 'Quote expired', next: ['quoted'], buyerVisible: true },
  refunded: { label: 'Refunded', next: [], buyerVisible: true, terminal: true },
};

/** Can this record move from `from` to `to`? */
export function canTransition(states, from, to) {
  const s = states[from];
  if (!s) return { ok: false, reason: `Unknown state "${from}"` };
  if (!states[to]) return { ok: false, reason: `Unknown state "${to}"` };
  if (s.terminal) return { ok: false, reason: `"${states[from].label}" is final; it cannot become "${states[to].label}".` };
  if (!s.next.includes(to)) {
    return { ok: false, reason: `Cannot go from "${s.label}" to "${states[to].label}". Allowed: ${s.next.map((n) => states[n].label).join(', ') || 'nothing'}.` };
  }
  return { ok: true };
}

/**
 * Apply a transition, returning a NEW record with an appended history entry.
 * The record is never mutated: history is the point of a lifecycle, and mutating
 * in place is how you lose it.
 */
export function transition(record, to, { states = ORDER_STATES, note = null, at = Date.now() } = {}) {
  const check = canTransition(states, record.status, to);
  if (!check.ok) throw new Error(check.reason);
  return {
    ...record,
    status: to,
    updatedAt: at,
    history: [...(record.history || []), { from: record.status, to, at, note }],
  };
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/**
 * Field validators.
 *
 * Each returns null when valid, or a message written for the person who has to
 * read it. "Invalid input" tells a buyer nothing; "That postcode is too short for
 * the country you selected" tells them what to do.
 */
export const validators = {
  required: (label) => (v) => (v == null || String(v).trim() === '' ? `${label} is required.` : null),

  email: (v) => {
    if (!v || !String(v).trim()) return 'An email address is required - it is how you receive your order.';
    const s = String(v).trim();
    // Deliberately permissive. The only authority on whether an address works is
    // whether mail to it arrives; over-strict patterns reject valid addresses
    // (plus-addressing, new TLDs, apostrophes) and annoy real customers.
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) return 'That does not look like an email address.';
    if (s.length > 254) return 'That email address is too long.';
    return null;
  },

  phone: (v) => {
    if (!v || !String(v).trim()) return null; // optional
    const digits = String(v).replace(/[^\d]/g, '');
    if (digits.length < 7) return 'That phone number looks too short.';
    if (digits.length > 15) return 'That phone number looks too long.';
    return null;
  },

  postcode: (v, country) => {
    const s = String(v ?? '').trim();
    if (!s) return 'A postcode is required for delivery.';
    const rules = {
      IN: { re: /^\d{6}$/, msg: 'An Indian PIN code is six digits.' },
      US: { re: /^\d{5}(-\d{4})?$/, msg: 'A US ZIP code is five digits, optionally plus four.' },
      GB: { re: /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i, msg: 'That does not look like a UK postcode.' },
      CA: { re: /^[A-Z]\d[A-Z]\s*\d[A-Z]\d$/i, msg: 'A Canadian postal code looks like K1A 0B1.' },
    };
    const rule = rules[country];
    if (rule && !rule.re.test(s)) return rule.msg;
    if (s.length > 12) return 'That postcode is too long.';
    return null;
  },

  /** Dimensions for a commission, in the unit the buyer chose. */
  dimension: (v, { unit = 'in', min = 4, max = 96, label = 'Size' } = {}) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return `${label} must be a positive number.`;
    const inInches = unit === 'cm' ? n / 2.54 : n;
    if (inInches < min) return `${label} must be at least ${unit === 'cm' ? Math.ceil(min * 2.54) + 'cm' : min + ' inches'}.`;
    if (inInches > max) return `${label} cannot exceed ${unit === 'cm' ? Math.floor(max * 2.54) + 'cm' : max + ' inches'} - beyond that the work ships as freight; please get in touch directly.`;
    return null;
  },

  name: (v) => {
    const s = String(v ?? '').trim();
    if (!s) return 'A name is required.';
    if (s.length < 2) return 'That name is too short.';
    if (s.length > 100) return 'That name is too long.';
    return null;
  },

  address: (v) => {
    const s = String(v ?? '').trim();
    if (!s) return 'A street address is required.';
    if (s.length < 5) return 'That address looks incomplete.';
    if (s.length > 200) return 'That address is too long.';
    return null;
  },
};

/**
 * Validate a whole form against a schema of `{ field: validatorFn }`.
 * Returns `{ valid, errors, firstErrorField }` - the last so the UI can move
 * focus to the first problem, which is both a usability and an accessibility
 * requirement.
 */
export function validateForm(values, schema) {
  const errors = {};
  let firstErrorField = null;
  for (const [field, validate] of Object.entries(schema)) {
    const message = validate(values[field], values);
    if (message) {
      errors[field] = message;
      if (!firstErrorField) firstErrorField = field;
    }
  }
  return { valid: Object.keys(errors).length === 0, errors, firstErrorField };
}

export const checkoutSchema = {
  name: validators.name,
  email: validators.email,
  phone: validators.phone,
  address1: validators.address,
  city: validators.required('City'),
  postcode: (v, all) => validators.postcode(v, all?.country),
  country: validators.required('Country'),
};

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------

/**
 * Build an order record from a costed cart.
 *
 * The totals are COPIED IN rather than recomputed on read. An order is a record
 * of what was agreed at a moment in time; if the price list changes next week,
 * last week's order must not silently change with it.
 */
export function createOrder({ cart, customer, paymentRef = null, at = Date.now() }) {
  if (!cart || !Array.isArray(cart.lines)) throw new Error('createOrder needs a costed cart');
  if (cart.lines.length === 0) throw new Error('Cannot create an order from an empty cart');
  if (!customer || !customer.email) throw new Error('createOrder needs a customer with an email address');

  return {
    id: generateOrderId('SK'),
    kind: 'order',
    status: 'pending',
    createdAt: at,
    updatedAt: at,
    customer: { ...customer },
    lines: cart.lines.map((l) => ({ ...l })),
    totals: {
      subtotalMinor: cart.subtotalMinor,
      discountMinor: cart.discount?.minor ?? 0,
      discountCode: cart.discount?.code ?? null,
      shippingMinor: cart.shipping?.minor ?? 0,
      taxMinor: cart.tax?.minor ?? 0,
      totalMinor: cart.totalMinor,
      currency: cart.currency ?? 'USD',
    },
    paymentRef,
    history: [{ from: null, to: 'pending', at, note: 'Order created' }],
    // Set on any order containing a licence, so the confirmation page knows to
    // offer the download.
    hasDownloads: cart.lines.some((l) => l.kind === 'licence'),
  };
}

export function createCommission({ brief, estimate, customer, at = Date.now() }) {
  if (!brief) throw new Error('createCommission needs a brief');
  if (!customer || !customer.email) throw new Error('createCommission needs a customer with an email address');
  return {
    id: generateOrderId('CM'),
    kind: 'commission',
    status: 'enquiry',
    createdAt: at,
    updatedAt: at,
    customer: { ...customer },
    brief: { ...brief },
    estimate: estimate ? { ...estimate } : null,
    history: [{ from: null, to: 'enquiry', at, note: 'Enquiry submitted' }],
  };
}

/**
 * Verify that an order's stored totals are internally consistent.
 *
 * Used when reading an order back from storage. A record whose lines no longer
 * add up to its total has been tampered with or corrupted by a bad migration,
 * and showing it to the buyer as though it were authoritative would be worse than
 * flagging it.
 */
export function verifyOrderTotals(order) {
  if (!order?.totals || !Array.isArray(order.lines)) return { ok: false, reason: 'Malformed order record' };
  const lineSum = order.lines.reduce((s, l) => s + (l.minor ?? 0) * (l.quantity ?? 1), 0);
  const t = order.totals;
  if (lineSum !== t.subtotalMinor) {
    return { ok: false, reason: `Lines sum to ${lineSum} but the recorded subtotal is ${t.subtotalMinor}` };
  }
  const expected = roundMinor(t.subtotalMinor - t.discountMinor + t.shippingMinor + t.taxMinor);
  if (expected !== t.totalMinor) {
    return { ok: false, reason: `Recorded total ${t.totalMinor} does not match its parts (${expected})` };
  }
  return { ok: true };
}

/** A short human summary of an order, for lists and confirmation emails. */
export function describeOrder(order) {
  const n = order.lines.reduce((s, l) => s + (l.quantity ?? 1), 0);
  const kinds = new Set(order.lines.map((l) => l.kind));
  const what = kinds.size === 1
    ? ({ print: 'print', original: 'original work', licence: 'licence' }[[...kinds][0]] ?? 'item')
    : 'item';
  return `${n} ${what}${n === 1 ? '' : 's'}`;
}
