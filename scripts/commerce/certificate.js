/**
 * The certificate of authenticity, and the accession code that carries it.
 *
 * =============================================================================
 * WHY THIS EXISTS
 * =============================================================================
 *
 * An order number is a pointer into somebody's database. A museum accession
 * number is not: it is a statement about an object, and a registrar can read one
 * off a label and know what they are holding without asking anyone.
 *
 * This site has no database, so the accession code is built to be read the same
 * way. Everything the certificate asserts about the OBJECT - which work, which
 * kind of acquisition, which number in the edition, and on which day it was
 * recorded - is encoded into the code itself, with a checksum over the lot. A
 * code can therefore be validated, and largely decoded, with nothing but this
 * file. No network, no server, no lookup.
 *
 * What the code does NOT carry is who bought it. That is the order reference
 * (`SK-XXXX-XXXX`, from lib/orders.js), which the certificate prints alongside.
 * The pair is the full record: the accession code says what the object is, the
 * order reference says whose it is.
 *
 * =============================================================================
 * THE ENCODING - version 1
 * =============================================================================
 *
 * PRINTED FORM
 *
 *     AC-XXXX-XXXX-XXXX
 *
 *   `AC` is a literal prefix. The twelve X are Crockford base-32 symbols
 *   (`0123456789ABCDEFGHJKMNPQRSTVWXYZ` - no I, L, O or U, because a person
 *   reads this off a printed page and types it into a form). Hyphens are
 *   cosmetic grouping and are ignored on input.
 *
 *   Twelve symbols carry 60 bits: 50 bits of payload followed by a 10-bit CRC.
 *   Symbols are laid out most-significant first, and each symbol is five bits,
 *   also most-significant first. So the bit stream is simply the concatenation
 *   of the twelve 5-bit symbol values, read left to right off the page.
 *
 * PAYLOAD - 50 bits, most-significant bit first
 *
 *     bits  49..46   version       4   currently 1. A different version number
 *                                      means a different layout; decoders that
 *                                      do not know it must say so rather than
 *                                      guess.
 *     bits  45..43   kind          3   see ACCESSION_KINDS below
 *     bits  42..27   work          16  fingerprint of the work's slug
 *     bits  26..15   unit          12  meaning depends on kind:
 *                                        edition  -> the number in the edition
 *                                        licence  -> delivered long edge in
 *                                                    units of 32 pixels
 *                                        anything else -> 0
 *     bits  14..0    day           15  whole days since 1 January 2020 UTC.
 *                                      15 bits reaches the year 2109; the
 *                                      encoder refuses a date outside it rather
 *                                      than wrapping silently.
 *
 * THE WORK FINGERPRINT
 *
 *   FNV-1a, 32-bit, over the UTF-16 code units of the slug taken low byte then
 *   high byte (slugs are ASCII, so in practice one byte per character), folded
 *   to 16 bits by XOR-ing the two halves together.
 *
 *   Sixteen bits is a fingerprint, not an identifier: it confirms a candidate
 *   slug and cannot reconstruct one. That is the right trade here. A decoder
 *   resolves it by hashing every slug in the catalogue - which ships with the
 *   site, so this is still an offline operation - and reporting a match. With
 *   twenty-four works in the catalogue the chance of a false match against a
 *   corrupted code is about 24/65536, and the CRC has already rejected the
 *   corrupted code long before that.
 *
 * THE CHECKSUM - 10 bits
 *
 *   CRC-10 over the 50 payload bits. Polynomial x^10 + x^9 + x^5 + x^4 + x + 1
 *   (0x633; 0x233 once the implicit top bit is dropped), register preset to all
 *   ones so that leading zeros are not invisible, no final inversion, no
 *   reflection. Computed MSB-first over the payload followed by ten zero bits.
 *
 *   Chosen over a single Crockford check symbol because the errors that actually
 *   happen when a person retypes a code are single-symbol substitutions and
 *   adjacent transpositions, and a 10-bit CRC catches every one of them: any
 *   burst of ten bits or fewer is detected with certainty, and the polynomial
 *   has (x + 1) as a factor, so every odd number of bit errors is caught too.
 *   Random garbage passes with probability 1/1024.
 *
 * DETERMINISM
 *
 *   The code is a pure function of (kind, slug, unit, day). Re-rendering the
 *   certificate a year later produces the same code, which is the whole point -
 *   there is nowhere to store it.
 *
 *   Two identical objects recorded on the same day therefore carry the same
 *   accession code. For a numbered edition that cannot happen, because the
 *   number is in the code. For a licence it can, and it is correct that it does:
 *   the same grant of the same file at the same size is the same object. The
 *   order reference on the certificate is what separates the two buyers.
 */

import { workBySlug, works } from '../../data/catalogue.js';
import { normaliseOrderId } from '../lib/orders.js';
import {
  formatMoney, cmToInches, CM_PER_INCH,
  PRINT_MATERIALS, FRAME_OPTIONS, MOUNT_OPTIONS, LICENCE_TIERS,
} from '../lib/pricing.js';

// ---------------------------------------------------------------------------
// Alphabet and bit plumbing
// ---------------------------------------------------------------------------

/** Crockford's base 32. Shared with lib/orders.js for the same reason. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const SYMBOL_VALUE = new Map(Array.from(ALPHABET, (c, i) => [c, i]));

export const ACCESSION_PREFIX = 'AC';
export const ACCESSION_VERSION = 1;

/** 1 January 2020, UTC. Day zero. */
export const ACCESSION_EPOCH = Date.UTC(2020, 0, 1);
const MS_PER_DAY = 86400000;
const MAX_DAY = 0x7fff;              // 32767 days ≈ 2109-09-17

const PAYLOAD_BITS = 50;
const CHECK_BITS = 10;

/** The printed shape, once hyphens and case have been normalised away. */
const ACCESSION_PATTERN = /^AC-[0-9ABCDEFGHJKMNPQRSTVWXYZ]{4}-[0-9ABCDEFGHJKMNPQRSTVWXYZ]{4}-[0-9ABCDEFGHJKMNPQRSTVWXYZ]{4}$/;

/**
 * What a code can describe.
 *
 * The index IS the wire value; these are frozen once published. A new kind is
 * appended, never inserted, and never renumbered - an old certificate in
 * somebody's file must still decode to what it said when it was printed.
 */
export const ACCESSION_KINDS = [
  { value: 0, id: 'original', label: 'Unique original', unit: 'none' },
  { value: 1, id: 'edition', label: 'Numbered edition', unit: 'edition' },
  { value: 2, id: 'open', label: 'Open edition', unit: 'none' },
  { value: 3, id: 'licence-personal', label: 'Personal licence', unit: 'pixels', tier: 'personal' },
  { value: 4, id: 'licence-commercial', label: 'Commercial licence', unit: 'pixels', tier: 'commercial' },
  { value: 5, id: 'licence-extended', label: 'Extended commercial licence', unit: 'pixels', tier: 'extended' },
  { value: 6, id: 'licence-editorial', label: 'Editorial licence', unit: 'pixels', tier: 'editorial' },
  { value: 7, id: 'commission', label: 'Commission', unit: 'none' },
];

const KIND_BY_TIER = {
  personal: 3, commercial: 4, extended: 5, editorial: 6,
  // A watermarked preview is free and is not an acquisition; if one ever reaches
  // this code it is recorded as a personal licence rather than being refused,
  // because a certificate that cannot be issued is worse than one that overstates
  // a free file. The certificate body prints the tier name from the order line.
  preview: 3,
};

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

/** Push `width` bits of `value`, most significant first. */
function pushBits(bits, value, width) {
  for (let i = width - 1; i >= 0; i--) bits.push((value >>> i) & 1);
}

function readBits(bits, offset, width) {
  let v = 0;
  for (let i = 0; i < width; i++) v = (v << 1) | bits[offset + i];
  return v >>> 0;
}

/**
 * CRC-10, MSB first, register preset to all ones.
 * See the header comment for why this shape and not a Crockford check symbol.
 */
const CRC10_POLY = 0x233;
export function crc10(bits) {
  let reg = 0x3ff;
  const n = bits.length;
  for (let i = 0; i < n + CHECK_BITS; i++) {
    const b = i < n ? bits[i] : 0;
    const top = (reg >>> 9) & 1;
    reg = ((reg << 1) | b) & 0x3ff;
    if (top) reg ^= CRC10_POLY;
  }
  return reg;
}

function bitsToSymbols(bits) {
  let out = '';
  for (let i = 0; i < bits.length; i += 5) out += ALPHABET[readBits(bits, i, 5)];
  return out;
}

// ---------------------------------------------------------------------------
// The work fingerprint
// ---------------------------------------------------------------------------

/**
 * FNV-1a folded to 16 bits. See the header for what this does and does not
 * promise.
 */
export function workFingerprint(slug) {
  let h = 0x811c9dc5;
  const s = String(slug ?? '');
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h = (Math.imul(h ^ (c & 0xff), 0x01000193)) >>> 0;
    if (c > 0xff) h = (Math.imul(h ^ ((c >>> 8) & 0xff), 0x01000193)) >>> 0;
  }
  return ((h >>> 16) ^ (h & 0xffff)) & 0xffff;
}

/**
 * Every catalogue slug whose fingerprint matches. Normally one; the header
 * explains why more than one is possible and why it is not a problem in
 * practice. Returned as a list rather than a single value so the caller can
 * say "one of these two works" instead of picking arbitrarily.
 */
export function worksMatchingFingerprint(fp, pool = works) {
  return pool.filter((w) => workFingerprint(w.slug) === fp);
}

// ---------------------------------------------------------------------------
// Days
// ---------------------------------------------------------------------------

/** The UTC day index for a timestamp. UTC, so the code is the same everywhere. */
export function dayIndexFor(timestamp) {
  const d = new Date(timestamp);
  const utcMidnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return Math.floor((utcMidnight - ACCESSION_EPOCH) / MS_PER_DAY);
}

/** Back to a Date at UTC midnight. */
export function dateForDayIndex(day) {
  return new Date(ACCESSION_EPOCH + day * MS_PER_DAY);
}

/**
 * The record date, spelled out. Formatted in UTC so that it always agrees with
 * the day encoded in the accession code - a buyer in Bengaluru reading a code
 * issued at 06:00 local should not see a date one day off the one the code
 * decodes to.
 */
export function formatRecordDate(timestampOrDate) {
  const d = timestampOrDate instanceof Date ? timestampOrDate : new Date(timestampOrDate);
  try {
    return new Intl.DateTimeFormat('en-GB', {
      day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
    }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

// ---------------------------------------------------------------------------
// Encode
// ---------------------------------------------------------------------------

/**
 * Build an accession code.
 *
 * @param {object} spec
 * @param {number} spec.kind   one of ACCESSION_KINDS[].value
 * @param {string} spec.slug   the work's catalogue slug
 * @param {number} [spec.unit] edition number, or long edge in pixels for a
 *                             licence - the caller passes pixels and this
 *                             divides; see the header
 * @param {number} [spec.at]   timestamp of the record
 * @returns {string} `AC-XXXX-XXXX-XXXX`
 */
export function encodeAccessionCode({ kind, slug, unit = 0, at = Date.now() }) {
  const meta = ACCESSION_KINDS[kind];
  if (!meta) throw new Error(`Unknown accession kind ${kind}`);

  const day = dayIndexFor(at);
  if (day < 0 || day > MAX_DAY) {
    throw new Error(`Accession dates run from 2020-01-01 to ${dateForDayIndex(MAX_DAY).toISOString().slice(0, 10)}; ${new Date(at).toISOString().slice(0, 10)} is outside that.`);
  }

  let unitField = 0;
  if (meta.unit === 'edition') unitField = clamp(Math.round(unit), 0, 4095);
  else if (meta.unit === 'pixels') unitField = clamp(Math.round(unit / 32), 0, 4095);

  const bits = [];
  pushBits(bits, ACCESSION_VERSION, 4);
  pushBits(bits, kind, 3);
  pushBits(bits, workFingerprint(slug), 16);
  pushBits(bits, unitField, 12);
  pushBits(bits, day, 15);

  const check = crc10(bits);
  pushBits(bits, check, CHECK_BITS);

  const symbols = bitsToSymbols(bits);
  return `${ACCESSION_PREFIX}-${symbols.slice(0, 4)}-${symbols.slice(4, 8)}-${symbols.slice(8, 12)}`;
}

// ---------------------------------------------------------------------------
// Normalise and decode
// ---------------------------------------------------------------------------

/**
 * Repair a code typed by a person and put it back into printed form.
 *
 * Case, whitespace, any flavour of dash, and the four substitutions Crockford's
 * alphabet exists to prevent (O for 0, I and L for 1, U for V) are all fixed
 * rather than rejected. The prefix is handled before the substitutions run,
 * because otherwise the L in a mistyped prefix would be rewritten into a 1.
 *
 * Returns null when there is nothing recoverable - not when the checksum fails.
 * A wrong checksum is a DIFFERENT and much more useful message, so it is
 * deliberately not detected here.
 */
export function normaliseAccessionCode(input) {
  if (typeof input !== 'string') return null;
  let s = input.trim().toUpperCase().replace(/[\s‐-―_.]/g, '').replace(/-/g, '');
  if (s.startsWith(ACCESSION_PREFIX)) s = s.slice(ACCESSION_PREFIX.length);
  else return null;
  s = s.replace(/O/g, '0').replace(/[IL]/g, '1').replace(/U/g, 'V');
  if (s.length !== 12) return null;
  if (!/^[0-9ABCDEFGHJKMNPQRSTVWXYZ]{12}$/.test(s)) return null;
  const code = `${ACCESSION_PREFIX}-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
  return ACCESSION_PATTERN.test(code) ? code : null;
}

/**
 * Progressive input masking, for the provenance field.
 *
 * Returns `{ value, caret }` so the caller can put the cursor back where the
 * typist expects it.
 *
 * THE HARD PART IS THE PREFIX, AND IT IS NOT OBVIOUS
 *
 * The field supplies `AC-` for you, which is kind right up until somebody types
 * the prefix themselves. Then the mask sees `AC` at the front and cannot tell
 * whether those two characters are the prefix it added, the prefix the user
 * typed, or the first two symbols of a code whose payload happens to begin AC —
 * and every naive rule gets one of those three wrong. Stripping unconditionally
 * eats the first two symbols of a pasted payload; never stripping turns a typed
 * `AC2FTX` into `AC-AC2F`.
 *
 * So the caller says whether the field ALREADY showed the prefix on the previous
 * keystroke, which resolves the ambiguity exactly:
 *
 *   raw === ""    -> empty
 *   raw === "A"   -> "A", untouched. The user is mid-way through typing the
 *                    prefix and must be allowed to finish it.
 *   raw === "AC"  -> "AC-". The prefix is complete; the body starts now.
 *   otherwise     -> the leading AC belongs to the prefix if the field was
 *                    already showing one, or if there is more input than a bare
 *                    payload could account for (more than twelve symbols).
 *                    Otherwise it is payload and is left alone.
 *
 * That last clause is what makes pasting a bare twelve-symbol payload beginning
 * `AC` work, while pasting a full `AC-ACXX-...` still strips correctly.
 *
 * As it happens, no version-1 code can have a payload beginning `AC`: the first
 * symbol carries the four version bits and the top bit of the kind, so for
 * version 1 it is always `2` or `3` and never a letter. The rule above is kept
 * anyway — it costs one comparison, and a version 2 with a different layout
 * would otherwise reintroduce the bug silently.
 *
 * `deleting` exists because backspacing into `AC-` would otherwise be a trap:
 * the mask would re-add the hyphen forever and the field could never be cleared.
 * Deleting down to the prefix clears the whole field, which is the right answer,
 * since the prefix is not something the user put there.
 *
 * @param {string} value        the field's current raw value
 * @param {number} [caret]      the current selection start
 * @param {object} [opts]
 * @param {boolean} [opts.hasPrefix] the PREVIOUS value already began "AC-"
 * @param {boolean} [opts.deleting]  this input event removed characters
 */
export function maskAccessionInput(value, caret = value.length, { hasPrefix = false, deleting = false } = {}) {
  const significantBefore = countSignificant(String(value).slice(0, caret));
  const raw = String(value).toUpperCase().replace(/[^0-9A-Z]/g, '');

  if (raw === '' || (deleting && raw.length <= 2)) return { value: '', caret: 0 };
  if (raw === 'A') return { value: 'A', caret: 1 };
  if (raw === 'AC') return { value: `${ACCESSION_PREFIX}-`, caret: 3 };

  const strip = raw.startsWith(ACCESSION_PREFIX) && (hasPrefix || raw.length > 12);
  let body = strip ? raw.slice(2) : raw;

  // Repair the ambiguous characters, then drop anything the alphabet cannot
  // represent rather than leaving a symbol in the field that can never validate.
  body = body
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
    .replace(/U/g, 'V')
    .replace(/[^0-9ABCDEFGHJKMNPQRSTVWXYZ]/g, '')
    .slice(0, 12);

  const groups = [body.slice(0, 4), body.slice(4, 8), body.slice(8, 12)].filter((g) => g.length);
  const out = groups.length ? `${ACCESSION_PREFIX}-${groups.join('-')}` : `${ACCESSION_PREFIX}-`;

  // Where the caret goes. If the prefix was supplied rather than typed, two
  // characters exist in the output that were never in the input, and the count
  // has to allow for them or the cursor jumps backwards into the prefix.
  const target = strip ? significantBefore : significantBefore + 2;
  let seen = 0;
  let pos = out.length;
  for (let i = 0; i < out.length; i++) {
    if (seen >= target) { pos = i; break; }
    if (/[0-9A-Z]/.test(out[i])) seen++;
  }
  return { value: out, caret: pos };
}

function countSignificant(s) {
  return String(s).toUpperCase().replace(/[^0-9A-Z]/g, '').length;
}

/**
 * Decode and validate. This is the whole offline verifier.
 *
 * Returns a discriminated result rather than throwing, because every failure
 * here has a different thing to say to the person who typed it:
 *
 *   { ok: false, fault: 'empty' | 'shape' | 'checksum' | 'version' | 'kind',
 *     reason: <a sentence for a human> }
 *   { ok: true, code, version, kind, kindId, kindLabel, fingerprint, unit,
 *     editionNumber, longEdgePx, day, date, candidates }
 */
export function decodeAccessionCode(input, { pool = works } = {}) {
  if (input == null || String(input).trim() === '') {
    return { ok: false, fault: 'empty', reason: 'Enter an accession code to look one up.' };
  }
  const code = normaliseAccessionCode(input);
  if (!code) {
    const cleaned = String(input).toUpperCase().replace(/[^0-9A-Z]/g, '');
    let reason = 'An accession code is the letters AC followed by twelve characters, printed as AC-XXXX-XXXX-XXXX.';
    if (!cleaned.startsWith('AC')) {
      if (/^(SK|CM)/.test(cleaned)) {
        reason = 'That is an order reference, not an accession code. Order references begin SK or CM and are shorter.';
      } else {
        reason = 'An accession code begins with the letters AC.';
      }
    } else if (cleaned.length - 2 < 12) {
      reason = `That code is ${12 - (cleaned.length - 2)} character${12 - (cleaned.length - 2) === 1 ? '' : 's'} short. An accession code has twelve after the AC.`;
    } else if (cleaned.length - 2 > 12) {
      reason = `That code is ${(cleaned.length - 2) - 12} character${(cleaned.length - 2) - 12 === 1 ? '' : 's'} too long. An accession code has twelve after the AC.`;
    }
    return { ok: false, fault: 'shape', reason, code: null };
  }

  const symbols = code.slice(3).replace(/-/g, '');
  const bits = [];
  for (const ch of symbols) pushBits(bits, SYMBOL_VALUE.get(ch), 5);

  const payload = bits.slice(0, PAYLOAD_BITS);
  const given = readBits(bits, PAYLOAD_BITS, CHECK_BITS);
  const expected = crc10(payload);
  if (given !== expected) {
    return {
      ok: false, fault: 'checksum', code,
      reason: 'That code is the right shape but its last two characters do not agree with the rest of it, so at least one character has been mistyped. Check it against the certificate and try again.',
    };
  }

  const version = readBits(payload, 0, 4);
  if (version !== ACCESSION_VERSION) {
    return {
      ok: false, fault: 'version', code, version,
      reason: `That code is valid but was issued under accession format ${version}; this page reads format ${ACCESSION_VERSION}. Please write to the studio and quote it in full.`,
    };
  }

  const kind = readBits(payload, 4, 3);
  const fingerprint = readBits(payload, 7, 16);
  const unit = readBits(payload, 23, 12);
  const day = readBits(payload, 35, 15);

  const meta = ACCESSION_KINDS[kind];
  const candidates = worksMatchingFingerprint(fingerprint, pool);

  return {
    ok: true,
    code,
    version,
    kind,
    kindId: meta.id,
    kindLabel: meta.label,
    tier: meta.tier ?? null,
    fingerprint,
    unit,
    editionNumber: meta.unit === 'edition' ? unit : null,
    longEdgePx: meta.unit === 'pixels' ? unit * 32 : null,
    day,
    date: dateForDayIndex(day),
    candidates,
  };
}

/**
 * A sentence describing what a valid code says about itself, independent of
 * whether any record for it exists. This is the payoff of encoding rather than
 * indexing: even a code from a browser that has never seen this site can be
 * read back.
 */
export function describeAccessionCode(decoded) {
  if (!decoded?.ok) return null;
  const parts = [];
  const work = decoded.candidates[0];
  parts.push(work ? `${work.title}, ${work.year}` : 'a work that is not in the current catalogue');
  if (decoded.editionNumber && work?.edition?.size) parts.push(`number ${decoded.editionNumber} of ${work.edition.size}`);
  else if (decoded.editionNumber) parts.push(`number ${decoded.editionNumber} in its edition`);
  if (decoded.longEdgePx) parts.push(`delivered at about ${decoded.longEdgePx.toLocaleString()} pixels on the long edge`);
  return `${decoded.kindLabel}: ${parts.join(', ')}, recorded on ${formatRecordDate(decoded.date)}.`;
}

// ---------------------------------------------------------------------------
// Building a certificate from an order line
// ---------------------------------------------------------------------------

/**
 * Work out which accession kind an order line is.
 *
 * Cart lines are written by the bench, the wall label and the download studio,
 * and this module owns none of them. So it reads the documented line shape
 * (`kind`, `slug`, `meta`) and falls back through the plausible spellings rather
 * than assuming one. A line it genuinely cannot classify is recorded as an open
 * edition, which is the least specific claim available - overstating a work as
 * numbered when it is not would be a lie on a certificate.
 */
function kindForLine(line, work) {
  if (line.kind === 'licence') {
    const tier = line.meta?.tier ?? line.meta?.tierId ?? line.licenceTier ?? 'personal';
    return KIND_BY_TIER[tier] ?? 3;
  }
  if (line.kind === 'original') return 0;
  if (line.kind === 'commission') return 7;
  if (line.kind === 'print') {
    const numbered = editionNumberFor(line, work);
    return numbered ? 1 : 2;
  }
  return 2;
}

/**
 * The size of the edition this line came from.
 *
 * The LINE's own snapshot wins over the catalogue. An order records what was
 * agreed at a moment in time; if the edition is later reissued at a different
 * size, last year's certificate must not quietly change to match.
 */
function editionSizeFor(line, work) {
  const m = line.meta ?? {};
  const fromLine = Number(m.editionSize);
  if (Number.isFinite(fromLine) && fromLine > 0) return Math.round(fromLine);
  return work?.edition?.size ?? null;
}

/**
 * The number in the edition.
 *
 * Neither the cart nor the bench stamps a number onto the line — they record
 * `sold`, the count BEFORE this sale, which is the honest thing for them to hold
 * because the number is only decided when the order is placed. So the number is
 * that count plus one, taken from the line's snapshot in preference to the
 * catalogue for the same reason as the size above.
 *
 * This is also what makes the accession code stable: `sold` is frozen inside the
 * order, so regenerating the catalogue cannot change a code that has already been
 * printed on somebody's certificate.
 */
function editionNumberFor(line, work) {
  const m = line.meta ?? {};
  const explicit = m.editionNumber ?? m.edition ?? line.editionNumber;
  if (Number.isFinite(Number(explicit)) && Number(explicit) > 0) return Math.round(Number(explicit));

  const size = editionSizeFor(line, work);
  const sold = Number.isFinite(Number(m.sold)) ? Number(m.sold) : work?.edition?.sold;
  if (size && Number.isFinite(sold)) return Math.min(size, sold + 1);
  return null;
}

/** The delivered long edge in pixels, for a licence line. */
function longEdgeFor(line, work) {
  const m = line.meta ?? {};
  const w = Number(m.width ?? m.widthPx ?? m.pixelWidth ?? line.widthPx);
  const h = Number(m.height ?? m.heightPx ?? m.pixelHeight ?? line.heightPx);
  if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) return Math.max(w, h);
  const le = Number(m.longEdge ?? line.longEdge);
  if (Number.isFinite(le) && le > 0) return Math.round(le);
  if (work?.pixels) return Math.max(work.pixels.width, work.pixels.height);
  return 0;
}

/** Delivered pixel dimensions for a licence line, or null. */
export function licencePixelsFor(line, work) {
  const m = line.meta ?? {};
  const w = Number(m.width ?? m.widthPx ?? m.pixelWidth ?? line.widthPx);
  const h = Number(m.height ?? m.heightPx ?? m.pixelHeight ?? line.heightPx);
  if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
    return { width: Math.round(w), height: Math.round(h) };
  }
  const le = Number(m.longEdge ?? line.longEdge);
  if (work?.pixels && Number.isFinite(le) && le > 0) {
    const aspect = work.pixels.width / work.pixels.height;
    return aspect >= 1
      ? { width: Math.round(le), height: Math.round(le / aspect) }
      : { width: Math.round(le * aspect), height: Math.round(le) };
  }
  if (work?.pixels) return { width: work.pixels.width, height: work.pixels.height };
  return null;
}

/**
 * How the object should be described in the "materials" line of a certificate.
 * Prints get the substrate they were ordered on; originals get the catalogue's
 * own medium; licences get the file, described as a file.
 */
function materialsFor(line, work, pixels) {
  const m = line.meta ?? {};

  if (line.kind === 'licence') {
    const px = pixels ? `${pixels.width.toLocaleString()} × ${pixels.height.toLocaleString()} pixels` : 'full resolution';
    const format = String(m.format ?? 'jpeg').toUpperCase();
    return `Digital file, ${format}, RGB, ${px}`;
  }

  if (line.kind === 'print') {
    // Two units build print lines and they carry different amounts of detail:
    // one writes a display name alongside the option id, the other writes only
    // the id. Resolving the id through the option table means a certificate
    // reads "Giclée on cotton rag" either way, rather than "giclee".
    const named = (table, id, name) => {
      if (name) return String(name);
      if (!id || id === 'none') return null;
      return table[id]?.name ?? String(id);
    };
    // Some option names already carry their noun ("Gallery mount", "Walnut
    // float frame") and some do not ("Walnut"). Appending unconditionally gives
    // "Gallery mount mount", which on a certificate is simply embarrassing.
    const words = (s) => s.toLowerCase().split(/[^a-z]+/).filter(Boolean);
    const withNoun = (name, noun) =>
      (words(name).includes(noun) ? name : `${name} ${noun}`);

    const bits = [];
    const material = named(PRINT_MATERIALS, m.material, m.materialName);
    const mount = named(MOUNT_OPTIONS, m.mount, m.mountName);
    const frame = named(FRAME_OPTIONS, m.frame, m.frameName);

    if (material) bits.push(material);
    // "No mount" and "Unframed" are real, chosen options. They are stated as the
    // absence they are, not appended as "No mount mount".
    if (mount && words(mount)[0] !== 'no') bits.push(withNoun(mount, 'mount'));
    if (frame && !/^(no|un)/i.test(frame)) bits.push(withNoun(frame, 'frame'));
    else bits.push('unframed');

    return bits.length ? bits.join(', ') : 'Archival pigment print';
  }

  return work?.medium ?? 'Mixed media';
}

/** Physical size, both units, for whatever kind of object this is. */
function dimensionsFor(line, work) {
  const m = line.meta ?? {};
  const wIn = Number(m.widthInches ?? line.widthInches);
  const hIn = Number(m.heightInches ?? line.heightInches);
  if (Number.isFinite(wIn) && Number.isFinite(hIn) && wIn > 0 && hIn > 0) {
    return {
      cm: `${round1(wIn * CM_PER_INCH)} × ${round1(hIn * CM_PER_INCH)} cm`,
      inches: `${round1(wIn)} × ${round1(hIn)} in`,
    };
  }
  if (work?.dimensionsCm) {
    const { width, height } = work.dimensionsCm;
    return {
      cm: `${round1(width)} × ${round1(height)} cm`,
      inches: `${round1(cmToInches(width))} × ${round1(cmToInches(height))} in`,
    };
  }
  return null;
}

const round1 = (n) => (n >= 100 ? String(Math.round(n)) : String(Math.round(n * 10) / 10));

/**
 * Build the certificate for one line of an order.
 *
 * Returns a flat, already-formatted object. The route renders it and the JSON
 * export serialises it; neither has to know anything about bit layouts.
 */
export function buildCertificate(order, line, { currency = null } = {}) {
  const work = workBySlug(line.slug) ?? null;
  const kind = kindForLine(line, work);
  const meta = ACCESSION_KINDS[kind];
  const editionNumber = meta.unit === 'edition' ? editionNumberFor(line, work) : null;
  const pixels = line.kind === 'licence' ? licencePixelsFor(line, work) : null;
  const longEdge = meta.unit === 'pixels' ? longEdgeFor(line, work) : 0;

  const code = encodeAccessionCode({
    kind,
    slug: line.slug ?? line.id ?? 'unknown',
    unit: meta.unit === 'edition' ? (editionNumber ?? 0) : longEdge,
    at: order.createdAt,
  });

  const editionSize = editionSizeFor(line, work);
  let editionText;
  if (kind === 0) editionText = 'Unique. There is one.';
  else if (kind === 1) editionText = editionSize ? `Number ${editionNumber} in an edition of ${editionSize}` : `Number ${editionNumber}`;
  else if (kind === 2) editionText = 'Open edition. Not numbered.';
  else if (kind === 7) editionText = 'Commissioned. Unique.';
  else {
    const tierName = line.meta?.tierName ?? LICENCE_TIERS[line.meta?.tier]?.name ?? null;
    editionText = tierName
      ? `${tierName} licence. The grant is recorded; the file is not numbered.`
      : 'Licensed file. The grant is recorded; the file is not numbered.';
  }

  const cur = currency ?? order.totals?.currency ?? 'USD';

  return {
    code,
    kind,
    kindId: meta.id,
    kindLabel: meta.label,
    lineId: line.id ?? null,
    slug: line.slug ?? null,
    title: work?.title ?? line.title ?? 'Untitled',
    seriesName: work?.seriesName ?? null,
    year: work?.year ?? null,
    statement: work?.statement ?? null,
    materials: materialsFor(line, work, pixels),
    dimensions: dimensionsFor(line, work),
    pixels,
    // The file format the buyer chose in the download studio, if the line
    // recorded one. Only 'png', 'jpeg' and 'webp' can actually be produced in a
    // browser; the accession page says so plainly rather than silently
    // substituting one for another.
    format: line.kind === 'licence' ? String(line.meta?.format ?? 'jpeg').toLowerCase() : null,
    editionNumber,
    editionSize,
    editionText,
    quantity: line.quantity ?? 1,
    priceMinor: (line.minor ?? 0) * (line.quantity ?? 1),
    priceFormatted: formatMoney((line.minor ?? 0) * (line.quantity ?? 1), cur),
    currency: cur,
    recordedAt: order.createdAt,
    recordedOn: formatRecordDate(order.createdAt),
    orderRef: order.id,
    work,
  };
}

/** Every certificate in an order, in the order the lines were bought. */
export function buildCertificates(order) {
  if (!order || !Array.isArray(order.lines)) return [];
  return order.lines.map((line) => buildCertificate(order, line));
}

// ---------------------------------------------------------------------------
// Delivery expectation
// ---------------------------------------------------------------------------

/**
 * What happens next, per kind.
 *
 * Written as a range of working days rather than a date, because a date this
 * site cannot keep is worse than a range it can. Freight for anything over a
 * metre is quoted separately and says so.
 */
export function deliveryExpectation(certificates) {
  const kinds = new Set(certificates.map((c) => c.kindId));
  const out = [];
  if (kinds.has('original') || kinds.has('commission')) {
    out.push({
      heading: 'The original',
      body: 'Crated flat or rolled in a rigid tube, depending on size and whether it is stretched. The studio writes within two working days to agree the method and confirm the freight cost before anything is dispatched. Allow ten to fifteen working days from that agreement.',
    });
  }
  if (kinds.has('edition') || kinds.has('open')) {
    out.push({
      heading: 'The print',
      body: 'Printed to order in Bengaluru, then left to cure for forty-eight hours before it is packed. Unframed prints ship rolled in a tube; framed prints ship flat in a corner-braced carton. Five to seven working days to dispatch, plus carriage.',
    });
  }
  if ([...kinds].some((k) => k.startsWith('licence'))) {
    out.push({
      heading: 'The file',
      body: 'Rendered in this browser, from the master, at the size on the licence. It is ready as soon as you ask for it below. Keep your own backup: this page can rebuild the file only while the record is still in this browser.',
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The keepable copy
// ---------------------------------------------------------------------------

/**
 * The accession record as JSON.
 *
 * Deliberately verbose. This file may be opened years from now by somebody with
 * no access to this site, so it carries the encoding rules with it rather than
 * assuming they can be looked up.
 */
export function certificateRecordJson(order, certificates, verification) {
  return {
    record: 'Saksham — accession record',
    issuedBy: 'Studio Saksham, Bengaluru',
    exportedAt: new Date().toISOString(),
    orderReference: order.id,
    recordedAt: new Date(order.createdAt).toISOString(),
    status: order.status,
    statusHistory: (order.history ?? []).map((h) => ({ ...h, at: new Date(h.at).toISOString() })),
    customer: {
      name: order.customer?.name ?? null,
      email: order.customer?.email ?? null,
      address: [order.customer?.address1, order.customer?.address2, order.customer?.city, order.customer?.postcode, order.customer?.country]
        .filter(Boolean).join(', ') || null,
    },
    items: certificates.map((c) => ({
      accessionCode: c.code,
      kind: c.kindId,
      kindLabel: c.kindLabel,
      work: c.title,
      workSlug: c.slug,
      series: c.seriesName,
      year: c.year,
      materials: c.materials,
      dimensions: c.dimensions,
      pixels: c.pixels,
      edition: c.editionText,
      quantity: c.quantity,
      amountMinor: c.priceMinor,
      amount: c.priceFormatted,
    })),
    totals: order.totals ?? null,
    totalsVerified: verification?.ok ?? null,
    totalsProblem: verification?.ok ? null : (verification?.reason ?? null),
    payment: 'Simulated. This site takes no payment and no money has moved. See the note on the accession page.',
    accessionCodeFormat: {
      version: ACCESSION_VERSION,
      printed: 'AC-XXXX-XXXX-XXXX',
      alphabet: ALPHABET,
      alphabetNote: "Crockford base 32: no I, L, O or U. On input, O reads as 0, I and L as 1, U as V.",
      bits: '12 symbols × 5 bits = 60: a 50-bit payload followed by a 10-bit CRC, most significant bit first.',
      payload: [
        'bits 49..46  version, 4 bits',
        'bits 45..43  kind, 3 bits (0 original, 1 numbered edition, 2 open edition, 3 personal licence, 4 commercial licence, 5 extended licence, 6 editorial licence, 7 commission)',
        'bits 42..27  work fingerprint, 16 bits: FNV-1a 32-bit over the slug, folded by XOR of its halves',
        'bits 26..15  unit, 12 bits: edition number, or licence long edge in units of 32 pixels, or zero',
        'bits 14..0   day, 15 bits: whole days since 2020-01-01 UTC (not the Unix epoch)',
      ],
      checksum: 'CRC-10, polynomial x^10+x^9+x^5+x^4+x+1 (0x633), register preset to all ones, MSB first, no final inversion.',
      verifying: 'Any implementation of the above can validate a code with no network and no database. Resolving the work fingerprint additionally needs the catalogue, which ships with the site.',
    },
  };
}

/**
 * Accept either kind of reference in one field.
 * Returns `{ type: 'order' | 'accession' | null, value }`.
 */
export function classifyReference(input) {
  const order = normaliseOrderId(input);
  if (order) return { type: 'order', value: order };
  const accession = normaliseAccessionCode(input);
  if (accession) return { type: 'accession', value: accession };
  return { type: null, value: null };
}
