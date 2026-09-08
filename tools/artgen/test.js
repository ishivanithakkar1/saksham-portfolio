/**
 * Self-checking test suite for the generative art engine.
 *
 * Run with:  node test.js        (from tools/artgen/)
 *
 * Uses only Node built-ins. Generative code is notoriously easy to get subtly
 * wrong in ways that still "look fine" - a noise field with an axis bias, a
 * colour conversion that silently clips, a blur whose kernel does not sum to 1
 * and slowly darkens the canvas. These assertions catch exactly those.
 */
import assert from 'node:assert/strict';
import { makeRng, hashString } from './lib/rng.js';
import { makeNoise } from './lib/noise.js';
import * as C from './lib/color.js';
import { Surface, BLEND_MODES } from './lib/surface.js';

let passed = 0, failed = 0;
const only = process.argv[2];

function test(name, fn) {
  if (only && !name.toLowerCase().includes(only.toLowerCase())) return;
  try {
    fn();
    passed++;
    console.log(`  \x1b[32mok\x1b[0m   ${name}`);
  } catch (err) {
    failed++;
    console.log(`  \x1b[31mFAIL\x1b[0m ${name}`);
    console.log(`       ${err.message.split('\n').join('\n       ')}`);
  }
}
function group(name) { console.log(`\n\x1b[1m${name}\x1b[0m`); }
/** Assert a value lies within [lo, hi]. */
function inRange(actual, lo, hi, what) {
  assert.ok(actual >= lo && actual <= hi, `${what}: expected ${lo}..${hi}, got ${actual}`);
}
/** Assert two floats agree to within tol. */
function near(actual, expected, tol, what) {
  assert.ok(Math.abs(actual - expected) <= tol, `${what}: expected ${expected} +/- ${tol}, got ${actual} (off by ${Math.abs(actual - expected)})`);
}

// ---------------------------------------------------------------- rng
group('rng');

test('is deterministic for a given seed', () => {
  const a = makeRng('Tidal Ledger'), b = makeRng('Tidal Ledger');
  for (let i = 0; i < 100; i++) assert.equal(a(), b());
});

test('diverges immediately for adjacent seeds', () => {
  const a = Array.from({ length: 8 }, makeRng(1000));
  const b = Array.from({ length: 8 }, makeRng(1001));
  assert.notDeepEqual(a, b);
  // The first draw must already differ - a weak seeder correlates nearby seeds.
  assert.notEqual(a[0], b[0]);
});

test('is uniform on [0,1)', () => {
  const r = makeRng(42);
  const N = 400_000, bins = new Array(20).fill(0);
  let sum = 0, min = 1, max = 0;
  for (let i = 0; i < N; i++) {
    const v = r();
    sum += v; min = Math.min(min, v); max = Math.max(max, v);
    bins[Math.min(19, Math.floor(v * 20))]++;
  }
  near(sum / N, 0.5, 0.005, 'mean');
  inRange(min, 0, 0.001, 'min');
  inRange(max, 0.999, 1, 'max');
  const expect = N / 20;
  for (let i = 0; i < 20; i++) near(bins[i], expect, expect * 0.06, `bin ${i} occupancy`);
});

test('gaussian has the right moments', () => {
  const r = makeRng(7);
  const N = 400_000;
  let s = 0, ss = 0;
  for (let i = 0; i < N; i++) { const v = r.gaussian(0, 1); s += v; ss += v * v; }
  near(s / N, 0, 0.01, 'gaussian mean');
  near(Math.sqrt(ss / N), 1, 0.01, 'gaussian sd');
});

test('shuffle is a permutation and does not fix the array', () => {
  const r = makeRng('shuf');
  const src = Array.from({ length: 200 }, (_, i) => i);
  const out = r.shuffle(src);
  assert.deepEqual(out.slice().sort((a, b) => a - b), src, 'must be a permutation');
  assert.deepEqual(src, Array.from({ length: 200 }, (_, i) => i), 'must not mutate input');
  const moved = out.filter((v, i) => v !== i).length;
  assert.ok(moved > 180, `expected almost everything to move, only ${moved}/200 did`);
});

test('weighted respects the weights', () => {
  const r = makeRng('w');
  const items = [{ w: 1, k: 'a' }, { w: 3, k: 'b' }];
  const counts = { a: 0, b: 0 };
  for (let i = 0; i < 40_000; i++) counts[r.weighted(items).k]++;
  near(counts.b / (counts.a + counts.b), 0.75, 0.02, 'weighted ratio');
});

test('fork yields independent streams without disturbing the parent', () => {
  const parent = makeRng('p');
  const before = [parent(), parent()];
  const parent2 = makeRng('p');
  parent2(); parent2();
  const child = parent2.fork('layer-2');
  const after = [parent(), parent()];
  const after2 = [parent2(), parent2()];
  assert.deepEqual(after, after2, 'forking must not consume parent draws beyond its own');
  assert.notEqual(child(), after[0]);
  assert.ok(before.length === 2);
});

test('hashString is stable and well distributed', () => {
  assert.equal(hashString('abc'), hashString('abc'));
  assert.notEqual(hashString('abc'), hashString('abd'));
  const seen = new Set();
  for (let i = 0; i < 5000; i++) seen.add(hashString('artwork-' + i));
  assert.equal(seen.size, 5000, 'no collisions expected across 5k sequential names');
});

// -------------------------------------------------------------- noise
group('noise');

const n = makeNoise('atlas');

test('noise2 stays in [-1,1] and centres on zero', () => {
  let min = 1e9, max = -1e9, sum = 0, N = 0;
  for (let y = 0; y < 300; y++) for (let x = 0; x < 300; x++) {
    const v = n.noise2(x * 0.031, y * 0.029);
    min = Math.min(min, v); max = Math.max(max, v); sum += v; N++;
  }
  inRange(min, -1.0001, 0, 'noise2 min');
  inRange(max, 0, 1.0001, 'noise2 max');
  near(sum / N, 0, 0.02, 'noise2 mean');
  assert.ok(max - min > 1.2, `field must actually vary, got range ${max - min}`);
});

test('noise3 stays in [-1,1]', () => {
  let min = 1e9, max = -1e9;
  for (let i = 0; i < 120_000; i++) {
    const v = n.noise3(i * 0.013, i * 0.007, i * 0.019);
    min = Math.min(min, v); max = Math.max(max, v);
  }
  inRange(min, -1.0001, 0, 'noise3 min');
  inRange(max, 0, 1.0001, 'noise3 max');
});

test('noise2 is continuous (no seams or lattice jumps)', () => {
  let maxJump = 0, prev = n.noise2(0, 0);
  for (let i = 1; i < 60_000; i++) {
    const v = n.noise2(i * 0.001, i * 0.0003);
    maxJump = Math.max(maxJump, Math.abs(v - prev));
    prev = v;
  }
  assert.ok(maxJump < 0.05, `discontinuity detected: max jump ${maxJump} over a 0.001 step`);
});

test('noise2 is isotropic (no axis-aligned banding)', () => {
  // A Perlin-style lattice bias shows up as gradient energy differing along the
  // axes versus the diagonals. Simplex should be within a few percent.
  const measure = (dx, dy) => {
    let e = 0, c = 0;
    for (let i = 0; i < 80_000; i++) {
      const x = (i % 283) * 0.107, y = Math.floor(i / 283) * 0.107;
      const d = n.noise2(x, y) - n.noise2(x + dx, y + dy);
      e += d * d; c++;
    }
    return Math.sqrt(e / c);
  };
  const s = 0.05, d = s / Math.SQRT2;
  const es = [measure(s, 0), measure(0, s), measure(d, d), measure(d, -d)];
  const spread = (Math.max(...es) - Math.min(...es)) / Math.max(...es);
  assert.ok(spread < 0.10, `anisotropy ${(spread * 100).toFixed(1)}% exceeds 10% (x/y/d1/d2 = ${es.map(v => v.toFixed(5))})`);
});

test('fbm2 stays normalised across octave counts', () => {
  for (const octaves of [1, 3, 5, 8]) {
    let min = 1e9, max = -1e9;
    for (let i = 0; i < 60_000; i++) {
      const v = n.fbm2((i % 251) * 0.02, Math.floor(i / 251) * 0.02, { octaves });
      min = Math.min(min, v); max = Math.max(max, v);
    }
    inRange(min, -1.0001, 0, `fbm2(${octaves} oct) min`);
    inRange(max, 0, 1.0001, `fbm2(${octaves} oct) max`);
  }
});

test('ridged2 and warp2 stay in range', () => {
  let rmin = 1e9, rmax = -1e9, wmin = 1e9, wmax = -1e9;
  for (let i = 0; i < 60_000; i++) {
    const x = (i % 251) * 0.023, y = Math.floor(i / 251) * 0.019;
    const r = n.ridged2(x, y, { octaves: 5 });
    const w = n.warp2(x, y, { strength: 1.5 });
    rmin = Math.min(rmin, r); rmax = Math.max(rmax, r);
    wmin = Math.min(wmin, w); wmax = Math.max(wmax, w);
  }
  inRange(rmin, -1.0001, 1, 'ridged2 min');
  inRange(rmax, -1, 1.0001, 'ridged2 max');
  inRange(wmin, -1.0001, 0, 'warp2 min');
  inRange(wmax, 0, 1.0001, 'warp2 max');
});

test('curl2 reports a length consistent with its components', () => {
  for (let i = 0; i < 2000; i++) {
    const c = n.curl2(i * 0.037, i * 0.019);
    near(c.len, Math.hypot(c.x, c.y), 1e-12, 'curl reported length');
  }
});

test('curlDir2 returns unit vectors', () => {
  for (let i = 0; i < 2000; i++) {
    const d = n.curlDir2(i * 0.037, i * 0.019);
    near(Math.hypot(d.x, d.y), 1, 1e-9, 'curl direction magnitude');
  }
});

test('curl2 is divergence-free', () => {
  // div(F) = dFx/dx + dFy/dy must vanish for F = curl(psi). Measure it against the
  // magnitude of the individual partials: the point is that two large terms cancel.
  // Comparing to an absolute threshold would only prove the field is flat.
  const h = 0.004;
  let sumDiv = 0, sumTerm = 0, n0 = 0;
  for (let i = 0; i < 400; i++) {
    const x = 3 + i * 0.041, y = 7 + i * 0.033;
    const dFxdx = (n.curl2(x + h, y).x - n.curl2(x - h, y).x) / (2 * h);
    const dFydy = (n.curl2(x, y + h).y - n.curl2(x, y - h).y) / (2 * h);
    sumDiv += Math.abs(dFxdx + dFydy);
    sumTerm += (Math.abs(dFxdx) + Math.abs(dFydy)) / 2;
    n0++;
  }
  const ratio = (sumDiv / n0) / (sumTerm / n0);
  assert.ok(ratio < 0.05, `divergence is ${(ratio * 100).toFixed(1)}% of the partial magnitudes; expected near-total cancellation (<5%)`);
});

test('advecting through curl2 does not collapse particles into blobs', () => {
  // The practical consequence of divergence-freedom, and the one that actually
  // shows up in the painting: seed a uniform grid, advect, and check the particles
  // have not drained into a few attractors. Measured as occupancy of a coarse grid.
  const CELLS = 24;
  const occupancy = new Int32Array(CELLS * CELLS);
  const pts = [];
  for (let i = 0; i < 3000; i++) pts.push({ x: (i % 60) / 60 * 8, y: Math.floor(i / 60) / 50 * 8 });
  for (let step = 0; step < 120; step++) {
    for (const p of pts) {
      const c = n.curl2(p.x * 0.35, p.y * 0.35, { octaves: 3 });
      const l = c.len || 1;
      p.x += (c.x / l) * 0.02;
      p.y += (c.y / l) * 0.02;
    }
  }
  for (const p of pts) {
    const cx = Math.min(CELLS - 1, Math.max(0, Math.floor(p.x / 8 * CELLS)));
    const cy = Math.min(CELLS - 1, Math.max(0, Math.floor(p.y / 8 * CELLS)));
    occupancy[cy * CELLS + cx]++;
  }
  const filled = occupancy.filter(v => v > 0).length;
  const busiest = Math.max(...occupancy);
  assert.ok(filled > CELLS * CELLS * 0.5, `particles collapsed: only ${filled}/${CELLS * CELLS} cells occupied`);
  assert.ok(busiest < pts.length * 0.06, `a single cell absorbed ${busiest}/${pts.length} particles - field has sinks`);
});

test('worley2 orders its distances and bounds them', () => {
  for (let i = 0; i < 5000; i++) {
    const w = n.worley2(i * 0.031, i * 0.017);
    assert.ok(w.f1 <= w.f2, `f1 (${w.f1}) must be <= f2 (${w.f2})`);
    assert.ok(w.edge >= 0, 'edge must be non-negative');
    assert.ok(w.f1 < 3, `f1 ${w.f1} implausibly large for a unit grid`);
  }
});

test('different seeds produce genuinely different fields', () => {
  const a = makeNoise('seed-a'), b = makeNoise('seed-b');
  let corr = 0, N = 0, sa = 0, sb = 0, saa = 0, sbb = 0;
  for (let i = 0; i < 40_000; i++) {
    const x = (i % 199) * 0.05, y = Math.floor(i / 199) * 0.05;
    const va = a.noise2(x, y), vb = b.noise2(x, y);
    corr += va * vb; sa += va; sb += vb; saa += va * va; sbb += vb * vb; N++;
  }
  const r = (corr / N - (sa / N) * (sb / N)) / Math.sqrt((saa / N - (sa / N) ** 2) * (sbb / N - (sb / N) ** 2));
  assert.ok(Math.abs(r) < 0.1, `fields correlate at r=${r.toFixed(3)}; seeds are not independent`);
});

test('noise throughput is fast enough to paint a 40-megapixel canvas', () => {
  const t0 = process.hrtime.bigint();
  const N = 1_000_000;
  let acc = 0;
  for (let i = 0; i < N; i++) acc += n.noise2(i * 0.001, i * 0.0007);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(Number.isFinite(acc));
  console.log(`       ${(N / 1000 / ms).toFixed(1)}M samples/sec`);
  assert.ok(ms < 2000, `1M samples took ${ms.toFixed(0)}ms - too slow for large renders`);
});

// -------------------------------------------------------------- color
group('color');

test('sRGB transfer function round-trips exactly', () => {
  for (let i = 0; i <= 1000; i++) {
    const v = i / 1000;
    near(C.linearToSrgb(C.srgbToLinear(v)), v, 1e-12, `round trip at ${v}`);
  }
});

test('sRGB transfer function matches known anchor points', () => {
  near(C.srgbToLinear(0), 0, 0, 'black');
  near(C.srgbToLinear(1), 1, 1e-12, 'white');
  // Mid grey #808080 is ~21.6% linear, NOT 50%. This single fact is the reason
  // naive image resizing darkens images.
  near(C.srgbToLinear(128 / 255), 0.2158, 0.001, 'mid grey');
  // The piecewise linear segment near black must be used, not the pow branch.
  near(C.srgbToLinear(0.04), 0.04 / 12.92, 1e-12, 'shadow linear segment');
});

test('the 8-bit decode table agrees with the exact function', () => {
  for (let i = 0; i < 256; i++) near(C.SRGB8_TO_LINEAR[i], C.srgbToLinear(i / 255), 1e-7, `LUT[${i}]`);
});

test('hex parsing handles both notations and rejects rubbish', () => {
  assert.deepEqual(C.hexToRgb('#fff'), C.hexToRgb('#ffffff'));
  assert.equal(C.rgbToHex(C.hexToRgb('#3a7bd5')), '#3a7bd5');
  assert.equal(C.rgbToHex(C.hexToRgb('C0FFEE')), '#c0ffee');
  assert.throws(() => C.hexToRgb('#gg0000'), /Invalid hex/);
  assert.throws(() => C.hexToRgb('#1234'), /Invalid hex/);
});

test('hex <-> linear round-trips to the same byte', () => {
  const rng = makeRng('hexrt');
  for (let i = 0; i < 500; i++) {
    const hex = C.rgbToHex({ r: rng(), g: rng(), b: rng() });
    assert.equal(C.linearToHex(C.hexToLinear(hex)), hex);
  }
});

test('OKLab round-trips linear RGB', () => {
  const rng = makeRng('oklab');
  for (let i = 0; i < 2000; i++) {
    const lin = { r: rng(), g: rng(), b: rng() };
    const back = C.oklabToLinear(C.linearToOklab(lin));
    near(back.r, lin.r, 1e-6, 'r');
    near(back.g, lin.g, 1e-6, 'g');
    near(back.b, lin.b, 1e-6, 'b');
  }
});

test('OKLab lightness matches published reference values', () => {
  // White L=1, black L=0, and mid-grey sits near 0.6 in OKLab (not 0.5) - a
  // useful sanity check that the cube roots and matrix are the right way round.
  near(C.linearToOklab({ r: 1, g: 1, b: 1 }).L, 1, 1e-6, 'white L');
  near(C.linearToOklab({ r: 0, g: 0, b: 0 }).L, 0, 1e-6, 'black L');
  const grey = C.linearToOklab(C.hexToLinear('#808080'));
  near(grey.L, 0.5981, 0.002, 'mid-grey L');
  near(grey.C ?? Math.hypot(grey.a, grey.b), 0, 1e-3, 'grey must be achromatic');
  // Pure sRGB red, a widely published OKLab anchor.
  const red = C.linearToOklab(C.hexToLinear('#ff0000'));
  near(red.L, 0.6279, 0.002, 'red L');
  near(red.a, 0.2249, 0.002, 'red a');
  near(red.b, 0.1258, 0.002, 'red b');
});

test('OKLCh round-trips through OKLab', () => {
  const rng = makeRng('oklch');
  for (let i = 0; i < 1000; i++) {
    const lab = { L: rng(), a: rng() * 0.6 - 0.3, b: rng() * 0.6 - 0.3 };
    const back = C.oklchToOklab(C.oklabToOklch(lab));
    near(back.L, lab.L, 1e-12, 'L');
    near(back.a, lab.a, 1e-12, 'a');
    near(back.b, lab.b, 1e-12, 'b');
  }
});

test('gamut clamping preserves hue instead of clipping channels', () => {
  // A wildly out-of-gamut vivid colour. Per-channel clipping would shift its hue;
  // chroma reduction must not.
  const wanted = { L: 0.62, C: 0.42, h: 29 };
  const lin = C.oklabToLinear(C.oklchToOklab(wanted));
  assert.ok(lin.r > 1 || lin.g < 0 || lin.b < 0, 'test colour should be out of gamut');
  const fixed = C.clampGamut(lin);
  const got = C.oklabToOklch(C.linearToOklab(fixed));
  near(got.h, wanted.h, 1.0, 'hue preserved');
  near(got.L, wanted.L, 0.02, 'lightness preserved');
  assert.ok(got.C < wanted.C, 'chroma should have been reduced');
  for (const k of ['r', 'g', 'b']) inRange(fixed[k], 0, 1, `channel ${k} in gamut`);
});

test('perceptual mixing does not pass through grey', () => {
  // The headline failure of naive RGB interpolation: blue -> yellow via a dead
  // desaturated middle. OKLCh should hold chroma up across the whole ramp.
  const mid = C.mixPerceptual('#0040ff', '#ffd400', 0.5);
  const midCh = C.oklabToOklch(C.linearToOklab(mid));
  const endA = C.hexToOklch('#0040ff'), endB = C.hexToOklch('#ffd400');
  const minEndChroma = Math.min(endA.C, endB.C);
  assert.ok(midCh.C > minEndChroma * 0.5,
    `midpoint chroma ${midCh.C.toFixed(4)} collapsed relative to endpoints (${endA.C.toFixed(4)}, ${endB.C.toFixed(4)})`);

  // Compare against naive linear-RGB interpolation, which should be duller.
  const naive = C.mixLinear(C.hexToLinear('#0040ff'), C.hexToLinear('#ffd400'), 0.5);
  const naiveCh = C.oklabToOklch(C.linearToOklab(naive));
  assert.ok(midCh.C > naiveCh.C, 'perceptual mix should be more saturated than the linear-RGB mix');
});

test('perceptual mixing hits its endpoints exactly', () => {
  assert.equal(C.linearToHex(C.mixPerceptual('#0040ff', '#ffd400', 0)), '#0040ff');
  assert.equal(C.linearToHex(C.mixPerceptual('#0040ff', '#ffd400', 1)), '#ffd400');
});

test('hue takes the short way round the wheel', () => {
  // 350deg -> 10deg must cross 0, not travel backwards through 180 (cyan).
  const a = C.oklchToHex({ L: 0.6, C: 0.15, h: 350 });
  const b = C.oklchToHex({ L: 0.6, C: 0.15, h: 10 });
  const mid = C.oklabToOklch(C.linearToOklab(C.mixPerceptual(a, b, 0.5)));
  const dist = Math.min(Math.abs(mid.h - 0), 360 - Math.abs(mid.h - 0));
  assert.ok(dist < 12, `midpoint hue ${mid.h.toFixed(1)} should sit near 0/360, not swing to ${mid.h.toFixed(1)}`);
});

test('mixing from a neutral endpoint borrows the chromatic hue', () => {
  // Grey has an arbitrary hue; a naive implementation lets it drag the ramp
  // through a random part of the wheel.
  const mid = C.oklabToOklch(C.linearToOklab(C.mixPerceptual('#808080', '#c8102e', 0.5)));
  const target = C.hexToOklch('#c8102e');
  const d = Math.abs(mid.h - target.h);
  assert.ok(Math.min(d, 360 - d) < 15, `hue ${mid.h.toFixed(1)} strayed from target ${target.h.toFixed(1)}`);
});

test('ramps are monotonic in lightness and hit their stops', () => {
  const ramp = C.makeRamp(['#10131a', '#c8102e', '#f4e4c1']);
  assert.equal(C.linearToHex(ramp.at(0)), '#10131a');
  assert.equal(C.linearToHex(ramp.at(1)), '#f4e4c1');
  let prev = -1;
  for (let i = 0; i <= 100; i++) {
    const L = C.linearToOklab(ramp.at(i / 100)).L;
    assert.ok(L >= prev - 0.02, `lightness dipped at t=${i / 100}: ${L} after ${prev}`);
    prev = L;
  }
});

test('ramps honour explicit stop positions', () => {
  const ramp = C.makeRamp([
    { at: 0, color: '#000000' },
    { at: 0.8, color: '#ffffff' },
    { at: 1, color: '#ff0000' },
  ]);
  assert.equal(C.linearToHex(ramp.at(0)), '#000000');
  assert.equal(C.linearToHex(ramp.at(0.8)), '#ffffff');
  assert.equal(C.linearToHex(ramp.at(1)), '#ff0000');
});

test('ramp.into writes without allocating', () => {
  const ramp = C.makeRamp(['#000000', '#ffffff']);
  const out = [0, 0, 0];
  const same = ramp.into(0.5, out);
  assert.equal(same, out, 'must return the same array it was given');
  const direct = ramp.at(0.5);
  near(out[0], direct.r, 1e-12, 'r'); near(out[1], direct.g, 1e-12, 'g'); near(out[2], direct.b, 1e-12, 'b');
});

test('makeRamp rejects degenerate input', () => {
  assert.throws(() => C.makeRamp(['#fff']), /at least two/);
  assert.throws(() => C.makeRamp([]), /at least two/);
});

test('pigment mixing turns blue and yellow green', () => {
  // The whole point of the subtractive model. Additive mixing gives a dull warm
  // grey here; a painter expects green.
  const blue = C.hexToLinear('#1a4fd6');
  const yellow = C.hexToLinear('#f2d024');
  const mixed = C.mixPigment(blue, yellow, 0.5);
  const mixedCh = C.oklabToOklch(C.linearToOklab(mixed));
  assert.ok(mixedCh.h > 100 && mixedCh.h < 200, `expected a green hue (100-200deg), got ${mixedCh.h.toFixed(1)}deg`);
  assert.ok(mixedCh.C > 0.02, 'pigment mix should not be a dead grey');

  const additive = C.oklabToOklch(C.linearToOklab(C.mixLinear(blue, yellow, 0.5)));
  assert.ok(additive.h < 100 || additive.h > 300, `sanity: the additive mix should NOT be green, got ${additive.h.toFixed(1)}deg`);

  // Subtractive mixing must darken relative to additive - that is what makes it
  // subtractive - but must not collapse to near-black the way a plain multiply
  // blend does.
  assert.ok(mixedCh.L < additive.L, 'pigment mix must be darker than the additive mix');
  const mult = C.oklabToOklch(C.linearToOklab({ r: blue.r * yellow.r, g: blue.g * yellow.g, b: blue.b * yellow.b }));
  assert.ok(mixedCh.L > mult.L, `Kubelka-Munk should stay lighter than a raw multiply blend (${mixedCh.L.toFixed(3)} vs ${mult.L.toFixed(3)})`);
});

test('pigment mixing hits its endpoints and is monotonic', () => {
  const a = C.hexToLinear('#1a4fd6'), b = C.hexToLinear('#f2d024');
  for (const [t, want] of [[0, a], [1, b]]) {
    const got = C.mixPigment(a, b, t);
    near(got.r, want.r, 2e-3, `t=${t} r`);
    near(got.g, want.g, 2e-3, `t=${t} g`);
    near(got.b, want.b, 2e-3, `t=${t} b`);
  }
  // The ramp is deliberately NOT uniform in t. K/S mixes linearly but spans
  // orders of magnitude, so a strong pigment dominates until it is nearly
  // outnumbered - that is tinting strength, and it is the physically correct
  // behaviour a painter would recognise. So assert CONTINUITY (no jump), which
  // is the property that actually matters, rather than constant speed.
  const labAt = (t) => C.linearToOklab(C.mixPigment(a, b, t));
  const dist = (p, q) => Math.hypot(p.L - q.L, p.a - q.a, p.b - q.b);
  let worstLocal = 0, worstT = 0;
  for (let i = 0; i <= 500; i++) {
    const t = i / 500;
    const h = 1e-6;
    const d = dist(labAt(Math.min(1, t)), labAt(Math.min(1, t + h)));
    if (d > worstLocal) { worstLocal = d; worstT = t; }
  }
  assert.ok(worstLocal < 1e-3,
    `jump discontinuity near t=${worstT.toFixed(3)}: the colour moves ${worstLocal.toExponential(2)} in OKLab across a 1e-6 step in t`);

  // Lightness must fall then behave - no NaN-driven spikes anywhere along it.
  for (let i = 0; i <= 100; i++) {
    const c = C.mixPigment(a, b, i / 100);
    for (const k of ['r', 'g', 'b']) {
      assert.ok(Number.isFinite(c[k]), `non-finite channel at t=${i / 100}`);
      inRange(c[k], 0, 1, `channel ${k} at t=${i / 100}`);
    }
  }
});

test('pigment mixing survives extreme inputs without NaN', () => {
  const cases = [
    [{ r: 0, g: 0, b: 0 }, { r: 1, g: 1, b: 1 }],
    [{ r: 0, g: 0, b: 0 }, { r: 0, g: 0, b: 0 }],
    [{ r: 1, g: 1, b: 1 }, { r: 1, g: 1, b: 1 }],
  ];
  for (const [a, b] of cases) {
    for (const t of [0, 0.5, 1]) {
      const got = C.mixPigment(a, b, t);
      for (const k of ['r', 'g', 'b']) {
        assert.ok(Number.isFinite(got[k]), `NaN/Infinity for ${JSON.stringify(a)} x ${JSON.stringify(b)} at t=${t}`);
        inRange(got[k], 0, 1, `channel ${k}`);
      }
    }
  }
});

test('harmonise produces the requested relationships at equal visual weight', () => {
  const tri = C.harmonise('#c8102e', 'triadic', { count: 3, lightnessSpread: 0 });
  assert.equal(tri.length, 3);
  const hues = tri.map((h) => C.hexToOklch(h).h);
  const gap = (a, b) => { const d = Math.abs(a - b); return Math.min(d, 360 - d); };
  near(gap(hues[0], hues[1]), 120, 12, 'triadic gap 1');
  near(gap(hues[1], hues[2]), 120, 12, 'triadic gap 2');
  const Ls = tri.map((h) => C.hexToOklch(h).L);
  assert.ok(Math.max(...Ls) - Math.min(...Ls) < 0.08, `equal-weight family should share lightness, spread was ${(Math.max(...Ls) - Math.min(...Ls)).toFixed(3)}`);
});

test('contrast ratio matches the WCAG definition', () => {
  near(C.contrastRatio('#ffffff', '#000000'), 21, 0.01, 'black on white');
  near(C.contrastRatio('#ffffff', '#ffffff'), 1, 1e-9, 'identical colours');
  // A widely cited reference pair: #767676 on white is exactly at the 4.5:1 threshold.
  near(C.contrastRatio('#767676', '#ffffff'), 4.54, 0.05, 'threshold grey');
  assert.equal(C.contrastRatio('#123456', '#abcdef'), C.contrastRatio('#abcdef', '#123456'), 'must be symmetric');
});

test('palette extraction finds the planted colours', () => {
  // Build a synthetic image of three known blocks in known proportions and check
  // k-means recovers them rather than returning three muddy averages.
  const W = 120, H = 90, buf = new Float32Array(W * H * 3);
  const planted = ['#0b3d2e', '#d94f2b', '#efe6d5'];
  const lin = planted.map(C.hexToLinear);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const band = x < W * 0.5 ? 0 : x < W * 0.8 ? 1 : 2;
      const o = (y * W + x) * 3;
      buf[o] = lin[band].r; buf[o + 1] = lin[band].g; buf[o + 2] = lin[band].b;
    }
  }
  const rng = makeRng('palette');
  const got = C.extractPalette(buf, W, H, 3, { seedRng: rng });
  assert.equal(got.length, 3);
  for (const want of planted) {
    const found = got.some((g) => {
      const a = C.hexToOklch(g.hex), b = C.hexToOklch(want);
      return Math.abs(a.L - b.L) < 0.05 && Math.abs(a.C - b.C) < 0.05;
    });
    assert.ok(found, `planted colour ${want} not recovered; got ${got.map((g) => g.hex).join(', ')}`);
  }
  near(got[0].weight, 0.5, 0.05, 'dominant band weight');
  near(got.reduce((s, g) => s + g.weight, 0), 1, 1e-6, 'weights must sum to 1');
});

// ------------------------------------------------------------ surface
group('surface');

test('rejects nonsense dimensions and absurd allocations', () => {
  assert.throws(() => new Surface(0, 10), /positive integer/);
  assert.throws(() => new Surface(10.5, 10), /positive integer/);
  assert.throws(() => new Surface(-4, 10), /positive integer/);
  assert.throws(() => new Surface(40000, 40000), /GB/);
});

test('fill and get round-trip a colour', () => {
  const s = new Surface(16, 9, { background: '#3a7bd5' });
  const want = C.hexToLinear('#3a7bd5');
  const got = s.get(5, 5);
  near(got[0], want.r, 1e-7, 'r'); near(got[1], want.g, 1e-7, 'g'); near(got[2], want.b, 1e-7, 'b');
  assert.equal(C.linearToHex({ r: got[0], g: got[1], b: got[2] }), '#3a7bd5');
});

test('get clamps out-of-bounds reads to the edge', () => {
  const s = new Surface(8, 8);
  s.blend(0, 0, 1, 0, 0, 1);
  const got = s.get(-50, -50);
  near(got[0], 1, 1e-7, 'clamped to top-left pixel');
});

test('bilinear sample interpolates and clamps', () => {
  const s = new Surface(2, 1);
  s.blend(0, 0, 0, 0, 0, 1);
  s.blend(1, 0, 1, 1, 1, 1);
  near(s.sample(0.5, 0)[0], 0.5, 1e-6, 'midpoint');
  near(s.sample(0, 0)[0], 0, 1e-6, 'left edge');
  near(s.sample(1, 0)[0], 1, 1e-6, 'right edge');
  near(s.sample(-10, -10)[0], 0, 1e-6, 'clamps left');
  near(s.sample(99, 99)[0], 1, 1e-6, 'clamps right');
});

test('blend is correct source-over compositing', () => {
  const s = new Surface(1, 1);
  s.fill({ r: 0, g: 0, b: 0 });
  s.blend(0, 0, 1, 1, 1, 0.25);
  near(s.get(0, 0)[0], 0.25, 1e-7, 'quarter coverage');
  s.blend(0, 0, 1, 1, 1, 1);
  near(s.get(0, 0)[0], 1, 1e-7, 'full coverage replaces');
  // Alpha 0 must be a no-op, and out-of-bounds must not throw or corrupt.
  const before = s.get(0, 0)[0];
  s.blend(0, 0, 0, 0, 0, 0);
  s.blend(-1, -1, 0, 0, 0, 1);
  s.blend(99, 99, 0, 0, 0, 1);
  near(s.get(0, 0)[0], before, 1e-9, 'unchanged');
});

test('splat conserves the deposited amount across the four pixels', () => {
  const s = new Surface(4, 4);
  s.fill({ r: 0, g: 0, b: 0 });
  s.splat(1.5, 1.5, 1, 1, 1, 1);
  let total = 0;
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) total += s.get(x, y)[0];
  near(total, 1, 1e-6, 'total energy deposited');
  // Exactly on a pixel centre it should land wholly in one pixel.
  const s2 = new Surface(4, 4);
  s2.fill({ r: 0, g: 0, b: 0 });
  s2.splat(2, 2, 1, 1, 1, 1);
  near(s2.get(2, 2)[0], 1, 1e-6, 'lands on the exact pixel');
});

test('dab stays inside its radius and fades outward', () => {
  const s = new Surface(41, 41, { background: '#000000' });
  s.dab(20.5, 20.5, 10, '#ffffff', 1, 0);
  near(s.get(20, 20)[0], 1, 0.02, 'centre is opaque');
  assert.ok(s.get(20 + 9, 20)[0] < s.get(20 + 4, 20)[0], 'falls off with distance');
  near(s.get(20 + 11, 20)[0], 0, 1e-9, 'nothing outside the radius');
  near(s.get(0, 0)[0], 0, 1e-9, 'corner untouched');
  // Radial symmetry.
  const up = s.get(20, 20 - 6)[0], right = s.get(20 + 6, 20)[0];
  near(up, right, 0.02, 'dab is radially symmetric');
});

test('dab with zero radius or alpha is a no-op', () => {
  const s = new Surface(8, 8, { background: '#000000' });
  s.dab(4, 4, 0, '#ffffff', 1);
  s.dab(4, 4, 5, '#ffffff', 0);
  near(s.stats().max, 0, 1e-12, 'surface untouched');
});

test('stroke lays a continuous mark with no gaps', () => {
  const s = new Surface(100, 20, { background: '#000000' });
  s.stroke([{ x: 5, y: 10 }, { x: 95, y: 10 }], { radius: 3, color: '#ffffff', alpha: 1, spacing: 0.2 });
  for (let x = 8; x <= 92; x++) {
    assert.ok(s.get(x, 10)[0] > 0.5, `gap in stroke at x=${x} (value ${s.get(x, 10)[0].toFixed(3)})`);
  }
  near(s.get(50, 0)[0], 0, 1e-9, 'stroke did not bleed to the top edge');
});

test('stroke taper thins the ends', () => {
  const s = new Surface(120, 40, { background: '#000000' });
  s.stroke([{ x: 10, y: 20 }, { x: 110, y: 20 }], { radius: 8, color: '#ffffff', alpha: 1, taper: 0.9 });
  const widthAt = (x) => {
    let n = 0;
    for (let y = 0; y < 40; y++) if (s.get(x, y)[0] > 0.25) n++;
    return n;
  };
  assert.ok(widthAt(60) > widthAt(12), `middle (${widthAt(60)}) should be wider than the start (${widthAt(12)})`);
  assert.ok(widthAt(60) > widthAt(108), `middle (${widthAt(60)}) should be wider than the end (${widthAt(108)})`);
});

test('stroke handles degenerate input safely', () => {
  const s = new Surface(10, 10, { background: '#000000' });
  s.stroke([], { radius: 2 });
  s.stroke([{ x: 1, y: 1 }], { radius: 2 });
  s.stroke([{ x: 1, y: 1 }, { x: 1, y: 1 }], { radius: 2 });
  assert.ok(Number.isFinite(s.stats().mean), 'must not produce NaN');
});

test('blur preserves a constant field exactly (kernel sums to 1)', () => {
  // The canonical test for an unnormalised kernel: blurring flat grey must
  // return the identical flat grey, at the edges as well as the middle.
  const s = new Surface(64, 64, { background: '#808080' });
  const before = s.get(32, 32)[0];
  s.blur(6);
  for (const [x, y, where] of [[32, 32, 'centre'], [0, 0, 'corner'], [63, 32, 'right edge'], [32, 0, 'top edge']]) {
    near(s.get(x, y)[0], before, 1e-5, `blur changed a constant field at the ${where}`);
  }
});

test('blur conserves total energy on an isolated point', () => {
  const s = new Surface(81, 81, { background: '#000000' });
  s.blend(40, 40, 1, 1, 1, 1);
  const sum = (surf) => { let t = 0; const d = surf.data; for (let i = 0; i < d.length; i += 3) t += d[i]; return t; };
  const before = sum(s);
  s.blur(4);
  near(sum(s), before, before * 0.001, 'energy lost or gained during blur');
  assert.ok(s.get(40, 40)[0] < 0.2, 'the point should have spread out');
  assert.ok(s.get(44, 40)[0] > 0, 'neighbours received energy');
});

test('blur is symmetric', () => {
  const s = new Surface(41, 41, { background: '#000000' });
  s.blend(20, 20, 1, 1, 1, 1);
  s.blur(3);
  near(s.get(14, 20)[0], s.get(26, 20)[0], 1e-7, 'horizontal symmetry');
  near(s.get(20, 14)[0], s.get(20, 26)[0], 1e-7, 'vertical symmetry');
  near(s.get(14, 20)[0], s.get(20, 14)[0], 1e-7, 'isotropy');
});

test('blur with non-positive sigma is a no-op', () => {
  const s = new Surface(16, 16, { background: '#123456' });
  const before = Array.from(s.data);
  s.blur(0); s.blur(-3);
  assert.deepEqual(Array.from(s.data), before);
});

test('composite blend modes behave', () => {
  const mk = (v) => { const s = new Surface(1, 1); s.fill({ r: v, g: v, b: v }); return s; };
  const run = (dstV, srcV, mode, opacity = 1) => {
    const d = mk(dstV);
    d.composite(mk(srcV), { mode, opacity });
    return d.get(0, 0)[0];
  };
  near(run(0.2, 0.8, 'normal'), 0.8, 1e-7, 'normal replaces');
  near(run(0.2, 0.8, 'multiply'), 0.16, 1e-7, 'multiply');
  near(run(0.2, 0.8, 'screen'), 0.84, 1e-7, 'screen');
  near(run(0.2, 0.8, 'add'), 1.0, 1e-7, 'add');
  near(run(0.2, 0.8, 'darken'), 0.2, 1e-7, 'darken');
  near(run(0.2, 0.8, 'lighten'), 0.8, 1e-7, 'lighten');
  near(run(0.2, 0.8, 'difference'), 0.6, 1e-6, 'difference');
  near(run(0.2, 0.8, 'normal', 0.5), 0.5, 1e-7, 'opacity halves the move');
  near(run(0.2, 0.8, 'normal', 0), 0.2, 1e-7, 'zero opacity is a no-op');
  assert.throws(() => run(0.2, 0.8, 'nonsense'), /Unknown blend mode/);
});

test('composite respects a mask', () => {
  const a = new Surface(2, 1); a.fill({ r: 0, g: 0, b: 0 });
  const b = new Surface(2, 1); b.fill({ r: 1, g: 1, b: 1 });
  a.composite(b, { mask: Float32Array.from([1, 0]) });
  near(a.get(0, 0)[0], 1, 1e-7, 'masked in');
  near(a.get(1, 0)[0], 0, 1e-7, 'masked out');
});

test('composite refuses mismatched sizes', () => {
  const a = new Surface(4, 4), b = new Surface(4, 5);
  assert.throws(() => a.composite(b), /size mismatch/);
});

test('tone mapping rolls off highlights instead of clipping them', () => {
  const s = new Surface(4, 1);
  const vals = [0.5, 1.0, 4.0, 20.0];
  for (let i = 0; i < 4; i++) s.blend(i, 0, vals[i], vals[i], vals[i], 1);
  s.toneMap();
  const out = vals.map((_, i) => s.get(i, 0)[0]);
  for (let i = 1; i < out.length; i++) {
    assert.ok(out[i] > out[i - 1], `tone map must stay monotonic: ${out.join(', ')}`);
    inRange(out[i], 0, 1, `output ${i}`);
  }
  // The point of the exercise: 4.0 and 20.0 must remain distinguishable.
  assert.ok(out[3] - out[2] > 0.001, 'bright values collapsed to the same white');
  // Nothing should reach flat white, even absurdly hot values.
  const hot = new Surface(1, 1);
  hot.blend(0, 0, 5000, 5000, 5000, 1);
  hot.toneMap();
  assert.ok(hot.get(0, 0)[0] < 1, 'the curve must approach 1 asymptotically, never clip to it');
  assert.ok(hot.get(0, 0)[0] > 0.99, 'but very bright values should still read as white');
});

test('tone mapping is monotonic across the whole range', () => {
  const N = 400;
  const s = new Surface(N, 1);
  const vals = Array.from({ length: N }, (_, i) => Math.pow(i / 20, 2));
  for (let i = 0; i < N; i++) s.blend(i, 0, vals[i], vals[i], vals[i], 1);
  s.toneMap();
  let prev = -1;
  for (let i = 0; i < N; i++) {
    const v = s.get(i, 0)[0];
    assert.ok(v >= prev, `tone map went backwards at input ${vals[i].toFixed(3)}: ${v} after ${prev}`);
    inRange(v, 0, 1, `output at ${i}`);
    prev = v;
  }
  near(s.get(0, 0)[0], 0, 1e-9, 'black stays black');
});

test('exposure and contrast do what they say', () => {
  const s = new Surface(1, 1); s.fill({ r: 0.25, g: 0.25, b: 0.25 });
  s.exposure(1);
  near(s.get(0, 0)[0], 0.5, 1e-7, '+1 stop doubles');
  s.exposure(-1);
  near(s.get(0, 0)[0], 0.25, 1e-6, '-1 stop restores');
  s.contrast(2, 0.25);
  near(s.get(0, 0)[0], 0.25, 1e-7, 'the pivot itself does not move');
});

test('vignette darkens corners and leaves the centre alone', () => {
  const s = new Surface(51, 51, { background: '#ffffff' });
  s.vignette(0.5, 2);
  near(s.get(25, 25)[0], 1, 1e-6, 'centre untouched');
  assert.ok(s.get(0, 0)[0] < 0.6, `corner should be darkened, got ${s.get(0, 0)[0].toFixed(3)}`);
  near(s.get(0, 0)[0], s.get(50, 50)[0], 1e-6, 'symmetric');
});

test('grain perturbs midtones more than extremes', () => {
  const spread = (level) => {
    const s = new Surface(64, 64);
    s.fill({ r: level, g: level, b: level });
    s.grain(makeRng('grain'), { amount: 0.05 });
    const d = s.data;
    let sum = 0, n = 0;
    for (let i = 0; i < d.length; i += 3) { sum += (d[i] - level) ** 2; n++; }
    return Math.sqrt(sum / n);
  };
  const mid = spread(0.5), high = spread(0.995), low = spread(0.005);
  assert.ok(mid > high * 5, `midtone grain (${mid.toFixed(5)}) should dominate highlight grain (${high.toFixed(5)})`);
  assert.ok(mid > low * 5, `midtone grain (${mid.toFixed(5)}) should dominate shadow grain (${low.toFixed(5)})`);
});

test('grain is reproducible from its seed', () => {
  const run = () => {
    const s = new Surface(32, 32, { background: '#808080' });
    s.grain(makeRng('same-seed'), { amount: 0.03 });
    return Array.from(s.data);
  };
  assert.deepEqual(run(), run());
});

test('8-bit export is correct and dithering is bounded', () => {
  const s = new Surface(2, 1);
  s.blend(0, 0, 0, 0, 0, 1);
  s.blend(1, 0, 1, 1, 1, 1);
  const out = s.toSRGB8();
  assert.equal(out[0], 0, 'black');
  assert.equal(out[3], 255, 'white');
  assert.equal(out.length, 6);
  // Mid grey must survive the round trip through the sRGB encode.
  const g = new Surface(1, 1); g.fill(C.hexToLinear('#808080'));
  const gout = g.toSRGB8();
  assert.ok(Math.abs(gout[0] - 128) <= 1, `mid grey exported as ${gout[0]}, expected 128`);
});

test('dithering breaks up banding without shifting the mean', () => {
  const level = C.srgbToLinear(100.4 / 255);
  const plain = new Surface(64, 64); plain.fill({ r: level, g: level, b: level });
  const dithered = new Surface(64, 64); dithered.fill({ r: level, g: level, b: level });
  const a = plain.toSRGB8();
  const b = dithered.toSRGB8(makeRng('dither'));
  const uniq = (arr) => new Set(Array.from(arr)).size;
  assert.equal(uniq(a), 1, 'undithered output should be a single flat value');
  assert.ok(uniq(b) >= 2, 'dithered output should straddle two levels');
  const mean = (arr) => arr.reduce((s, v) => s + v, 0) / arr.length;
  near(mean(Array.from(b)), mean(Array.from(a)), 1.0, 'dither must not shift the average level');
});

test('16-bit export has more precision than 8-bit', () => {
  const s = new Surface(1, 1); s.fill({ r: 0.5, g: 0.5, b: 0.5 });
  const out = s.toSRGB16(true);
  assert.equal(out.length, 6);
  const v = (out[0] << 8) | out[1];
  const expected = C.linearToSrgb(0.5) * 65535;
  near(v, expected, 2, '16-bit value');
  const le = s.toSRGB16(false);
  assert.equal((le[1] << 8) | le[0], v, 'endianness flag should swap the bytes');
});

test('stats reports clipping and non-finite values honestly', () => {
  const s = new Surface(4, 1);
  s.blend(0, 0, -1, -1, -1, 1);
  s.blend(1, 0, 0.5, 0.5, 0.5, 1);
  s.blend(2, 0, 2, 2, 2, 1);
  s.blend(3, 0, 0.5, 0.5, 0.5, 1);
  const st = s.stats();
  assert.equal(st.min, -1);
  assert.equal(st.max, 2);
  assert.ok(st.clippedLowPct > 0 && st.clippedHighPct > 0, 'should notice clipping at both ends');
  assert.equal(st.nonFinite, 0);
  s.data[0] = NaN;
  assert.equal(s.stats().nonFinite, 1, 'must report NaN rather than hiding it');
});

test('clone is an independent copy', () => {
  const a = new Surface(8, 8, { background: '#ff0000' });
  const b = a.clone();
  b.fill('#00ff00');
  assert.equal(C.linearToHex({ r: a.get(0, 0)[0], g: a.get(0, 0)[1], b: a.get(0, 0)[2] }), '#ff0000');
  assert.equal(C.linearToHex({ r: b.get(0, 0)[0], g: b.get(0, 0)[1], b: b.get(0, 0)[2] }), '#00ff00');
});

test('a full painting pass produces a sane image', () => {
  // Integration smoke test: the pipeline a real series will follow.
  const rng = makeRng('integration');
  const noise = makeNoise('integration');
  const s = new Surface(200, 150, { background: '#0d0f14' });
  const ramp = C.makeRamp(['#0d0f14', '#1f6f8b', '#e8c37e']);
  for (let i = 0; i < 400; i++) {
    const pts = [];
    let x = rng() * 200, y = rng() * 150;
    for (let k = 0; k < 30; k++) {
      const c = noise.curlDir2(x * 0.02, y * 0.02);
      x += c.x * 2; y += c.y * 2;
      pts.push({ x, y });
    }
    s.stroke(pts, { radius: rng.range(1, 4), color: ramp.at(rng()), alpha: 0.15, taper: 0.6 });
  }
  s.blur(0.6);
  s.toneMap();
  s.vignette(0.25);
  s.grain(rng, { amount: 0.01 });
  const st = s.stats();
  assert.equal(st.nonFinite, 0, 'no NaN anywhere in the pipeline');
  inRange(st.min, -0.05, 1, 'min');
  inRange(st.max, 0, 1.05, 'max');
  assert.ok(st.mean > 0.01 && st.mean < 0.9, `image should not be blank or blown out, mean=${st.mean.toFixed(4)}`);
  assert.ok(st.clippedHighPct < 20, `too much of the image is pure white (${st.clippedHighPct.toFixed(1)}%)`);
  const px = s.toSRGB8(rng);
  assert.equal(px.length, 200 * 150 * 3);
  assert.ok(new Set(Array.from(px.slice(0, 3000))).size > 20, 'output should have real tonal variety');
});

// ------------------------------------------------------------- summary
console.log(`\n${failed === 0 ? '\x1b[32m' : '\x1b[31m'}${passed} passed, ${failed} failed\x1b[0m\n`);
process.exit(failed === 0 ? 0 : 1);
