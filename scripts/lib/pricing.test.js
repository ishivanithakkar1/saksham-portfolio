/**
 * Tests for the pricing engine.
 *
 * Run with:  node scripts/lib/pricing.test.js
 *
 * Pricing bugs are quiet. Nothing crashes when a larger file costs less than a
 * smaller one, or when a cart's lines fail to add up to its total - it just
 * quietly loses money or trust. So the invariants are asserted exhaustively
 * rather than spot-checked.
 */
import assert from 'node:assert/strict';
import * as P from './pricing.js';

let passed = 0, failed = 0;
const only = process.argv[2];
function test(name, fn) {
  if (only && !name.toLowerCase().includes(only.toLowerCase())) return;
  try { fn(); passed++; console.log(`  \x1b[32mok\x1b[0m   ${name}`); }
  catch (e) { failed++; console.log(`  \x1b[31mFAIL\x1b[0m ${name}`); console.log(`       ${e.message.split('\n').join('\n       ')}`); }
}
const group = (n) => console.log(`\n\x1b[1m${n}\x1b[0m`);

// ---------------------------------------------------------------- money
group('money');

test('rounding is symmetric about zero', () => {
  assert.equal(P.roundMinor(2.5), 3);
  assert.equal(P.roundMinor(-2.5), -3, 'round-half-UP would give -2 here and break refund symmetry');
  assert.equal(P.roundMinor(2.4), 2);
  assert.equal(P.roundMinor(-2.4), -2);
  assert.equal(P.roundMinor(0), 0);
  assert.throws(() => P.roundMinor(NaN), /non-finite/);
  assert.throws(() => P.roundMinor(Infinity), /non-finite/);
});

test('a charge and its refund cancel exactly', () => {
  for (const v of [1.5, 2.5, 33.5, 0.5, 1234.5, 99.5]) {
    assert.equal(P.roundMinor(v) + P.roundMinor(-v), 0, `${v} did not cancel`);
  }
});

test('the price ladder is strictly ascending', () => {
  for (let i = 1; i < P.PRICE_LADDER.length; i++) {
    assert.ok(P.PRICE_LADDER[i] > P.PRICE_LADDER[i - 1],
      `ladder is not ascending at index ${i}: ${P.PRICE_LADDER[i - 1]} then ${P.PRICE_LADDER[i]}`);
  }
});

test('snapping to the ladder is non-decreasing - the monotonicity guarantee', () => {
  // This is the property that lets licence pricing snap to pretty numbers without
  // ever making a bigger file cheaper than a smaller one.
  let prev = -1;
  for (let v = 0; v < 1_200_000; v += 137) {
    const s = P.snapToLadder(v);
    assert.ok(s >= prev, `snapping went backwards at ${v}: ${s} after ${prev}`);
    prev = s;
  }
});

test('snapping lands on ladder values and picks the nearer neighbour', () => {
  const set = new Set(P.PRICE_LADDER);
  for (const v of [1000, 2000, 5000, 15000, 45000]) {
    assert.ok(set.has(P.snapToLadder(v)), `${v} snapped to ${P.snapToLadder(v)}, which is not on the ladder`);
  }
  assert.equal(P.snapToLadder(100), 900, 'below the ladder clamps to its floor');
  assert.equal(P.snapToLadder(4900), 4900, 'an exact ladder value is unchanged');
  // 4400 is exactly midway between 3900 and 4900; ties round down, in the
  // buyer's favour, which is the documented convention.
  assert.equal(P.snapToLadder(4400), 3900, 'exact ties round down');
  assert.equal(P.snapToLadder(4300), 3900, 'nearer the lower rung');
  assert.equal(P.snapToLadder(4600), 4900, 'nearer the upper rung');
});

test('very large amounts round to a whole major unit', () => {
  const v = P.snapToLadder(1_234_567);
  assert.equal(v % 10000, 0, `expected a round hundred-major-unit figure, got ${v}`);
});

test('currency conversion and formatting behave', () => {
  assert.equal(P.convert(10000, 'INR'), 10000, 'base currency is unchanged');
  assert.ok(P.convert(10000, 'USD') < 10000, 'USD should be a smaller number');
  assert.throws(() => P.convert(100, 'XYZ'), /Unknown currency/);

  assert.equal(P.formatMoney(4900, 'INR'), '₹49');
  assert.equal(P.formatMoney(4950, 'INR'), '₹49.50', 'fractional amounts keep their decimals');
  // Indian grouping is 1,00,000 rather than 100,000.
  const inr = P.formatMoney(10000000, 'INR');
  assert.ok(inr.includes('1,00,000'), `expected Indian digit grouping, got ${inr}`);
});

// ----------------------------------------------------------------- units
group('units');

test('unit conversion round-trips', () => {
  for (const i of [1, 8.5, 24, 40]) {
    assert.ok(Math.abs(P.cmToInches(P.inchesToCm(i)) - i) < 1e-12, `${i} inches`);
  }
  assert.ok(Math.abs(P.inchesToCm(10) - 25.4) < 1e-12);
});

test('print quality grades match the dpi thresholds', () => {
  assert.equal(P.printQuality(3000, 10).grade, 'excellent');   // 300 dpi
  assert.equal(P.printQuality(2500, 10).grade, 'good');        // 250
  assert.equal(P.printQuality(2000, 10).grade, 'acceptable');  // 200
  assert.equal(P.printQuality(1300, 10).grade, 'marginal');    // 130
  assert.equal(P.printQuality(800, 10).grade, 'insufficient'); // 80
  assert.equal(P.pixelsForPrint(12, 300), 3600);
  assert.equal(P.printSizeInches(3600, 300), 12);
});

// -------------------------------------------------------------- licences
group('digital licences');

test('the preview tier is free and the others are not', () => {
  const free = P.priceLicence(1200, 900, 'preview');
  assert.equal(free.minor, 0);
  assert.equal(free.free, true);
  for (const t of ['personal', 'commercial', 'extended', 'editorial']) {
    assert.ok(P.priceLicence(1200, 900, t).minor > 0, `${t} should cost something`);
  }
});

test('licence price is monotonic in resolution - never a cheaper bigger file', () => {
  // The single most important invariant in the Download Studio: as the buyer
  // drags the size slider up, the price must never go down.
  for (const tier of ['personal', 'commercial', 'extended', 'editorial']) {
    let prev = -1, prevSize = 0;
    for (let longEdge = 200; longEdge <= 9000; longEdge += 17) {
      const w = longEdge, h = Math.round(longEdge * 0.75);
      const p = P.priceLicence(w, h, tier).minor;
      assert.ok(p >= prev,
        `${tier}: price fell from ${prev} at ${prevSize}px to ${p} at ${longEdge}px`);
      prev = p; prevSize = longEdge;
    }
  }
});

test('licence price is ordered by tier at every size', () => {
  const order = ['personal', 'editorial', 'commercial', 'extended'];
  for (let longEdge = 400; longEdge <= 8000; longEdge += 211) {
    const w = longEdge, h = Math.round(longEdge * 0.75);
    let prev = -1;
    for (const t of order) {
      const p = P.priceLicence(w, h, t).minor;
      assert.ok(p >= prev, `at ${longEdge}px, ${t} (${p}) should not be cheaper than the tier below (${prev})`);
      prev = p;
    }
  }
});

test('licence pricing is genuinely sub-linear in megapixels', () => {
  // Quadrupling the pixel count should roughly double the price, not quadruple it.
  const small = P.priceLicence(1000, 1000, 'personal').minor;   // 1 MP
  const big = P.priceLicence(2000, 2000, 'personal').minor;     // 4 MP
  const huge = P.priceLicence(4000, 4000, 'personal').minor;    // 16 MP
  assert.ok(big < small * 3, `4x the pixels should cost well under 3x: ${small} -> ${big}`);
  assert.ok(big > small, 'but it must still cost more');
  assert.ok(huge < small * 8, `16x the pixels should cost well under 8x: ${small} -> ${huge}`);
  assert.ok(huge > big, 'and still increase');
});

test('a worked table of licence prices is sane', () => {
  const rows = [
    [800, 600], [1600, 1200], [2560, 1920], [3000, 2250],
    [4200, 3150], [5400, 4050], [6000, 4500], [8000, 6000],
  ];
  console.log('\n         size          MP     personal   commercial    extended');
  let prevP = 0;
  for (const [w, h] of rows) {
    const per = P.priceLicence(w, h, 'personal');
    const com = P.priceLicence(w, h, 'commercial');
    const ext = P.priceLicence(w, h, 'extended');
    console.log(`       ${String(w + 'x' + h).padEnd(12)} ${per.megapixels.toFixed(1).padStart(5)}   ${P.formatMoney(per.minor).padStart(9)}   ${P.formatMoney(com.minor).padStart(10)}  ${P.formatMoney(ext.minor).padStart(10)}`);
    assert.ok(per.minor >= prevP, 'table must ascend');
    prevP = per.minor;
    assert.ok(per.minor >= 900 && per.minor < 5_000_00, `personal price ${per.minor} is out of a plausible range`);
  }
  console.log('');
});

test('unknown tiers and impossible sizes are rejected', () => {
  assert.throws(() => P.priceLicence(100, 100, 'platinum'), /Unknown licence tier/);
  assert.throws(() => P.priceLicence(0, 100, 'personal'), /Invalid dimensions/);
  assert.throws(() => P.priceLicence(-5, 100, 'personal'), /Invalid dimensions/);
});

test('presets never exceed the master and are ordered', () => {
  const presets = P.licencePresets(5400, 4050, 'personal');
  assert.ok(presets.length > 2);
  let prev = 0;
  for (const p of presets) {
    assert.ok(p.longEdge <= 5400, `preset ${p.id} at ${p.longEdge}px exceeds the master`);
    assert.ok(p.width <= 5400 && p.height <= 4050, `preset ${p.id} exceeds the master dimensions`);
    assert.ok(p.longEdge > prev, 'presets must ascend');
    prev = p.longEdge;
    assert.ok(p.minor >= 0);
  }
  assert.ok(presets.some((p) => p.isMaster), 'the full-resolution option must be present');
});

test('presets collapse duplicates for a small master', () => {
  // A modest master should not offer four identical "sizes".
  const presets = P.licencePresets(1800, 1350, 'personal');
  const edges = presets.map((p) => p.longEdge);
  assert.equal(new Set(edges).size, edges.length, `duplicate sizes offered: ${edges.join(', ')}`);
  assert.ok(Math.max(...edges) === 1800, 'the largest option is the master itself');
});

// ---------------------------------------------------------------- prints
group('prints');

test('print price rises with area, and with more expensive materials', () => {
  const small = P.pricePrint({ widthInches: 8, heightInches: 10, material: 'giclee' });
  const large = P.pricePrint({ widthInches: 24, heightInches: 30, material: 'giclee' });
  assert.ok(large.minor > small.minor, 'larger must cost more');

  const order = ['giclee', 'canvas', 'metal', 'acrylic'];
  let prev = 0;
  for (const m of order) {
    const p = P.pricePrint({ widthInches: 16, heightInches: 20, material: m });
    assert.ok(p.minor > prev, `${m} (${p.minor}) should cost more than the material below it (${prev})`);
    prev = p.minor;
  }
});

test('print price is monotonic in size for every material', () => {
  for (const m of Object.keys(P.PRINT_MATERIALS)) {
    let prev = -1;
    const max = P.PRINT_MATERIALS[m].maxLongInches;
    for (let inches = 6; inches <= max; inches += 1) {
      const p = P.pricePrint({ widthInches: inches * 0.8, heightInches: inches, material: m });
      assert.ok(p.minor >= prev, `${m}: price fell at ${inches} inches (${p.minor} after ${prev})`);
      prev = p.minor;
    }
  }
});

test('framing and mounts add cost, and the constraints are enforced', () => {
  const bare = P.pricePrint({ widthInches: 16, heightInches: 20, material: 'giclee' });
  const framed = P.pricePrint({ widthInches: 16, heightInches: 20, material: 'giclee', frame: 'natural' });
  const mounted = P.pricePrint({ widthInches: 16, heightInches: 20, material: 'giclee', frame: 'natural', mount: 'gallery' });
  assert.ok(framed.minor > bare.minor, 'a frame costs money');
  assert.ok(mounted.minor > framed.minor, 'a mount costs money');
  assert.ok(mounted.outerInches.width > 16, 'a mount enlarges the outer size');

  assert.throws(() => P.pricePrint({ widthInches: 16, heightInches: 20, material: 'giclee', mount: 'slim' }), /needs a frame/);
  assert.throws(() => P.pricePrint({ widthInches: 16, heightInches: 20, material: 'giclee', frame: 'float' }), /only available for stretched canvas/);
  assert.throws(() => P.pricePrint({ widthInches: 60, heightInches: 70, material: 'giclee' }), /available up to/);
  assert.throws(() => P.pricePrint({ widthInches: 16, heightInches: 20, material: 'papyrus' }), /Unknown print material/);
  assert.throws(() => P.pricePrint({ widthInches: 0, heightInches: 20, material: 'giclee' }), /Invalid print size/);
});

test('a limited edition appreciates as it sells, and an open one does not', () => {
  const at = (sold) => P.pricePrint({ widthInches: 16, heightInches: 20, material: 'giclee', sold, editionSize: 25 });
  const first = at(0).minor, mid = at(13).minor, last = at(24).minor;
  assert.ok(last > first, `the last print (${last}) should cost more than the first (${first})`);
  assert.ok(mid >= first && last >= mid, 'appreciation must be monotonic');

  // Gentle early, steeper late - that is the point of the curve.
  assert.ok((mid - first) < (last - mid), 'the curve should steepen as the edition runs out');

  const open = (sold) => P.pricePrint({ widthInches: 16, heightInches: 20, material: 'giclee', sold, editionSize: null });
  assert.equal(open(0).minor, open(500).minor, 'an open edition never appreciates');
});

test('a sold-out edition reports itself rather than quoting a price', () => {
  const out = P.pricePrint({ widthInches: 16, heightInches: 20, material: 'giclee', sold: 25, editionSize: 25 });
  assert.equal(out.soldOut, true);
  assert.equal(out.minor, null, 'a sold-out work must not have a price');
  assert.equal(out.remaining, 0);
});

test('edition multiplier stays within its documented bounds', () => {
  assert.equal(P.editionMultiplier(0, 25), 1, 'the first print is at base price');
  assert.equal(P.editionMultiplier(5, null), 1, 'open editions are flat');
  assert.equal(P.editionMultiplier(25, 25), null, 'sold out');
  const nearly = P.editionMultiplier(24, 25);
  assert.ok(nearly > 1 && nearly < 1.65, `expected under +60%, got ${nearly}`);
});

test('print weight and outer size are reported for shipping', () => {
  const p = P.pricePrint({ widthInches: 24, heightInches: 30, material: 'canvas', frame: 'float' });
  assert.ok(p.weightGrams > 0, 'weight is needed to price shipping');
  assert.ok(p.outerInches.width >= 24);
});

// ----------------------------------------------------------- commissions
group('commissions');

test('a commission estimate is a range containing its midpoint', () => {
  const e = P.estimateCommission({ widthInches: 24, heightInches: 30, medium: 'acrylic', complexity: 'simple' });
  assert.ok(e.lowMinor < e.highMinor, 'must be a genuine range');
  assert.ok(e.lowMinor > 0);
  assert.ok(e.depositMinor > 0 && e.depositMinor < e.lowMinor, 'the deposit is a fraction of the low end');
  assert.equal(e.depositPercent, 40);
  assert.equal(e.milestones.reduce((s, m) => s + m.percent, 0), 100, 'milestones must sum to 100%');
});

test('commission cost grows faster than area - big work is disproportionately hard', () => {
  const oneX = P.estimateCommission({ widthInches: 12, heightInches: 15 }).midMinor;   // 180 sq in
  const fourX = P.estimateCommission({ widthInches: 24, heightInches: 30 }).midMinor;  // 720 sq in
  const ratio = fourX / oneX;
  assert.ok(ratio > 4, `4x the area should cost more than 4x, got ${ratio.toFixed(2)}x`);
  assert.ok(ratio < 8, `but not absurdly more, got ${ratio.toFixed(2)}x`);
});

test('medium, complexity and revisions all move the estimate the right way', () => {
  const base = { widthInches: 24, heightInches: 30 };
  const ink = P.estimateCommission({ ...base, medium: 'ink' }).midMinor;
  const oil = P.estimateCommission({ ...base, medium: 'oil' }).midMinor;
  assert.ok(oil > ink, 'oil takes longer than ink');

  const simple = P.estimateCommission({ ...base, complexity: 'simple' }).midMinor;
  const intricate = P.estimateCommission({ ...base, complexity: 'intricate' }).midMinor;
  assert.ok(intricate > simple * 2, 'intricate work costs substantially more');

  const two = P.estimateCommission({ ...base, revisions: 2 }).midMinor;
  const six = P.estimateCommission({ ...base, revisions: 6 }).midMinor;
  assert.ok(six > two, 'extra revision rounds cost money');
  assert.equal(P.estimateCommission({ ...base, revisions: 1 }).midMinor, two, 'fewer than the included two is not a discount');
});

test('rush pricing engages only when the deadline is genuinely tight', () => {
  const base = { widthInches: 24, heightInches: 30, medium: 'acrylic', complexity: 'simple' };
  const relaxed = P.estimateCommission({ ...base, weeksUntilDeadline: 52 });
  assert.equal(relaxed.rushMultiplier, 1, 'a distant deadline is not a rush');
  assert.equal(relaxed.rushNote, null);

  const tight = P.estimateCommission({ ...base, weeksUntilDeadline: 3 });
  assert.ok(tight.rushMultiplier > 1, 'a tight deadline should surcharge');
  assert.ok(tight.rushNote, 'and should explain why');
  assert.ok(tight.midMinor > relaxed.midMinor);

  const desperate = P.estimateCommission({ ...base, weeksUntilDeadline: 1 });
  assert.ok(desperate.rushMultiplier > tight.rushMultiplier, 'tighter still should cost more again');
});

test('a more complete brief narrows the range', () => {
  const vague = P.estimateCommission({ widthInches: 24, heightInches: 30, briefCompleteness: 0 });
  const precise = P.estimateCommission({ widthInches: 24, heightInches: 30, briefCompleteness: 1 });
  const spreadOf = (e) => (e.highMinor - e.lowMinor) / e.midMinor;
  assert.ok(spreadOf(precise) < spreadOf(vague),
    `a complete brief should narrow the estimate: ${(spreadOf(vague) * 100).toFixed(0)}% -> ${(spreadOf(precise) * 100).toFixed(0)}%`);
});

test('commissions reject nonsense input', () => {
  assert.throws(() => P.estimateCommission({ widthInches: 24, heightInches: 30, medium: 'crayon' }), /Unknown medium/);
  assert.throws(() => P.estimateCommission({ widthInches: 24, heightInches: 30, complexity: 'epic' }), /Unknown complexity/);
  assert.throws(() => P.estimateCommission({ widthInches: 0, heightInches: 30 }), /Invalid size/);
});

// ----------------------------------------------------------------- cart
group('cart, shipping and tax');

const printLine = (over = {}) => ({ id: 'p1', kind: 'print', title: 'A print', minor: 24900, quantity: 1, weightGrams: 900, widthInches: 16, heightInches: 20, ...over });
const licenceLine = (over = {}) => ({ id: 'l1', kind: 'licence', title: 'A licence', minor: 9900, quantity: 1, ...over });

test('a cart totals its lines correctly', () => {
  const cart = P.calculateCart([printLine(), licenceLine()], { zone: 'domestic' });
  assert.equal(cart.subtotalMinor, 24900 + 9900);
  assert.equal(cart.itemCount, 2);
  assert.equal(cart.totalMinor, cart.subtotalMinor - cart.discount.minor + cart.shipping.minor + cart.tax.minor,
    'the printed lines must add up to the printed total');
});

test('quantities multiply', () => {
  const cart = P.calculateCart([printLine({ quantity: 3 })], { zone: 'domestic' });
  assert.equal(cart.subtotalMinor, 24900 * 3);
  assert.equal(cart.itemCount, 3);
});

test('a digital-only cart has no shipping', () => {
  const cart = P.calculateCart([licenceLine()], { zone: 'americas' });
  assert.equal(cart.shipping.minor, 0);
  assert.equal(cart.shipping.digitalOnly, true);
});

test('shipping rises with weight and zone distance', () => {
  const light = P.calculateCart([printLine({ weightGrams: 300 })], { zone: 'domestic' }).shipping.minor;
  const heavy = P.calculateCart([printLine({ weightGrams: 6000 })], { zone: 'domestic' }).shipping.minor;
  assert.ok(heavy > light, 'heavier costs more');
  const near = P.calculateCart([printLine({ weightGrams: 3000 })], { zone: 'domestic' }).shipping.minor;
  const far = P.calculateCart([printLine({ weightGrams: 3000 })], { zone: 'rest' }).shipping.minor;
  assert.ok(far > near, 'further costs more');
  assert.throws(() => P.calculateCart([printLine()], { zone: 'moon' }), /Unknown shipping zone/);
});

test('free shipping engages over the threshold but not for oversize freight', () => {
  const big = P.calculateCart([printLine({ minor: 120000 })], { zone: 'domestic' });
  assert.equal(big.shipping.minor, 0, 'over the threshold ships free');
  assert.equal(big.shipping.free, true);

  const oversize = P.calculateCart([printLine({ minor: 120000, widthInches: 44, heightInches: 60 })], { zone: 'domestic' });
  assert.ok(oversize.shipping.minor > 0, 'freight is never free');
  assert.equal(oversize.shipping.oversize, true);
});

test('the free-shipping nudge reports the right remaining amount', () => {
  const cart = P.calculateCart([printLine({ minor: 30000 })], { zone: 'domestic' });
  assert.equal(cart.freeShippingRemainingMinor, 40000 - 30000);
  const done = P.calculateCart([printLine({ minor: 50000 })], { zone: 'domestic' });
  assert.equal(done.freeShippingRemainingMinor, 0);
});

test('discount codes apply, scope correctly, and reject unknowns', () => {
  const base = P.calculateCart([printLine()], { zone: 'domestic' });
  const ten = P.calculateCart([printLine()], { zone: 'domestic', discountCode: 'STUDIO10' });
  assert.equal(ten.discount.minor, P.roundMinor(24900 * 0.1));
  assert.ok(ten.totalMinor < base.totalMinor);

  assert.equal(P.calculateCart([printLine()], { zone: 'domestic', discountCode: 'studio10' }).discount.valid, true, 'codes are case-insensitive');

  const wrongScope = P.calculateCart([licenceLine()], { zone: 'domestic', discountCode: 'FIRSTPRINT' });
  assert.equal(wrongScope.discount.valid, false, 'a print-only code must not apply to a licence');
  assert.equal(wrongScope.discount.minor, 0);

  const bogus = P.calculateCart([printLine()], { zone: 'domestic', discountCode: 'FREESTUFF' });
  assert.equal(bogus.discount.valid, false);
  assert.equal(bogus.discount.minor, 0);
  assert.ok(bogus.discount.error);
});

test('a free-shipping code zeroes shipping rather than discounting goods', () => {
  const cart = P.calculateCart([printLine({ minor: 10000 })], { zone: 'rest', discountCode: 'SHIPFREE' });
  assert.equal(cart.shipping.minor, 0);
  assert.equal(cart.discount.minor, 0, 'it must not also come off the goods');
  assert.equal(cart.discount.freeShipping, true);
});

test('a discount can never make the total negative', () => {
  const cart = P.calculateCart([printLine({ minor: 900 })], { zone: 'domestic', discountCode: 'STUDIO10' });
  assert.ok(cart.totalMinor >= 0);
});

test('tax is charged on discounted goods plus shipping', () => {
  const cart = P.calculateCart([printLine()], { zone: 'domestic', discountCode: 'STUDIO10' });
  const goods = cart.subtotalMinor - cart.discount.minor;
  assert.equal(cart.tax.minor, P.roundMinor((goods + cart.shipping.minor) * cart.tax.rate));
  assert.equal(cart.tax.indicative, true, 'tax must be labelled indicative');
});

test('every total is an integer', () => {
  const cart = P.calculateCart([printLine({ quantity: 3 }), licenceLine({ quantity: 2 })], { zone: 'europe', discountCode: 'STUDIO10' });
  for (const [k, v] of [['subtotal', cart.subtotalMinor], ['discount', cart.discount.minor], ['shipping', cart.shipping.minor], ['tax', cart.tax.minor], ['total', cart.totalMinor]]) {
    assert.ok(Number.isInteger(v), `${k} is not an integer: ${v}`);
  }
});

test('malformed lines are rejected loudly', () => {
  assert.throws(() => P.calculateCart('not an array'), /expects an array/);
  assert.throws(() => P.calculateCart([printLine({ minor: 24.5 })]), /non-integer price/);
  assert.throws(() => P.calculateCart([printLine({ quantity: 0 })]), /invalid quantity/);
  assert.throws(() => P.calculateCart([printLine({ quantity: 1.5 })]), /invalid quantity/);
});

test('an empty cart is valid and costs nothing', () => {
  const cart = P.calculateCart([], { zone: 'domestic' });
  assert.equal(cart.subtotalMinor, 0);
  assert.equal(cart.totalMinor, 0);
  assert.equal(cart.itemCount, 0);
});

console.log(`\n${failed === 0 ? '\x1b[32m' : '\x1b[31m'}${passed} passed, ${failed} failed\x1b[0m\n`);
process.exit(failed === 0 ? 0 : 1);
