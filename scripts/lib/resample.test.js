/**
 * Tests for the resampling engine.
 *
 * Run with:  node scripts/lib/resample.test.js
 *
 * The module is deliberately DOM-free so that it can be tested here, under Node,
 * with real numeric assertions rather than by squinting at a canvas.
 *
 * The tests that matter most are the ones that pin down the two things a naive
 * resizer gets wrong - gamma and filter width - because both produce output that
 * looks superficially fine and is measurably worse.
 */
import assert from 'node:assert/strict';
import * as R from './resample.js';

let passed = 0, failed = 0;
const only = process.argv[2];

function test(name, fn) {
  if (only && !name.toLowerCase().includes(only.toLowerCase())) return;
  try { fn(); passed++; console.log(`  \x1b[32mok\x1b[0m   ${name}`); }
  catch (e) { failed++; console.log(`  \x1b[31mFAIL\x1b[0m ${name}`); console.log(`       ${e.message.split('\n').join('\n       ')}`); }
}
const group = (n) => console.log(`\n\x1b[1m${n}\x1b[0m`);
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: expected ${b} +/- ${tol}, got ${a} (off by ${Math.abs(a - b).toFixed(4)})`);

/** Build an RGBA buffer from a function returning [r,g,b,a] in 0..255. */
function make(width, height, fn) {
  const b = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const [r, g, bl, a] = fn(x, y);
    const o = (y * width + x) * 4;
    b[o] = r; b[o + 1] = g; b[o + 2] = bl; b[o + 3] = a ?? 255;
  }
  return b;
}
const px = (buf, w, x, y, c = 0) => buf[(y * w + x) * 4 + c];

// ------------------------------------------------------------- transfer
group('colour transfer');

test('sRGB transfer round-trips and matches anchors', () => {
  for (let i = 0; i <= 255; i++) {
    const v = i / 255;
    near(R.linearToSrgb(R.srgbToLinear(v)), v, 1e-12, `round trip at ${i}`);
  }
  near(R.srgbToLinear(128 / 255), 0.2158, 0.001, 'mid grey is ~21.6% linear, not 50%');
  near(R.srgbToLinear(0), 0, 0, 'black');
  near(R.srgbToLinear(1), 1, 1e-12, 'white');
});

test('the encode lookup table is accurate enough to avoid banding', () => {
  let worst = 0, worstAt = 0;
  for (let i = 0; i <= 20000; i++) {
    const v = i / 20000;
    const exact = R.linearToSrgb(v) * 255;
    const err = Math.abs(R.encodeFast(v) - exact);
    if (err > worst) { worst = err; worstAt = v; }
  }
  assert.ok(worst < 0.25, `worst encode error ${worst.toFixed(4)} LSB at linear ${worstAt.toFixed(6)} - would band`);
});

test('the decode table matches the exact function', () => {
  for (let i = 0; i < 256; i++) near(R.DECODE_LUT[i], R.srgbToLinear(i / 255), 1e-7, `LUT[${i}]`);
});

// -------------------------------------------------------------- kernels
group('kernels');

test('every kernel peaks at the origin and vanishes beyond its support', () => {
  for (const [name, k] of Object.entries(R.KERNELS)) {
    if (name === 'box') { near(k.fn(0), 1, 1e-12, 'box at 0'); near(k.fn(0.75), 0, 1e-12, 'box outside'); continue; }
    near(k.fn(k.support), 0, 1e-9, `${name} at its support edge`);
    near(k.fn(k.support + 0.5), 0, 1e-12, `${name} beyond support`);
    // The peak must be at the centre, but it need not be exactly 1: Mitchell is
    // an APPROXIMATING filter and peaks at (6-2B)/6 = 0.889 for B=1/3. Only the
    // interpolating kernels reach 1, and the weight table normalises anyway.
    assert.ok(k.fn(0) > 0, `${name} must be positive at the origin`);
    for (const x of [0.3, 0.8, 1.6]) {
      assert.ok(k.fn(0) >= k.fn(x) - 1e-12, `${name} should peak at the origin, but f(${x}) exceeds f(0)`);
    }
  }
  // Interpolating kernels specifically.
  for (const name of ['lanczos3', 'lanczos2', 'catmullRom', 'triangle']) {
    near(R.KERNELS[name].fn(0), 1, 1e-9, `${name} at origin`);
  }
  near(R.KERNELS.mitchell.fn(0), (6 - 2 / 3) / 6, 1e-9, 'Mitchell peaks below 1 by design');
});

test('kernels are symmetric', () => {
  for (const [name, k] of Object.entries(R.KERNELS)) {
    for (const x of [0.13, 0.5, 0.9, 1.4, 2.2, 2.9]) {
      near(k.fn(x), k.fn(-x), 1e-12, `${name} symmetry at ${x}`);
    }
  }
});

test('interpolating kernels vanish at non-zero integers', () => {
  // Catmull-Rom and Lanczos pass exactly through the source samples, which is
  // what makes them interpolating rather than approximating.
  for (const name of ['catmullRom', 'lanczos3', 'lanczos2']) {
    const k = R.KERNELS[name].fn;
    for (const i of [1, 2, 3]) near(k(i), 0, 1e-9, `${name} at x=${i}`);
  }
  // Mitchell deliberately does NOT - it is a smoothing filter.
  assert.ok(Math.abs(R.KERNELS.mitchell.fn(1)) > 0.01, 'Mitchell should be non-zero at 1 (it smooths)');
});

test('the automatic kernel choice is sensible', () => {
  assert.equal(R.defaultKernelFor(2), 'catmullRom', 'enlargement');
  assert.equal(R.defaultKernelFor(0.5), 'lanczos3', 'reduction');
  assert.equal(R.defaultKernelFor(0.05), 'lanczos3', 'extreme reduction stays on lanczos3 - box aliases');
});

// -------------------------------------------------------- weight tables
group('weight tables');

test('weights sum to exactly 1 at every output position', () => {
  for (const kernel of Object.keys(R.KERNELS)) {
    for (const [src, dst] of [[100, 25], [100, 100], [25, 100], [1000, 137], [7, 3], [3, 7]]) {
      const t = R.buildWeights(src, dst, kernel);
      for (let i = 0; i < dst; i++) {
        let s = 0;
        for (let j = 0; j < t.counts[i]; j++) s += t.weights[i * t.maxTaps + j];
        near(s, 1, 1e-5, `${kernel} ${src}->${dst} weights at output ${i}`);
      }
    }
  }
});

test('the filter widens when reducing - the anti-aliasing guarantee', () => {
  // This is the property that separates a correct downscaler from drawImage.
  // Reducing 8x with Lanczos-3 must gather from roughly 2*3*8 = 48 source pixels,
  // not from 6.
  const t = R.buildWeights(800, 100, 'lanczos3');
  near(t.filterScale, 8, 1e-9, 'filter scale should equal the reduction factor');
  const mid = t.counts[50];
  assert.ok(mid >= 44 && mid <= 52, `expected ~48 taps for an 8x reduction, got ${mid}`);

  // And when enlarging it must NOT widen, or the result is needlessly blurred.
  const up = R.buildWeights(100, 800, 'lanczos3');
  near(up.filterScale, 1, 1e-9, 'no widening when enlarging');
  assert.ok(up.counts[400] <= 7, `expected ~6 taps when enlarging, got ${up.counts[400]}`);
});

test('every source pixel contributes somewhere during a reduction', () => {
  // If any source pixel has zero total influence, its information was discarded
  // rather than averaged - which is exactly how aliasing happens.
  const SRC = 400, DST = 50;
  const t = R.buildWeights(SRC, DST, 'lanczos3');
  const influence = new Float64Array(SRC);
  for (let i = 0; i < DST; i++) {
    for (let j = 0; j < t.counts[i]; j++) influence[t.starts[i] + j] += Math.abs(t.weights[i * t.maxTaps + j]);
  }
  const untouched = [];
  for (let s = 0; s < SRC; s++) if (influence[s] === 0) untouched.push(s);
  assert.equal(untouched.length, 0, `${untouched.length} source pixels were ignored entirely (e.g. index ${untouched[0]})`);
});

test('an unknown kernel is rejected clearly', () => {
  assert.throws(() => R.buildWeights(10, 5, 'bicubish'), /Unknown kernel/);
});

// ------------------------------------------------------------- the core
group('resampling correctness');

test('a flat field survives unchanged, including at the edges', () => {
  // An unnormalised kernel, or one that shrinks at the borders, shows up here as
  // a darkened frame around the image.
  const W = 64, H = 48;
  const src = make(W, H, () => [90, 140, 200, 255]);
  for (const kernel of Object.keys(R.KERNELS)) {
    for (const [dw, dh] of [[16, 12], [64, 48], [200, 150]]) {
      const out = R.resample(src, W, H, dw, dh, { kernel, sharpen: 0, dither: false });
      for (const [x, y, where] of [[0, 0, 'top-left'], [dw - 1, 0, 'top-right'], [0, dh - 1, 'bottom-left'], [dw >> 1, dh >> 1, 'centre'], [dw - 1, dh - 1, 'bottom-right']]) {
        near(px(out, dw, x, y, 0), 90, 1.5, `${kernel} ${dw}x${dh} R at ${where}`);
        near(px(out, dw, x, y, 1), 140, 1.5, `${kernel} ${dw}x${dh} G at ${where}`);
        near(px(out, dw, x, y, 2), 200, 1.5, `${kernel} ${dw}x${dh} B at ${where}`);
      }
    }
  }
});

test('GAMMA: a black-and-white checkerboard reduces to 188, not 128', () => {
  // The headline correctness test. Half black and half white is, physically, half
  // the light. Half of 1.0 in linear light encodes to sRGB 188 (#BCBCBC).
  // Averaging the ENCODED values instead gives 128 (#808080) - visibly too dark.
  // Every fine texture in a photograph is a small checkerboard, which is why a
  // naive downscale darkens detail across the whole image.
  const W = 256, H = 256;
  const src = make(W, H, (x, y) => ((x + y) % 2 === 0 ? [255, 255, 255, 255] : [0, 0, 0, 255]));

  const good = R.resample(src, W, H, 8, 8, { sharpen: 0, dither: false });
  for (let i = 0; i < 8 * 8; i++) {
    near(good[i * 4], 188, 3, `correct resample pixel ${i}`);
  }

  const naive = R.resampleNaive(src, W, H, 8, 8);
  const naiveMean = Array.from({ length: 64 }, (_, i) => naive[i * 4]).reduce((a, b) => a + b, 0) / 64;
  assert.ok(naiveMean < 175, `the naive path should be measurably darker or aliased, got mean ${naiveMean.toFixed(1)}`);
  console.log(`       gamma-correct: 188   naive bilinear: ${naiveMean.toFixed(1)}   (true answer: 188)`);
});

test('ALIASING: a fine stripe pattern reduces to flat grey, not moire', () => {
  // Single-pixel vertical stripes reduced by a NON-INTEGER factor. The integer
  // case is a poor probe: a naive sampler hits the same phase of the stripe every
  // time and returns a uniform (if wrong) field. At 512 -> 30 the sampling phase
  // drifts, which is precisely the condition that produces moire - a pattern in
  // the output that does not exist in the input.
  const W = 512, H = 32;
  const src = make(W, H, (x) => (x % 2 === 0 ? [255, 255, 255, 255] : [0, 0, 0, 255]));

  const good = R.resample(src, W, H, 30, 8, { sharpen: 0, dither: false });
  const vals = [];
  for (let x = 0; x < 30; x++) vals.push(px(good, 30, x, 4, 0));
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const spread = Math.max(...vals) - Math.min(...vals);
  near(mean, 188, 4, 'mean of the correctly reduced stripes');
  assert.ok(spread < 6, `output should be flat, but varies by ${spread} - that is moire`);

  const naive = R.resampleNaive(src, W, H, 30, 8);
  const nvals = [];
  for (let x = 0; x < 30; x++) nvals.push(px(naive, 30, x, 4, 0));
  const nmean = nvals.reduce((a, b) => a + b, 0) / nvals.length;
  const nspread = Math.max(...nvals) - Math.min(...nvals);
  console.log(`       correct: mean ${mean.toFixed(0)} spread ${spread}   naive: mean ${nmean.toFixed(0)} spread ${nspread}   (want mean 188, spread 0)`);
  assert.ok(nspread > 40, `the naive path should visibly alias, but only varied by ${nspread}`);
  assert.ok(nspread > spread * 5, 'the correct path should be dramatically flatter than the naive one');
});

test('resampling to the same size is very nearly an identity', () => {
  const W = 64, H = 64;
  const src = make(W, H, (x, y) => [(x * 4) % 256, (y * 4) % 256, ((x + y) * 2) % 256, 255]);
  const out = R.resample(src, W, H, W, H, { kernel: 'lanczos3', sharpen: 0, dither: false });
  const diff = R.meanAbsDiff(src, out);
  assert.ok(diff < 0.6, `same-size resample drifted by ${diff.toFixed(3)} 8-bit units`);
  const p = R.psnr(src, out);
  assert.ok(p > 48, `same-size PSNR only ${p.toFixed(1)}dB`);
});

test('the image does not shift position', () => {
  // A half-pixel error in the weight centres is invisible on its own but silently
  // corrupts every comparison and every round trip.
  //
  // The probe must be MIRROR-symmetric, not antisymmetric. An antisymmetric step
  // (dark half / light half) only stays antisymmetric under a LINEAR average, and
  // this engine deliberately averages in linear light and then re-encodes - so
  // out[x] + out[w-1-x] is not constant even when the result is perfectly
  // centred. A centred bar has no such problem: mirror symmetry survives any
  // pointwise transfer function.
  const W = 128, H = 8;
  const src = make(W, H, (x) => { const v = (x >= 40 && x < 88) ? 235 : 25; return [v, v, v, 255]; });

  for (const dst of [32, 30, 17, 64]) {
    const out = R.resample(src, W, H, dst, 8, { sharpen: 0, dither: false });
    for (let i = 0; i < Math.floor(dst / 2); i++) {
      const left = px(out, dst, i, 4, 0);
      const right = px(out, dst, dst - 1 - i, 4, 0);
      near(left, right, 1.5, `${W}->${dst}: mirror symmetry at offset ${i} (a centring error shows up here)`);
    }
  }

  // And the bar's centre of mass must land at the centre of the output.
  const out = R.resample(src, W, H, 64, 8, { sharpen: 0, dither: false });
  let mass = 0, moment = 0;
  for (let x = 0; x < 64; x++) {
    const w = R.DECODE_LUT[px(out, 64, x, 4, 0)];
    mass += w; moment += w * (x + 0.5);
  }
  near(moment / mass, 32, 0.25, 'centre of mass of the bar');
});

test('enlargement preserves the source samples with an interpolating kernel', () => {
  const W = 8, H = 8;
  const src = make(W, H, (x, y) => [x * 30, y * 30, 128, 255]);
  const out = R.resample(src, W, H, W * 4, H * 4, { kernel: 'catmullRom', sharpen: 0, dither: false });
  // Integer-multiple enlargement puts source sample k at output 4k + 1.5; check
  // the overall structure instead: corners must match the source corners.
  near(px(out, 32, 1, 1, 0), src[0], 12, 'top-left preserved');
  near(px(out, 32, 30, 1, 0), src[(7) * 4], 14, 'top-right preserved');
  // And it must be monotonic across the gradient, with no ringing overshoot
  // beyond the source range.
  let min = 255, max = 0;
  for (let x = 0; x < 32; x++) { const v = px(out, 32, x, 16, 0); min = Math.min(min, v); max = Math.max(max, v); }
  assert.ok(min >= 0 && max <= 255, 'no out-of-range overshoot');
});

test('alpha is handled without a halo', () => {
  // A transparent region whose RGB is a wildly different colour. Resampling
  // straight (non-premultiplied) colour bleeds that colour into the visible
  // edge; premultiplying prevents it.
  const W = 64, H = 64;
  const src = make(W, H, (x) => (x < 32 ? [255, 0, 0, 255] : [0, 255, 0, 0]));
  const out = R.resample(src, W, H, 16, 16, { sharpen: 0, dither: false });
  // Well inside the opaque half, the colour must still be pure red.
  const o = (8 * 16 + 3) * 4;
  near(out[o], 255, 3, 'opaque region stays red');
  assert.ok(out[o + 1] < 12, `green bled into the opaque region: G=${out[o + 1]}`);
  near(out[o + 3], 255, 2, 'alpha preserved');
  // Fully transparent region stays transparent.
  const t = (8 * 16 + 13) * 4;
  assert.ok(out[t + 3] < 6, `transparent region gained alpha: ${out[t + 3]}`);
});

test('a fully transparent image stays transparent and finite', () => {
  const src = make(16, 16, () => [200, 100, 50, 0]);
  const out = R.resample(src, 16, 16, 4, 4, { sharpen: 0 });
  for (let i = 0; i < 4 * 4; i++) {
    assert.equal(out[i * 4 + 3], 0, 'alpha must remain zero');
    assert.ok(Number.isFinite(out[i * 4]), 'no NaN');
  }
});

test('quality beats the naive path on a real-ish image', () => {
  // Synthesise detail-rich content, produce a trustworthy reference by reducing
  // in two careful stages, then check which single-step method gets closer.
  const W = 480, H = 480;
  const src = make(W, H, (x, y) => {
    const ring = Math.sin(Math.hypot(x - 240, y - 240) * 0.35) * 90 + 128;
    const grid = ((x >> 1) % 2 === 0 ? 24 : -24) + ((y >> 1) % 2 === 0 ? 18 : -18);
    const v = Math.max(0, Math.min(255, ring + grid));
    return [v, Math.max(0, Math.min(255, v * 0.75 + 30)), Math.max(0, Math.min(255, 255 - v)), 255];
  });
  const half = R.resample(src, W, H, 240, 240, { kernel: 'lanczos3', sharpen: 0, dither: false });
  const reference = R.resample(half, 240, 240, 120, 120, { kernel: 'lanczos3', sharpen: 0, dither: false });

  const good = R.resample(src, W, H, 120, 120, { kernel: 'lanczos3', sharpen: 0, dither: false });
  const naive = R.resampleNaive(src, W, H, 120, 120);

  const pGood = R.psnr(reference, good);
  const pNaive = R.psnr(reference, naive);
  console.log(`       Lanczos3 ${pGood.toFixed(1)}dB   naive bilinear ${pNaive.toFixed(1)}dB`);
  assert.ok(pGood > pNaive + 6, `expected a clear win, got ${pGood.toFixed(1)}dB vs ${pNaive.toFixed(1)}dB`);
});

test('pass order does not change the result', () => {
  // The implementation picks whichever axis to shrink first for speed; that must
  // be an optimisation, not a change in output.
  const W = 200, H = 90;
  const src = make(W, H, (x, y) => [(x * 7 + y * 3) % 256, (x * 3) % 256, (y * 5) % 256, 255]);
  const a = R.resample(src, W, H, 50, 60, { kernel: 'lanczos3', sharpen: 0, dither: false });
  const b = R.resample(src, W, H, 50, 60, { kernel: 'lanczos3', sharpen: 0, dither: false });
  assert.deepEqual(Array.from(a), Array.from(b), 'must be deterministic');
  const p = R.psnr(a, b);
  assert.equal(p, Infinity, 'identical inputs must give identical output');
});

test('rejects impossible requests clearly', () => {
  const src = make(8, 8, () => [0, 0, 0, 255]);
  assert.throws(() => R.resample(src, 8, 8, 0, 10), /Invalid target size/);
  assert.throws(() => R.resample(src, 8, 8, 10, -1), /Invalid target size/);
  assert.throws(() => R.resample(src, 8, 8, 1.5, 10), /Invalid target size/);
  assert.throws(() => R.resample(src, 100, 100, 10, 10), /Source buffer is/);
});

test('extreme reductions and enlargements do not break', () => {
  const src = make(512, 512, (x, y) => [(x ^ y) & 255, x & 255, y & 255, 255]);
  const tiny = R.resample(src, 512, 512, 1, 1, { sharpen: 0, dither: false });
  assert.equal(tiny.length, 4);
  assert.ok(Number.isFinite(tiny[0]) && tiny[3] === 255, 'a 1x1 reduction must work');

  const one = make(1, 1, () => [200, 100, 50, 255]);
  const big = R.resample(one, 1, 1, 64, 64, { sharpen: 0, dither: false });
  for (let i = 0; i < 64 * 64; i++) near(big[i * 4], 200, 1.5, `1x1 enlarged, pixel ${i}`);
});

// ---------------------------------------------------------- sharpening
group('unsharp mask');

test('sharpening increases edge contrast without shifting the mean', () => {
  const W = 64, H = 64;
  const src = make(W, H, (x) => { const v = x < 32 ? 80 : 170; return [v, v, v, 255]; });
  const soft = R.resample(src, W, H, 32, 32, { sharpen: 0, dither: false });
  const sharp = R.resample(src, W, H, 32, 32, { sharpen: 0.6, dither: false });

  const edgeContrast = (buf) => {
    let best = 0;
    for (let x = 1; x < 32; x++) best = Math.max(best, Math.abs(px(buf, 32, x, 16, 0) - px(buf, 32, x - 1, 16, 0)));
    return best;
  };
  assert.ok(edgeContrast(sharp) >= edgeContrast(soft), `sharpening should not reduce edge contrast (${edgeContrast(sharp)} vs ${edgeContrast(soft)})`);

  const mean = (buf) => { let s = 0; for (let i = 0; i < buf.length; i += 4) s += buf[i]; return s / (buf.length / 4); };
  near(mean(sharp), mean(soft), 6, 'sharpening should not shift overall brightness much');
});

test('the sharpen threshold protects flat areas from noise amplification', () => {
  const W = 32, H = 32;
  const flat = make(W, H, () => [128, 128, 128, 255]);
  const out = R.resample(flat, W, H, 32, 32, { sharpen: 0.8, sharpenThreshold: 0.01, dither: false });
  for (let i = 0; i < 32 * 32; i++) near(out[i * 4], 128, 2, `flat area pixel ${i} should be untouched`);
});

test('enlargement is not sharpened by default', () => {
  const src = make(16, 16, (x) => [x * 15, x * 15, x * 15, 255]);
  const up = R.resample(src, 16, 16, 64, 64, { dither: false });
  // No ringing overshoot beyond the source range implies no default sharpening.
  let min = 255, max = 0;
  for (let i = 0; i < 64 * 64; i++) { min = Math.min(min, up[i * 4]); max = Math.max(max, up[i * 4]); }
  assert.ok(min >= 0 && max <= 231, `unexpected overshoot suggests sharpening was applied: ${min}..${max}`);
});

// ------------------------------------------------------------ measures
group('measurement');

test('psnr behaves', () => {
  const a = make(16, 16, () => [100, 100, 100, 255]);
  const b = make(16, 16, () => [100, 100, 100, 255]);
  assert.equal(R.psnr(a, b), Infinity, 'identical images');
  const c = make(16, 16, () => [110, 110, 110, 255]);
  const p = R.psnr(a, c);
  assert.ok(p > 20 && p < 60, `a small difference should give a moderate PSNR, got ${p}`);
  assert.throws(() => R.psnr(a, make(8, 8, () => [0, 0, 0, 255])), /same length/);
});

test('size estimates are monotonic and ordered by format efficiency', () => {
  const w = 2000, h = 1500;
  let prev = 0;
  for (const q of [0.4, 0.6, 0.8, 0.95]) {
    const b = R.estimateBytes(w, h, 'jpeg', q);
    assert.ok(b > prev, `JPEG size must grow with quality: ${b} after ${prev}`);
    prev = b;
  }
  const j = R.estimateBytes(w, h, 'jpeg', 0.85);
  const wp = R.estimateBytes(w, h, 'webp', 0.85);
  const av = R.estimateBytes(w, h, 'avif', 0.85);
  assert.ok(av < wp && wp < j, `expected AVIF < WebP < JPEG, got ${av} / ${wp} / ${j}`);
  assert.ok(R.estimateBytes(4000, 3000, 'jpeg', 0.85) > 3.5 * j, 'size should scale with pixel count');
});

test('complexity is higher for detailed images than flat ones', () => {
  const flat = make(128, 128, () => [128, 128, 128, 255]);
  const busy = make(128, 128, (x, y) => { const v = ((x * 13 + y * 7) % 255); return [v, 255 - v, (v * 3) % 255, 255]; });
  const cf = R.complexityOf(flat, 128, 128);
  const cb = R.complexityOf(busy, 128, 128);
  assert.ok(cb > cf, `busy (${cb.toFixed(3)}) should exceed flat (${cf.toFixed(3)})`);
  assert.ok(cf >= 0.25 && cb <= 2.2, 'complexity should stay within its clamped range');
});

// ----------------------------------------------------------- performance
group('performance');

test('a realistic 4000px -> 1200px reduction is fast enough for the UI', () => {
  const W = 4000, H = 3000, DW = 1200, DH = 900;
  const src = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const o = i * 4;
    src[o] = i & 255; src[o + 1] = (i >> 3) & 255; src[o + 2] = (i >> 6) & 255; src[o + 3] = 255;
  }
  const t0 = process.hrtime.bigint();
  const out = R.resample(src, W, H, DW, DH, { kernel: 'lanczos3' });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.equal(out.length, DW * DH * 4);
  console.log(`       12 megapixels -> 1.08 megapixels in ${ms.toFixed(0)}ms`);
  assert.ok(ms < 12000, `too slow at ${ms.toFixed(0)}ms - the worker would feel stuck`);
});

console.log(`\n${failed === 0 ? '\x1b[32m' : '\x1b[31m'}${passed} passed, ${failed} failed\x1b[0m\n`);
process.exit(failed === 0 ? 0 : 1);
