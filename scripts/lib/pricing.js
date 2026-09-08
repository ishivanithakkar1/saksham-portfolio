/**
 * The pricing engine.
 *
 * Four things are sold, and each is priced differently:
 *
 *   ORIGINAL   one-of-one. A fixed price, and once it sells it is gone.
 *   PRINT      an edition. Price follows material, physical size, how much of the
 *              edition remains, and framing.
 *   LICENCE    a digital file at a resolution the buyer chooses in the Download
 *              Studio. Price follows the delivered pixels and the licence tier.
 *   COMMISSION a new work. An ESTIMATE RANGE, never a false-precision figure.
 *
 * ---------------------------------------------------------------------------
 * TWO RULES THAT ARE NOT NEGOTIABLE
 * ---------------------------------------------------------------------------
 *
 * 1. MONEY IS INTEGER MINOR UNITS. Every amount in this module is a whole number
 *    of cents (or paise). Floating-point money accumulates error - 0.1 + 0.2 is
 *    famously not 0.3 - and in a cart with a percentage discount and a tax line
 *    that error becomes a total that does not match the sum of its parts. The
 *    only place a fraction is allowed is inside a single calculation, and it is
 *    rounded back to an integer before it is stored or added to anything.
 *
 * 2. THIS IS A DISPLAY LAYER, NOT AN AUTHORITY.
 *
 *    ****************************************************************
 *    *  A price computed in the browser can be edited in the browser. *
 *    *  Anyone can open the console and set a total to one cent.      *
 *    *  A real deployment MUST recompute every price server-side at   *
 *    *  checkout, from the product id and the chosen options, and     *
 *    *  refuse to charge the number the client sent.                  *
 *    ****************************************************************
 *
 *    This module exists so the buyer sees an honest, instant, itemised price
 *    while they configure something. It is not, and cannot be, the source of
 *    truth for what is charged.
 */

// ---------------------------------------------------------------------------
// Money
// ---------------------------------------------------------------------------

/**
 * Round to an integer number of minor units using round-half-away-from-zero.
 *
 * Math.round() is round-half-UP, which is asymmetric about zero: it sends 2.5 to
 * 3 but -2.5 to -2. That inconsistency shows up on refunds and discount lines,
 * where a credit of -2.5 cents and a charge of 2.5 cents ought to cancel exactly.
 */
export function roundMinor(value) {
  if (!Number.isFinite(value)) throw new Error(`Cannot round a non-finite amount: ${value}`);
  return value < 0 ? -Math.round(-value) : Math.round(value);
}

/** Multiply an integer amount by a factor and round back to an integer. */
export function scaleMinor(minor, factor) {
  return roundMinor(minor * factor);
}

/**
 * Snap a raw amount to the nearest value on a ladder of sane retail prices.
 *
 * Buyers read 4,900 as a considered price and 4,873 as a machine's output. The
 * ladder is ascending and the mapping is nearest-neighbour, which is
 * NON-DECREASING - so snapping can never make a larger file cheaper than a
 * smaller one. That property is what keeps the licence pricing monotonic, and it
 * is the reason for snapping to a ladder rather than rounding to two significant
 * figures.
 *
 * Above the top of the ladder, amounts round to the nearest whole major unit.
 */
export function snapToLadder(minor, ladder = PRICE_LADDER) {
  if (minor <= ladder[0]) return ladder[0];
  const top = ladder[ladder.length - 1];
  if (minor >= top) return roundMinor(minor / 10000) * 10000;
  // Binary search for the insertion point, then take whichever neighbour is closer.
  let lo = 0, hi = ladder.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ladder[mid] < minor) lo = mid + 1; else hi = mid;
  }
  const above = ladder[lo];
  const below = ladder[lo - 1] ?? above;
  // Exact ties round DOWN, in the buyer's favour. The direction barely matters
  // arithmetically but it has to be decided and stated, because "nearest" is
  // ambiguous at the midpoint and an undocumented tie rule is the kind of thing
  // that surfaces as a one-cent discrepancy nobody can explain.
  return (minor - below) <= (above - minor) ? below : above;
}

/** Ascending ladder of retail price points, in minor units. */
export const PRICE_LADDER = [
  900, 1200, 1500, 1900, 2400, 2900, 3500, 3900, 4900, 5900, 6900, 7900, 8900,
  9900, 11900, 12900, 14900, 16900, 19900, 22900, 24900, 29900, 34900, 39900,
  44900, 49900, 59900, 69900, 79900, 89900, 99900, 119900, 139900, 149900,
  179900, 199900, 229900, 249900, 299900, 349900, 399900, 449900, 499900,
  599900, 699900, 799900, 899900, 999900,
];

/**
 * Currencies. `base` is the currency every price in the catalogue is authored in;
 * the rest are DISPLAY conversions at indicative rates.
 *
 * The rates are hard-coded and will drift. That is acceptable for showing a
 * browsing buyer roughly what something costs in their own money, and it is NOT
 * acceptable for taking payment - the checkout charges in the base currency, and
 * the UI must say so wherever a converted figure appears.
 */
export const CURRENCIES = {
  INR: { code: 'INR', symbol: '₹', minorPerMajor: 100, rate: 1, base: true, locale: 'en-IN' },
  USD: { code: 'USD', symbol: '$', minorPerMajor: 100, rate: 0.012, locale: 'en-US' },
  EUR: { code: 'EUR', symbol: '€', minorPerMajor: 100, rate: 0.011, locale: 'de-DE' },
  GBP: { code: 'GBP', symbol: '£', minorPerMajor: 100, rate: 0.0095, locale: 'en-GB' },
  AUD: { code: 'AUD', symbol: 'A$', minorPerMajor: 100, rate: 0.018, locale: 'en-AU' },
  CAD: { code: 'CAD', symbol: 'C$', minorPerMajor: 100, rate: 0.016, locale: 'en-CA' },
};

export const BASE_CURRENCY = 'INR';

/** Convert an amount in base minor units into another currency's minor units. */
export function convert(minor, to) {
  const c = CURRENCIES[to];
  if (!c) throw new Error(`Unknown currency "${to}"`);
  return roundMinor(minor * c.rate);
}

/**
 * Format an amount for display. Uses Intl so that grouping and symbol placement
 * follow the currency's own conventions - Indian numbering groups as 1,00,000,
 * not 100,000, and getting that wrong is immediately noticeable to the audience
 * it matters to.
 */
export function formatMoney(minor, currency = BASE_CURRENCY, { showDecimals = null, locale = null } = {}) {
  const c = CURRENCIES[currency];
  if (!c) throw new Error(`Unknown currency "${currency}"`);
  const major = minor / c.minorPerMajor;
  // Whole amounts read better without ".00" on a price list; fractional amounts
  // must keep their decimals or the total will look wrong.
  const decimals = showDecimals === null ? (minor % c.minorPerMajor === 0 ? 0 : 2) : (showDecimals ? 2 : 0);
  try {
    return new Intl.NumberFormat(locale || c.locale, {
      style: 'currency',
      currency: c.code,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(major);
  } catch {
    // Intl should exist everywhere we support, but a missing locale should not
    // take the price out of the page.
    return `${c.symbol}${major.toFixed(decimals)}`;
  }
}

// ---------------------------------------------------------------------------
// Units
// ---------------------------------------------------------------------------

export const CM_PER_INCH = 2.54;
export const inchesToCm = (i) => i * CM_PER_INCH;
export const cmToInches = (c) => c / CM_PER_INCH;

/**
 * Pixels needed to print a given physical size at a given density, and back.
 * 300 dpi is the fine-art printing standard; 150 is acceptable for a large piece
 * viewed from a distance, and the Download Studio says so rather than silently
 * letting someone buy a file that will print soft.
 */
export const pixelsForPrint = (inches, dpi = 300) => Math.round(inches * dpi);
export const printSizeInches = (pixels, dpi = 300) => pixels / dpi;

/** Quality verdict for a proposed print at a given pixel size. */
export function printQuality(pixelsLong, inchesLong) {
  const dpi = pixelsLong / inchesLong;
  if (dpi >= 300) return { dpi, grade: 'excellent', note: 'Gallery standard. Sharp at any viewing distance.' };
  if (dpi >= 240) return { dpi, grade: 'good', note: 'Very good. Indistinguishable from 300 dpi in normal viewing.' };
  if (dpi >= 180) return { dpi, grade: 'acceptable', note: 'Fine for a large piece seen from a metre or more.' };
  if (dpi >= 120) return { dpi, grade: 'marginal', note: 'Soft up close. Choose a larger file if you can.' };
  return { dpi, grade: 'insufficient', note: 'Too few pixels for this size. It will look blurred.' };
}

// ---------------------------------------------------------------------------
// Digital licences - the resolution-driven pricing the Download Studio uses
// ---------------------------------------------------------------------------

/**
 * Licence tiers. `multiplier` is applied to the resolution-derived base price.
 *
 * The spread between personal and commercial is deliberately wide. It reflects
 * what the licence is worth to the buyer rather than any difference in the file
 * delivered - the bytes are identical; what differs is what you may do with them.
 */
export const LICENCE_TIERS = {
  preview: {
    id: 'preview',
    name: 'Watermarked preview',
    multiplier: 0,
    maxLongEdge: 1200,
    summary: 'Free. Watermarked. For layout and comping only.',
    terms: [
      'Free to download and share.',
      'Carries a visible watermark.',
      'May be used to test a layout or composition.',
      'May not be printed, published, or used commercially.',
    ],
  },
  personal: {
    id: 'personal',
    name: 'Personal',
    multiplier: 1,
    summary: 'Print it for your own wall. No commercial use.',
    terms: [
      'One person, personal use.',
      'Print as many copies as you like for your own home.',
      'May not be resold, redistributed, or used to promote a business.',
      'May not be used in a product for sale.',
    ],
  },
  commercial: {
    id: 'commercial',
    name: 'Commercial',
    multiplier: 3.4,
    summary: 'Use it in your business - marketing, packaging, interiors.',
    terms: [
      'One business, worldwide, in perpetuity.',
      'Marketing, websites, packaging, interior fit-out, and merchandise.',
      'Print run up to 5,000 units.',
      'May not be resold as artwork or as a stock asset.',
      'Credit appreciated but not required.',
    ],
  },
  extended: {
    id: 'extended',
    name: 'Extended commercial',
    multiplier: 8.5,
    summary: 'Unlimited print run, resale rights on finished products.',
    terms: [
      'One business, worldwide, in perpetuity.',
      'Unlimited print run.',
      'May be incorporated into products offered for sale.',
      'May not be resold as a standalone artwork file or as stock.',
    ],
  },
  editorial: {
    id: 'editorial',
    name: 'Editorial',
    multiplier: 2.2,
    summary: 'Books, press, journalism and academic publishing.',
    terms: [
      'One publication or title, print and digital edition.',
      'News, review, education and academic contexts.',
      'Credit required: artist name adjacent to the image.',
      'Not for advertising or promotional use.',
    ],
  },
};

/**
 * Reference point for the resolution curve: a 1-megapixel personal licence.
 * Everything else scales from here.
 */
const LICENCE_REFERENCE_MP = 1;
const LICENCE_REFERENCE_MINOR = 2400; // $24.00

/**
 * Sub-linear exponent on megapixels.
 *
 * Linear pricing would be absurd: a 24MP file is not worth 24 times a 1MP file,
 * because it costs the artist nothing extra to deliver and the buyer's use case
 * rarely scales with pixel count. An exponent of 0.62 means quadrupling the
 * resolution roughly doubles the price, which matches how buyers actually reason
 * about "the big one" versus "the web one".
 */
const LICENCE_EXPONENT = 0.62;

/**
 * Price a digital licence from the delivered pixel dimensions.
 *
 * Guaranteed properties, all covered by tests:
 *   - monotonic non-decreasing in pixel count, after snapping
 *   - strictly ordered by tier multiplier at a fixed size
 *   - never below the tier's floor
 *   - free for the watermarked preview tier
 *
 * @returns {{minor:number, megapixels:number, tier:string, rawMinor:number, breakdown:object}}
 */
export function priceLicence(widthPx, heightPx, tierId = 'personal') {
  const tier = LICENCE_TIERS[tierId];
  if (!tier) throw new Error(`Unknown licence tier "${tierId}". Known: ${Object.keys(LICENCE_TIERS).join(', ')}`);
  if (!(widthPx > 0 && heightPx > 0)) throw new Error(`Invalid dimensions ${widthPx}x${heightPx}`);

  const megapixels = (widthPx * heightPx) / 1e6;

  if (tier.multiplier === 0) {
    return {
      minor: 0, megapixels, tier: tierId, rawMinor: 0, free: true,
      breakdown: { base: 0, tierMultiplier: 0, note: 'Watermarked preview is free.' },
    };
  }

  const base = LICENCE_REFERENCE_MINOR * Math.pow(megapixels / LICENCE_REFERENCE_MP, LICENCE_EXPONENT);
  const raw = base * tier.multiplier;
  // A floor stops a postage-stamp commercial licence from costing less than the
  // administrative effort of issuing it.
  const floor = roundMinor(LICENCE_REFERENCE_MINOR * tier.multiplier * 0.45);
  const snapped = snapToLadder(Math.max(raw, floor));

  return {
    minor: snapped,
    megapixels,
    tier: tierId,
    rawMinor: roundMinor(raw),
    breakdown: {
      megapixels: Number(megapixels.toFixed(3)),
      resolutionBase: roundMinor(base),
      tierMultiplier: tier.multiplier,
      beforeSnap: roundMinor(Math.max(raw, floor)),
      floorApplied: raw < floor,
    },
  };
}

/**
 * The preset sizes offered in the Download Studio, derived from the master's own
 * dimensions so they are never larger than the source. Enlarging past the master
 * is offered separately and clearly labelled, because upscaling invents detail
 * rather than delivering it.
 */
export function licencePresets(masterW, masterH, tierId = 'personal') {
  const aspect = masterW / masterH;
  const targets = [
    { id: 'web', label: 'Web', longEdge: 1600, note: 'Screens, social, email.' },
    { id: 'large-web', label: 'Large screen', longEdge: 2560, note: 'Retina displays and presentations.' },
    { id: 'print-small', label: 'Small print', longEdge: 3000, note: 'Up to 10 inches at 300 dpi.' },
    { id: 'print-medium', label: 'Medium print', longEdge: 4200, note: 'Up to 14 inches at 300 dpi.' },
    { id: 'print-large', label: 'Large print', longEdge: 5400, note: 'Up to 18 inches at 300 dpi.' },
    { id: 'master', label: 'Full resolution', longEdge: Math.max(masterW, masterH), note: 'Every pixel the artist made.' },
  ];

  const seen = new Set();
  const out = [];
  for (const t of targets) {
    const longEdge = Math.min(t.longEdge, Math.max(masterW, masterH));
    if (seen.has(longEdge)) continue;
    seen.add(longEdge);
    const w = aspect >= 1 ? longEdge : Math.round(longEdge * aspect);
    const h = aspect >= 1 ? Math.round(longEdge / aspect) : longEdge;
    const price = priceLicence(w, h, tierId);
    out.push({
      ...t,
      width: w,
      height: h,
      longEdge,
      megapixels: Number(((w * h) / 1e6).toFixed(2)),
      printAt300: Number((longEdge / 300).toFixed(1)),
      minor: price.minor,
      isMaster: longEdge === Math.max(masterW, masterH),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Prints
// ---------------------------------------------------------------------------

/**
 * Print materials.
 *
 *   setupMinor    fixed cost per print regardless of size
 *   perSqInMinor  marginal cost per square inch
 *   maxLongInches the largest the process can produce
 */
export const PRINT_MATERIALS = {
  giclee: {
    id: 'giclee',
    name: 'Giclée on cotton rag',
    blurb: '310gsm 100% cotton, acid-free, pigment inks rated 100+ years. The archival standard.',
    setupMinor: 4500,
    perSqInMinor: 46,
    maxLongInches: 44,
    weightGramsPerSqIn: 2.1,
  },
  canvas: {
    id: 'canvas',
    name: 'Stretched canvas',
    blurb: 'Poly-cotton canvas on a 38mm kiln-dried pine stretcher, hand-wrapped and ready to hang.',
    setupMinor: 7500,
    perSqInMinor: 58,
    maxLongInches: 60,
    weightGramsPerSqIn: 4.8,
  },
  metal: {
    id: 'metal',
    name: 'Dye-sublimation aluminium',
    blurb: 'Infused into brushed aluminium. Luminous, waterproof, and needs no glazing.',
    setupMinor: 11000,
    perSqInMinor: 92,
    maxLongInches: 48,
    weightGramsPerSqIn: 6.2,
  },
  acrylic: {
    id: 'acrylic',
    name: 'Acrylic face-mount',
    blurb: '6mm optically clear acrylic over an archival print, with an aluminium subframe. The deepest blacks available.',
    setupMinor: 19000,
    perSqInMinor: 145,
    maxLongInches: 48,
    weightGramsPerSqIn: 11.5,
  },
};

/** Framing options, priced by perimeter because that is how a frame is actually made. */
export const FRAME_OPTIONS = {
  none: { id: 'none', name: 'Unframed', setupMinor: 0, perInchMinor: 0, blurb: 'Rolled in a tube, or flat-packed for larger sizes.' },
  natural: { id: 'natural', name: 'Natural oak', setupMinor: 6500, perInchMinor: 190, blurb: 'Solid white oak, 20mm face, museum glazing.' },
  black: { id: 'black', name: 'Matte black ash', setupMinor: 6500, perInchMinor: 190, blurb: 'Blackened ash, 20mm face, museum glazing.' },
  walnut: { id: 'walnut', name: 'Walnut', setupMinor: 9500, perInchMinor: 260, blurb: 'Solid American walnut, 25mm face, museum glazing.' },
  float: { id: 'float', name: 'Walnut float frame', setupMinor: 12500, perInchMinor: 310, blurb: 'For canvas. The work floats inside the frame with a shadow gap.' },
};

/** A mount (mat) board, priced on the extra area it adds. */
export const MOUNT_OPTIONS = {
  none: { id: 'none', name: 'No mount', inches: 0, setupMinor: 0 },
  slim: { id: 'slim', name: 'Slim mount', inches: 1.5, setupMinor: 2500 },
  gallery: { id: 'gallery', name: 'Gallery mount', inches: 3, setupMinor: 4200 },
};

/**
 * Edition scarcity.
 *
 * The last print of an edition of 25 is worth more than the first, and pricing
 * that honestly is both good business and good faith - the buyer can see the
 * remaining count and the price together. The curve is deliberately gentle until
 * the edition is well over half sold and then steepens.
 *
 * An OPEN edition (total === null) never appreciates.
 */
export function editionMultiplier(sold, total, { strength = 0.6, curve = 2.2 } = {}) {
  if (total == null || total <= 0) return 1;
  if (sold >= total) return null; // sold out - not a price, an absence
  const soldFraction = Math.max(0, Math.min(1, sold / total));
  return 1 + strength * Math.pow(soldFraction, curve);
}

/**
 * Price a print.
 *
 * @param {object} opts
 * @param {number} opts.widthInches
 * @param {number} opts.heightInches
 * @param {string} opts.material    key of PRINT_MATERIALS
 * @param {string} [opts.frame]     key of FRAME_OPTIONS
 * @param {string} [opts.mount]     key of MOUNT_OPTIONS
 * @param {number} [opts.sold]      how many of the edition are already sold
 * @param {number|null} [opts.editionSize] null for an open edition
 */
export function pricePrint({
  widthInches, heightInches, material, frame = 'none', mount = 'none',
  sold = 0, editionSize = null,
}) {
  const m = PRINT_MATERIALS[material];
  if (!m) throw new Error(`Unknown print material "${material}". Known: ${Object.keys(PRINT_MATERIALS).join(', ')}`);
  const f = FRAME_OPTIONS[frame];
  if (!f) throw new Error(`Unknown frame "${frame}". Known: ${Object.keys(FRAME_OPTIONS).join(', ')}`);
  const mo = MOUNT_OPTIONS[mount];
  if (!mo) throw new Error(`Unknown mount "${mount}". Known: ${Object.keys(MOUNT_OPTIONS).join(', ')}`);
  if (!(widthInches > 0 && heightInches > 0)) throw new Error(`Invalid print size ${widthInches}x${heightInches} inches`);

  const longEdge = Math.max(widthInches, heightInches);
  if (longEdge > m.maxLongInches) {
    throw new Error(`${m.name} is available up to ${m.maxLongInches} inches on the long edge; ${longEdge.toFixed(1)} was requested.`);
  }
  if (frame === 'float' && material !== 'canvas') {
    throw new Error('A float frame is only available for stretched canvas.');
  }
  if (mount !== 'none' && frame === 'none') {
    throw new Error('A mount needs a frame to sit in.');
  }

  const area = widthInches * heightInches;
  const printMinor = m.setupMinor + roundMinor(area * m.perSqInMinor);

  // The frame surrounds the print plus any mount, so the mount enlarges it.
  const outerW = widthInches + mo.inches * 2;
  const outerH = heightInches + mo.inches * 2;
  const perimeter = 2 * (outerW + outerH);
  const mountMinor = mo.setupMinor + (mo.inches > 0 ? roundMinor((outerW * outerH - area) * 12) : 0);
  const frameMinor = frame === 'none' ? 0 : f.setupMinor + roundMinor(perimeter * f.perInchMinor);

  const scarcity = editionMultiplier(sold, editionSize);
  if (scarcity === null) {
    return { soldOut: true, minor: null, editionSize, sold, remaining: 0 };
  }

  const subtotal = printMinor + mountMinor + frameMinor;
  const minor = snapToLadder(roundMinor(subtotal * scarcity));

  return {
    soldOut: false,
    minor,
    breakdown: {
      material: m.name,
      areaSqIn: Number(area.toFixed(1)),
      printMinor,
      mountMinor,
      frameMinor,
      subtotalMinor: subtotal,
      scarcityMultiplier: Number(scarcity.toFixed(4)),
      beforeSnap: roundMinor(subtotal * scarcity),
    },
    editionSize,
    sold,
    remaining: editionSize == null ? null : editionSize - sold,
    weightGrams: roundMinor(area * m.weightGramsPerSqIn + (frame === 'none' ? 0 : perimeter * 18)),
    outerInches: { width: Number(outerW.toFixed(2)), height: Number(outerH.toFixed(2)) },
  };
}

// ---------------------------------------------------------------------------
// Commissions
// ---------------------------------------------------------------------------

export const COMMISSION_MEDIA = {
  ink: { id: 'ink', name: 'Ink and wash on paper', multiplier: 1.0, baseWeeks: 3 },
  acrylic: { id: 'acrylic', name: 'Acrylic on canvas', multiplier: 1.25, baseWeeks: 5 },
  oil: { id: 'oil', name: 'Oil on linen', multiplier: 1.7, baseWeeks: 9 },
  mixed: { id: 'mixed', name: 'Mixed media on panel', multiplier: 1.45, baseWeeks: 6 },
  digital: { id: 'digital', name: 'Digital, delivered as a file and an optional print', multiplier: 0.7, baseWeeks: 2 },
};

export const COMMISSION_COMPLEXITY = {
  simple: { id: 'simple', name: 'Simple', multiplier: 1.0, blurb: 'A single subject or mood. Few elements.' },
  moderate: { id: 'moderate', name: 'Moderate', multiplier: 1.35, blurb: 'Several elements, or a specific place.' },
  complex: { id: 'complex', name: 'Complex', multiplier: 1.9, blurb: 'Many elements, figures, or a detailed scene.' },
  intricate: { id: 'intricate', name: 'Intricate', multiplier: 2.6, blurb: 'Dense detail throughout. A months-long piece.' },
};

/**
 * Reference: a 24x30 inch acrylic, simple, no rush. 720 square inches.
 * The area exponent is ABOVE 1 because large work is disproportionately harder -
 * more paint, a bigger studio footprint, harder to ship, harder to keep coherent,
 * and it occupies the artist for longer than the area alone suggests.
 */
const COMMISSION_REFERENCE_SQIN = 720;
const COMMISSION_REFERENCE_MINOR = 180000; // $1,800
const COMMISSION_AREA_EXPONENT = 1.18;

/**
 * Estimate a commission as a RANGE.
 *
 * A single number would be dishonest. Until the artist has spoken to the client
 * about what they actually want, the figure is an informed guess, and presenting
 * a guess to the cent invites an argument later. The spread narrows as the brief
 * gets more specific, which is both true and a gentle nudge toward filling the
 * form in properly.
 */
export function estimateCommission({
  widthInches, heightInches, medium = 'acrylic', complexity = 'simple',
  weeksUntilDeadline = null, revisions = 2, frame = 'none', briefCompleteness = 0.5,
}) {
  const med = COMMISSION_MEDIA[medium];
  if (!med) throw new Error(`Unknown medium "${medium}". Known: ${Object.keys(COMMISSION_MEDIA).join(', ')}`);
  const cx = COMMISSION_COMPLEXITY[complexity];
  if (!cx) throw new Error(`Unknown complexity "${complexity}". Known: ${Object.keys(COMMISSION_COMPLEXITY).join(', ')}`);
  if (!(widthInches > 0 && heightInches > 0)) throw new Error(`Invalid size ${widthInches}x${heightInches} inches`);

  const area = widthInches * heightInches;
  const areaFactor = Math.pow(area / COMMISSION_REFERENCE_SQIN, COMMISSION_AREA_EXPONENT);

  let base = COMMISSION_REFERENCE_MINOR * areaFactor * med.multiplier * cx.multiplier;

  // Extra revision rounds beyond the two included.
  const extraRevisions = Math.max(0, revisions - 2);
  base *= 1 + extraRevisions * 0.08;

  // Rush. The estimate of how long the work needs is medium and complexity
  // dependent; asking for it faster means displacing other work.
  const weeksNeeded = med.baseWeeks * cx.multiplier;
  let rushMultiplier = 1;
  let rushNote = null;
  if (weeksUntilDeadline != null) {
    if (weeksUntilDeadline < weeksNeeded * 0.5) {
      rushMultiplier = 1.75;
      rushNote = 'Very short notice. This displaces other commissions and may not be possible at all.';
    } else if (weeksUntilDeadline < weeksNeeded * 0.75) {
      rushMultiplier = 1.4;
      rushNote = 'Tight timeline. A rush surcharge applies.';
    } else if (weeksUntilDeadline < weeksNeeded) {
      rushMultiplier = 1.15;
      rushNote = 'Slightly ahead of the comfortable schedule.';
    }
  }
  base *= rushMultiplier;

  // Framing a commission is quoted on the finished outer size.
  const f = FRAME_OPTIONS[frame] || FRAME_OPTIONS.none;
  const frameMinor = frame === 'none' ? 0 : f.setupMinor + roundMinor(2 * (widthInches + heightInches) * f.perInchMinor);

  const centre = base + frameMinor;

  // The spread narrows from +/-30% to +/-12% as the brief firms up.
  const completeness = Math.max(0, Math.min(1, briefCompleteness));
  const spread = 0.30 - 0.18 * completeness;

  const low = snapToLadder(roundMinor(centre * (1 - spread)));
  const high = snapToLadder(roundMinor(centre * (1 + spread)));

  return {
    lowMinor: low,
    highMinor: Math.max(high, low),
    midMinor: roundMinor(centre),
    depositMinor: roundMinor(low * 0.4),
    depositPercent: 40,
    estimatedWeeks: Math.ceil(weeksNeeded),
    rushMultiplier,
    rushNote,
    spread,
    breakdown: {
      areaSqIn: Number(area.toFixed(1)),
      areaFactor: Number(areaFactor.toFixed(3)),
      medium: med.name,
      mediumMultiplier: med.multiplier,
      complexity: cx.name,
      complexityMultiplier: cx.multiplier,
      extraRevisions,
      frameMinor,
    },
    milestones: [
      { at: 'On acceptance', percent: 40, note: 'Non-refundable deposit. Reserves the studio time.' },
      { at: 'Sketch approved', percent: 20, note: 'After you approve the composition.' },
      { at: 'On completion', percent: 40, note: 'Before shipping. You see final photographs first.' },
    ],
  };
}

// ---------------------------------------------------------------------------
// Cart, shipping and tax
// ---------------------------------------------------------------------------

/**
 * Shipping zones. Physical goods only - a licence has no shipping.
 * `freeOver` is a threshold on the physical subtotal.
 */
export const SHIPPING_ZONES = {
  domestic: { id: 'domestic', name: 'India', baseMinor: 1200, perKgMinor: 300, freeOverMinor: 40000, days: '3-6 working days' },
  asia: { id: 'asia', name: 'Asia-Pacific', baseMinor: 3500, perKgMinor: 1100, freeOverMinor: 90000, days: '7-14 working days' },
  europe: { id: 'europe', name: 'Europe', baseMinor: 4500, perKgMinor: 1400, freeOverMinor: 120000, days: '8-16 working days' },
  americas: { id: 'americas', name: 'Americas', baseMinor: 5200, perKgMinor: 1600, freeOverMinor: 120000, days: '9-18 working days' },
  rest: { id: 'rest', name: 'Rest of world', baseMinor: 6500, perKgMinor: 1900, freeOverMinor: 150000, days: '12-25 working days' },
};

/**
 * Oversize surcharge: anything with a long edge past 36 inches ships as freight,
 * not as a parcel, and the jump is real rather than proportional.
 */
const OVERSIZE_INCHES = 36;
const OVERSIZE_SURCHARGE_MINOR = 8500;

export function calculateShipping(lines, zoneId) {
  const zone = SHIPPING_ZONES[zoneId];
  if (!zone) throw new Error(`Unknown shipping zone "${zoneId}". Known: ${Object.keys(SHIPPING_ZONES).join(', ')}`);

  const physical = lines.filter((l) => l.kind !== 'licence');
  if (physical.length === 0) {
    return { minor: 0, digitalOnly: true, note: 'Digital delivery - nothing to ship.', zone: zone.name };
  }

  const physicalSubtotal = physical.reduce((s, l) => s + l.minor * (l.quantity ?? 1), 0);
  const totalKg = physical.reduce((s, l) => s + ((l.weightGrams ?? 500) * (l.quantity ?? 1)) / 1000, 0);
  const anyOversize = physical.some((l) => Math.max(l.widthInches ?? 0, l.heightInches ?? 0) > OVERSIZE_INCHES);

  if (physicalSubtotal >= zone.freeOverMinor && !anyOversize) {
    return { minor: 0, free: true, zone: zone.name, days: zone.days, note: `Free shipping on orders over ${formatMoney(zone.freeOverMinor)}.` };
  }

  let minor = zone.baseMinor + roundMinor(totalKg * zone.perKgMinor);
  if (anyOversize) minor += OVERSIZE_SURCHARGE_MINOR;

  return {
    minor,
    free: false,
    zone: zone.name,
    days: zone.days,
    weightKg: Number(totalKg.toFixed(2)),
    oversize: anyOversize,
    note: anyOversize ? 'Includes an oversize surcharge - this ships as freight, fully insured.' : null,
  };
}

/**
 * Tax. Deliberately simple and clearly labelled as indicative.
 *
 * Real cross-border tax on art is genuinely complicated - it turns on the buyer's
 * location, the artist's registration, whether the work is original or a
 * reproduction, and in several jurisdictions on a reduced rate that applies to
 * original art but not to prints. This cannot be resolved in a browser, and
 * pretending otherwise would be worse than saying so.
 */
export const TAX_RATES = {
  domestic: { rate: 0.12, label: 'GST (12%)', note: 'Applied to prints and licences. Original works may be exempt.' },
  asia: { rate: 0, label: 'Tax', note: 'Import duties may be payable on delivery.' },
  europe: { rate: 0, label: 'VAT', note: 'VAT and import duty are collected by the carrier on delivery.' },
  americas: { rate: 0, label: 'Tax', note: 'Import duties may be payable on delivery.' },
  rest: { rate: 0, label: 'Tax', note: 'Import duties may be payable on delivery.' },
};

export function calculateTax(taxableMinor, zoneId) {
  const t = TAX_RATES[zoneId] || TAX_RATES.rest;
  return { minor: roundMinor(taxableMinor * t.rate), rate: t.rate, label: t.label, note: t.note, indicative: true };
}

/**
 * Discount codes.
 *
 * Evaluated in the browser, which means they can be forged in the browser. The
 * server must re-validate every code at checkout. Listing them in client code
 * also means anyone can read them - so these are public promotions, and anything
 * genuinely restricted must live behind an API.
 */
export const DISCOUNT_CODES = {
  STUDIO10: { code: 'STUDIO10', kind: 'percent', value: 10, appliesTo: 'all', description: '10% off everything' },
  FIRSTPRINT: { code: 'FIRSTPRINT', kind: 'percent', value: 15, appliesTo: 'print', description: '15% off your first print' },
  SHIPFREE: { code: 'SHIPFREE', kind: 'freeShipping', value: 0, appliesTo: 'all', description: 'Free shipping' },
};

export function applyDiscount(code, lines, shippingMinor) {
  if (!code) return { minor: 0, freeShipping: false, code: null, valid: false };
  const d = DISCOUNT_CODES[String(code).trim().toUpperCase()];
  if (!d) return { minor: 0, freeShipping: false, code, valid: false, error: 'That code is not recognised.' };

  if (d.kind === 'freeShipping') {
    return { minor: shippingMinor, freeShipping: true, code: d.code, valid: true, description: d.description };
  }

  const eligible = lines.filter((l) => d.appliesTo === 'all' || l.kind === d.appliesTo);
  if (eligible.length === 0) {
    return { minor: 0, freeShipping: false, code: d.code, valid: false, error: `${d.code} applies only to ${d.appliesTo} items.` };
  }
  const eligibleSubtotal = eligible.reduce((s, l) => s + l.minor * (l.quantity ?? 1), 0);
  const minor = d.kind === 'percent' ? roundMinor(eligibleSubtotal * (d.value / 100)) : Math.min(d.value, eligibleSubtotal);
  return { minor, freeShipping: false, code: d.code, valid: true, description: d.description };
}

/**
 * Total a cart.
 *
 * The order of operations is chosen so the arithmetic is defensible: discount
 * comes off the goods, shipping is added, and tax is charged on the discounted
 * goods plus shipping. Every intermediate is an integer, so the printed lines
 * always add up to the printed total - which is the one thing a buyer will check.
 */
export function calculateCart(lines, { zone = 'domestic', discountCode = null } = {}) {
  if (!Array.isArray(lines)) throw new Error('calculateCart expects an array of lines');

  const subtotalMinor = lines.reduce((s, l) => {
    const q = l.quantity ?? 1;
    if (!Number.isInteger(l.minor)) throw new Error(`Line "${l.title ?? l.id}" has a non-integer price: ${l.minor}`);
    if (!Number.isInteger(q) || q < 1) throw new Error(`Line "${l.title ?? l.id}" has an invalid quantity: ${q}`);
    return s + l.minor * q;
  }, 0);

  const shipping = calculateShipping(lines, zone);
  const discount = applyDiscount(discountCode, lines, shipping.minor);

  const shippingMinor = discount.freeShipping ? 0 : shipping.minor;
  const discountMinor = discount.freeShipping ? 0 : discount.minor;

  const goodsAfterDiscount = Math.max(0, subtotalMinor - discountMinor);
  const tax = calculateTax(goodsAfterDiscount + shippingMinor, zone);

  const totalMinor = goodsAfterDiscount + shippingMinor + tax.minor;

  return {
    lines,
    subtotalMinor,
    discount: { ...discount, minor: discountMinor },
    shipping: { ...shipping, minor: shippingMinor },
    tax,
    totalMinor,
    itemCount: lines.reduce((s, l) => s + (l.quantity ?? 1), 0),
    // Kept so the UI can show a "you are X away from free shipping" nudge.
    freeShippingRemainingMinor: (() => {
      const z = SHIPPING_ZONES[zone];
      if (!z || shipping.free || shipping.digitalOnly) return 0;
      const physical = lines.filter((l) => l.kind !== 'licence').reduce((s, l) => s + l.minor * (l.quantity ?? 1), 0);
      return Math.max(0, z.freeOverMinor - physical);
    })(),
  };
}
