/**
 * High-quality image resampling.
 *
 * This is the engine behind the Download Studio. It is deliberately DOM-free and
 * side-effect-free so that it runs unchanged in a Web Worker, on the main thread
 * as a fallback, and under Node in the test suite.
 *
 * ===========================================================================
 * WHY NOT JUST USE ctx.drawImage()?
 * ===========================================================================
 *
 * Because it gets two things wrong, and both are visible.
 *
 * 1. GAMMA. An 8-bit image stores sRGB-ENCODED values, which are not proportional
 *    to light. Resampling is a weighted average, and averaging encoded values
 *    averages the wrong numbers. Take a black-and-white checkerboard and shrink it
 *    to a single pixel. The physically correct answer is half the light, which in
 *    sRGB is 188 (#BCBCBC). Averaging the encoded values gives 128 (#808080) -
 *    noticeably too dark. Every fine detail in an image is a small checkerboard,
 *    so a naive downscale darkens all texture. It is why resized photographs look
 *    muddier than the original.
 *
 *    Browsers do their canvas resampling in the encoded space. This engine decodes
 *    to linear light first, resamples there, and re-encodes at the end.
 *
 * 2. FILTERING. `drawImage` gives you a browser-chosen filter, typically bilinear
 *    with at best a mip-style pre-reduction. Bilinear only ever looks at a 2x2
 *    neighbourhood, so when you shrink an image by 5x it SKIPS most of the source
 *    pixels entirely. The information does not get averaged, it gets thrown away,
 *    and what is left aliases into moire and crawling edges.
 *
 *    A correct downscale must widen its filter in proportion to the scale factor
 *    so that every source pixel contributes. That is what `filterScale` below does,
 *    and it is the single most important line in this file.
 *
 * ===========================================================================
 * HOW IT WORKS
 * ===========================================================================
 *
 * Separable convolution. A 2D filter of radius r would cost O(w*h*(2r)^2) per
 * pixel pair; doing the horizontal pass and then the vertical pass costs
 * O(w*h*2*(2r)) and is mathematically identical for the separable kernels used
 * here. At a 6x downscale with Lanczos-3 that is the difference between about
 * 1300 multiply-adds per output pixel and about 72.
 *
 * The weights for a given output column depend only on that column, not on the
 * row, so they are computed once into a weight table and reused for every row.
 * Building them per-pixel is the usual reason a "correct" resampler is too slow
 * to use.
 *
 * Intermediate storage is Float32 linear light. Doing the horizontal pass into
 * an 8-bit buffer would reintroduce quantisation between the two passes.
 */

// ---------------------------------------------------------------------------
// Colour transfer
// ---------------------------------------------------------------------------

/** Exact IEC 61966-2-1 sRGB decode. Not the pow(v, 2.2) approximation. */
export function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** Exact sRGB encode. */
export function linearToSrgb(c) {
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

/**
 * 256-entry decode table. The decode runs once per source subpixel - for a
 * 40-megapixel master that is 160 million calls, and replacing a pow() with an
 * array index there is worth several seconds.
 */
export const DECODE_LUT = (() => {
  const t = new Float32Array(256);
  for (let i = 0; i < 256; i++) t[i] = srgbToLinear(i / 255);
  return t;
})();

/**
 * Encode table, 4096 entries over linear [0,1] with linear interpolation between
 * them. A plain 256-entry table is not enough in the other direction: the sRGB
 * curve is extremely steep near black, where entries 0 and 1 of a coarse table
 * are far apart in output terms and the interpolation error shows as banding in
 * shadows. 4096 entries keeps the worst-case error below a quarter of an 8-bit
 * step everywhere.
 */
const ENCODE_LUT_SIZE = 4096;
export const ENCODE_LUT = (() => {
  const t = new Float32Array(ENCODE_LUT_SIZE + 1);
  for (let i = 0; i <= ENCODE_LUT_SIZE; i++) t[i] = linearToSrgb(i / ENCODE_LUT_SIZE) * 255;
  return t;
})();

/** Linear float -> 0..255 float (unrounded), via the interpolated table. */
export function encodeFast(v) {
  if (v <= 0) return 0;
  if (v >= 1) return 255;
  const f = v * ENCODE_LUT_SIZE;
  const i = f | 0;
  const t = f - i;
  return ENCODE_LUT[i] * (1 - t) + ENCODE_LUT[i + 1] * t;
}

// ---------------------------------------------------------------------------
// Kernels
// ---------------------------------------------------------------------------

const EPS = 1e-9;

function sinc(x) {
  if (Math.abs(x) < EPS) return 1;
  const px = Math.PI * x;
  return Math.sin(px) / px;
}

/**
 * Lanczos-3: sinc(x) * sinc(x/3), support 3.
 *
 * The reference choice for photographic downscaling. It is a windowed ideal
 * low-pass filter, so it preserves more real detail than any of the cubics at the
 * same cost. The price is mild ringing: a dark halo beside a very high-contrast
 * edge. On photographs and paintings that reads as welcome "bite"; on hard-edged
 * synthetic graphics it can look like an artefact, which is why Mitchell is
 * offered as an alternative.
 */
export function lanczos3(x) {
  const a = Math.abs(x);
  if (a >= 3) return 0;
  return sinc(a) * sinc(a / 3);
}

/** Lanczos-2, support 2. Slightly softer, noticeably less ringing, faster. */
export function lanczos2(x) {
  const a = Math.abs(x);
  if (a >= 2) return 0;
  return sinc(a) * sinc(a / 2);
}

/**
 * The Mitchell-Netravali cubic family, support 2.
 *
 * B and C trade blur against ringing. Mitchell and Netravali's own recommendation,
 * B = C = 1/3, sits at the point their perceptual study found least objectionable
 * overall - a little softer than Lanczos with essentially no halo.
 */
export function mitchellNetravali(x, B = 1 / 3, C = 1 / 3) {
  const a = Math.abs(x);
  const a2 = a * a;
  const a3 = a2 * a;
  if (a < 1) {
    return ((12 - 9 * B - 6 * C) * a3 + (-18 + 12 * B + 6 * C) * a2 + (6 - 2 * B)) / 6;
  }
  if (a < 2) {
    return ((-B - 6 * C) * a3 + (6 * B + 30 * C) * a2 + (-12 * B - 48 * C) * a + (8 * B + 24 * C)) / 6;
  }
  return 0;
}

/**
 * Catmull-Rom = Mitchell with B=0, C=0.5. Interpolating (it passes exactly
 * through the source samples) and noticeably crisper than Mitchell, at the cost
 * of some ringing. The best default for UPSCALING, where preserving apparent
 * sharpness matters more than suppressing halos.
 */
export function catmullRom(x) {
  return mitchellNetravali(x, 0, 0.5);
}

/** Box filter, support 0.5. Exact pixel-area averaging when combined with filterScale. */
export function box(x) {
  return Math.abs(x) <= 0.5 ? 1 : 0;
}

/** Triangle / bilinear, support 1. Provided mainly so the UI can demonstrate it losing. */
export function triangle(x) {
  const a = Math.abs(x);
  return a < 1 ? 1 - a : 0;
}

export const KERNELS = {
  lanczos3: { fn: lanczos3, support: 3, label: 'Lanczos 3', note: 'Sharpest. The reference choice for photographic reduction.' },
  lanczos2: { fn: lanczos2, support: 2, label: 'Lanczos 2', note: 'Slightly softer than Lanczos 3 with less ringing.' },
  mitchell: { fn: (x) => mitchellNetravali(x, 1 / 3, 1 / 3), support: 2, label: 'Mitchell', note: 'Smooth and halo-free. Best for graphics and flat colour.' },
  catmullRom: { fn: catmullRom, support: 2, label: 'Catmull-Rom', note: 'Crisp interpolation. The best choice for enlargement.' },
  box: { fn: box, support: 0.5, label: 'Box (area)', note: 'Fastest. Exact area average, but leaks aliasing on fine repeating detail.' },
  triangle: { fn: triangle, support: 1, label: 'Bilinear', note: 'What an unassisted browser resize approximates. Included for comparison.' },
};

/**
 * Pick a sensible kernel for a given scale factor.
 *
 * Reductions of any depth get Lanczos-3. Enlargements get Catmull-Rom, because
 * Lanczos ringing is far more visible when one source pixel is stretched across
 * many output pixels.
 *
 * An earlier version of this switched to a box filter beyond an 8x reduction, on
 * the theory that the sinc lobes stop buying anything at that depth. Measurement
 * says otherwise: reducing a one-pixel stripe pattern 17x, Lanczos-3 returns a
 * dead-flat field (interior variation of 0/255) while the box filter ripples by
 * 10/255 - visible banding invented out of nothing. Box has a wide, leaky
 * stopband, so content at or near Nyquist aliases straight through it. The extra
 * taps are cheap because the passes are separable, so correctness wins.
 * Box remains available as an explicit choice for speed.
 */
export function defaultKernelFor(scale) {
  return scale > 1 ? 'catmullRom' : 'lanczos3';
}

// ---------------------------------------------------------------------------
// Weight tables
// ---------------------------------------------------------------------------

/**
 * Precompute, for every output position along one axis, which source samples
 * contribute and with what weights.
 *
 * THE CRITICAL DETAIL is `filterScale`. When reducing, the filter must be
 * stretched into the SOURCE so that its footprint covers every source pixel that
 * falls inside one output pixel. Without it, a 6x reduction samples a 3-pixel
 * neighbourhood out of every 6 and discards five sixths of the image, which is
 * exactly the aliasing that makes naive downscales shimmer.
 *
 * Weights are normalised to sum to exactly 1 so that a flat field survives
 * unchanged; an unnormalised table shifts overall brightness, and does so
 * differently at the edges than in the middle, producing a soft vignette.
 *
 * Returns a flat structure rather than an array of objects: at 5000 output
 * columns the allocation and pointer-chasing of the object-per-column form is
 * measurable.
 */
export function buildWeights(srcSize, dstSize, kernelName = 'lanczos3') {
  const k = KERNELS[kernelName];
  if (!k) throw new Error(`Unknown kernel "${kernelName}". Available: ${Object.keys(KERNELS).join(', ')}`);

  const scale = dstSize / srcSize;
  // Stretch the filter when reducing; keep it at unit width when enlarging.
  const filterScale = scale < 1 ? 1 / scale : 1;
  const support = k.support * filterScale;
  // Worst-case taps per output sample.
  const maxTaps = Math.min(srcSize, Math.ceil(support * 2) + 2);

  const starts = new Int32Array(dstSize);
  const counts = new Int32Array(dstSize);
  const weights = new Float32Array(dstSize * maxTaps);

  for (let i = 0; i < dstSize; i++) {
    // Centre of output sample i, expressed in source coordinates. The half-pixel
    // offsets matter: getting them wrong shifts the whole image by half a pixel,
    // which is invisible on its own but shows up immediately when the result is
    // compared against the original.
    const centre = (i + 0.5) / scale - 0.5;
    let left = Math.ceil(centre - support - 0.5);
    let right = Math.floor(centre + support + 0.5);
    if (left < 0) left = 0;
    if (right > srcSize - 1) right = srcSize - 1;

    let n = right - left + 1;
    if (n > maxTaps) { right = left + maxTaps - 1; n = maxTaps; }

    const base = i * maxTaps;
    let sum = 0;
    for (let j = 0; j < n; j++) {
      const w = k.fn((left + j - centre) / filterScale);
      weights[base + j] = w;
      sum += w;
    }
    // Normalise. Near the edges the kernel is truncated, so the raw sum is less
    // than one and the border would darken without this.
    if (sum !== 0) {
      const inv = 1 / sum;
      for (let j = 0; j < n; j++) weights[base + j] *= inv;
    } else {
      // Degenerate (can happen for a box kernel landing exactly between samples):
      // fall back to nearest-neighbour rather than emitting a black pixel.
      weights[base] = 1;
      n = 1;
    }
    starts[i] = left;
    counts[i] = n;
  }

  return { starts, counts, weights, maxTaps, kernel: kernelName, filterScale, scale };
}

// ---------------------------------------------------------------------------
// The resampling passes
// ---------------------------------------------------------------------------

/**
 * Decode 8-bit RGBA into planar Float32 linear light, premultiplying by alpha.
 *
 * Premultiplication is not optional. Resampling straight (non-premultiplied)
 * colour blends the RGB of fully transparent pixels into visible ones, which is
 * where the classic dark or white halo around a resized transparent PNG comes
 * from. Alpha itself stays linear - it is a coverage fraction, not a light
 * intensity, so it must NOT go through the sRGB transfer function.
 */
export function decodeToLinear(rgba, width, height) {
  const n = width * height;
  const out = new Float32Array(n * 4);
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    const a = rgba[o + 3] / 255;
    out[o] = DECODE_LUT[rgba[o]] * a;
    out[o + 1] = DECODE_LUT[rgba[o + 1]] * a;
    out[o + 2] = DECODE_LUT[rgba[o + 2]] * a;
    out[o + 3] = a;
  }
  return out;
}

/**
 * Encode planar Float32 linear light back to 8-bit RGBA, un-premultiplying and
 * applying triangular-PDF dither.
 *
 * The dither is +/-1 least significant bit of triangular noise. It costs nothing
 * perceptually and removes the contour banding that otherwise appears across
 * large smooth gradients - which is most of this artist's work.
 */
export function encodeFromLinear(linear, width, height, { dither = true, rng = null } = {}) {
  const n = width * height;
  const out = new Uint8ClampedArray(n * 4);
  let seed = 0x9e3779b9;
  const rand = rng || (() => {
    // xorshift32 - we only need cheap decorrelated noise, not statistical rigour.
    seed ^= seed << 13; seed >>>= 0;
    seed ^= seed >> 17;
    seed ^= seed << 5; seed >>>= 0;
    return seed / 4294967296;
  });

  for (let i = 0, o = 0; i < n; i++, o += 4) {
    const a = linear[o + 3];
    if (a <= 1e-6) { out[o] = 0; out[o + 1] = 0; out[o + 2] = 0; out[o + 3] = 0; continue; }
    const inv = 1 / a;
    const d = dither ? rand() - rand() : 0;
    out[o] = encodeFast(linear[o] * inv) + d;
    out[o + 1] = encodeFast(linear[o + 1] * inv) + d;
    out[o + 2] = encodeFast(linear[o + 2] * inv) + d;
    out[o + 3] = Math.round(a * 255);
  }
  return out;
}

/** Horizontal pass: (srcW x H) -> (dstW x H), operating on premultiplied linear RGBA. */
function resampleHorizontal(src, srcW, height, dstW, table) {
  const out = new Float32Array(dstW * height * 4);
  const { starts, counts, weights, maxTaps } = table;
  for (let y = 0; y < height; y++) {
    const srcRow = y * srcW * 4;
    const dstRow = y * dstW * 4;
    for (let x = 0; x < dstW; x++) {
      const start = starts[x];
      const count = counts[x];
      const wBase = x * maxTaps;
      let r = 0, g = 0, b = 0, a = 0;
      let si = srcRow + start * 4;
      for (let j = 0; j < count; j++, si += 4) {
        const w = weights[wBase + j];
        r += src[si] * w;
        g += src[si + 1] * w;
        b += src[si + 2] * w;
        a += src[si + 3] * w;
      }
      const di = dstRow + x * 4;
      out[di] = r; out[di + 1] = g; out[di + 2] = b; out[di + 3] = a;
    }
  }
  return out;
}

/**
 * Vertical pass: (W x srcH) -> (W x dstH).
 *
 * The loop is ordered output-row-outermost and x-innermost so that the reads
 * within one tap walk contiguous memory. The transposed ordering is the obvious
 * way to write it and is several times slower on a large image purely from cache
 * misses.
 */
function resampleVertical(src, width, srcH, dstH, table) {
  const out = new Float32Array(width * dstH * 4);
  const { starts, counts, weights, maxTaps } = table;
  for (let y = 0; y < dstH; y++) {
    const start = starts[y];
    const count = counts[y];
    const wBase = y * maxTaps;
    const dstRow = y * width * 4;
    for (let j = 0; j < count; j++) {
      const w = weights[wBase + j];
      if (w === 0) continue;
      const srcRow = (start + j) * width * 4;
      for (let x = 0, si = srcRow, di = dstRow; x < width; x++, si += 4, di += 4) {
        out[di] += src[si] * w;
        out[di + 1] += src[si + 1] * w;
        out[di + 2] += src[si + 2] * w;
        out[di + 3] += src[si + 3] * w;
      }
    }
  }
  return out;
}

/**
 * Unsharp mask, applied in linear light on premultiplied data.
 *
 * Any reduction removes high-frequency information; that is its job. But the eye
 * reads the result as slightly soft, because acuity cues have gone with it. A
 * small amount of sharpening restores the apparent crispness without inventing
 * detail. Applied in LINEAR light so that the bright and dark sides of an edge
 * are pushed by the same amount of light - sharpening in the encoded space
 * produces the characteristic bright fringe on the light side and a weaker dark
 * fringe on the other.
 *
 * `threshold` (in linear units) suppresses sharpening of low-contrast areas so
 * that film grain, paper texture and sensor noise are not amplified.
 */
export function unsharpMask(linear, width, height, { amount = 0.4, radius = 1.0, threshold = 0.004 } = {}) {
  if (amount <= 0 || radius <= 0) return linear;

  // Separable Gaussian blur of the premultiplied colour (alpha is left alone).
  const sigma = radius;
  const r = Math.max(1, Math.ceil(sigma * 3));
  const size = r * 2 + 1;
  const k = new Float32Array(size);
  const denom = 2 * sigma * sigma;
  let sum = 0;
  for (let i = 0; i < size; i++) { const d = i - r; const v = Math.exp(-(d * d) / denom); k[i] = v; sum += v; }
  for (let i = 0; i < size; i++) k[i] /= sum;

  const tmp = new Float32Array(width * height * 4);
  const blur = new Float32Array(width * height * 4);

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let r0 = 0, g0 = 0, b0 = 0;
      for (let j = 0; j < size; j++) {
        let sx = x + j - r;
        if (sx < 0) sx = 0; else if (sx >= width) sx = width - 1;
        const si = (row + sx) * 4;
        const w = k[j];
        r0 += linear[si] * w; g0 += linear[si + 1] * w; b0 += linear[si + 2] * w;
      }
      const di = (row + x) * 4;
      tmp[di] = r0; tmp[di + 1] = g0; tmp[di + 2] = b0;
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r0 = 0, g0 = 0, b0 = 0;
      for (let j = 0; j < size; j++) {
        let sy = y + j - r;
        if (sy < 0) sy = 0; else if (sy >= height) sy = height - 1;
        const si = (sy * width + x) * 4;
        const w = k[j];
        r0 += tmp[si] * w; g0 += tmp[si + 1] * w; b0 += tmp[si + 2] * w;
      }
      const di = (y * width + x) * 4;
      blur[di] = r0; blur[di + 1] = g0; blur[di + 2] = b0;
    }
  }

  const out = new Float32Array(linear.length);
  out.set(linear);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    for (let c = 0; c < 3; c++) {
      const diff = linear[o + c] - blur[o + c];
      if (Math.abs(diff) < threshold) continue;
      const v = linear[o + c] + diff * amount;
      out[o + c] = v < 0 ? 0 : v;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

/**
 * Resample premultiplied linear-light RGBA.
 *
 * Chooses pass order by cost: doing the axis that SHRINKS first means the second
 * pass runs over fewer pixels. Reducing 4000x3000 to 800x600 horizontally first
 * costs 800*3000 intermediate pixels; vertically first costs 4000*600 - two and a
 * half times more work for an identical result.
 */
export function resampleLinear(src, srcW, srcH, dstW, dstH, { kernel = null, onProgress = null } = {}) {
  const kx = kernel || defaultKernelFor(dstW / srcW);
  const ky = kernel || defaultKernelFor(dstH / srcH);

  const horizontalFirst = (dstW / srcW) <= (dstH / srcH);

  let data = src, w = srcW, h = srcH;
  if (horizontalFirst) {
    data = resampleHorizontal(data, w, h, dstW, buildWeights(w, dstW, kx));
    w = dstW;
    if (onProgress) onProgress(0.5);
    data = resampleVertical(data, w, h, dstH, buildWeights(h, dstH, ky));
    h = dstH;
  } else {
    data = resampleVertical(data, w, h, dstH, buildWeights(h, dstH, ky));
    h = dstH;
    if (onProgress) onProgress(0.5);
    data = resampleHorizontal(data, w, h, dstW, buildWeights(w, dstW, kx));
    w = dstW;
  }
  if (onProgress) onProgress(1);
  return data;
}

/**
 * The full pipeline: 8-bit RGBA in, 8-bit RGBA out.
 *
 * @param {Uint8ClampedArray|Uint8Array} rgba  source pixels
 * @param {number} srcW
 * @param {number} srcH
 * @param {number} dstW
 * @param {number} dstH
 * @param {object} [opts]
 * @param {string} [opts.kernel]     see KERNELS; omit to choose automatically
 * @param {number} [opts.sharpen]    unsharp amount, 0 disables; omit for an automatic amount
 * @param {number} [opts.sharpenRadius]
 * @param {number} [opts.sharpenThreshold]
 * @param {boolean} [opts.dither]
 * @param {Function} [opts.onProgress] called with 0..1
 */
export function resample(rgba, srcW, srcH, dstW, dstH, opts = {}) {
  if (!Number.isInteger(dstW) || !Number.isInteger(dstH) || dstW < 1 || dstH < 1) {
    throw new Error(`Invalid target size ${dstW}x${dstH}`);
  }
  if (rgba.length < srcW * srcH * 4) {
    throw new Error(`Source buffer is ${rgba.length} bytes, expected at least ${srcW * srcH * 4} for ${srcW}x${srcH} RGBA`);
  }

  const report = opts.onProgress || null;
  const stage = (base, span) => (f) => report && report(base + f * span);

  if (report) report(0);
  let linear = decodeToLinear(rgba, srcW, srcH);
  if (report) report(0.1);

  linear = resampleLinear(linear, srcW, srcH, dstW, dstH, {
    kernel: opts.kernel || null,
    onProgress: stage(0.1, 0.65),
  });

  // Automatic sharpening: reductions lose acuity in proportion to how much they
  // reduce, so scale the correction with the scale factor and cap it well below
  // the point where haloing becomes visible. Enlargements are NOT sharpened by
  // default - there is no lost detail to restore, only interpolation to
  // exaggerate.
  const scale = Math.min(dstW / srcW, dstH / srcH);
  let sharpen = opts.sharpen;
  if (sharpen == null) sharpen = scale < 0.95 ? Math.min(0.55, (1 - scale) * 0.7) : 0;

  if (sharpen > 0) {
    linear = unsharpMask(linear, dstW, dstH, {
      amount: sharpen,
      radius: opts.sharpenRadius ?? 0.9,
      threshold: opts.sharpenThreshold ?? 0.004,
    });
  }
  if (report) report(0.85);

  const out = encodeFromLinear(linear, dstW, dstH, { dither: opts.dither !== false });
  if (report) report(1);
  return out;
}

/**
 * A deliberately naive resampler, for the quality comparison in the UI.
 *
 * This reproduces what an unassisted `drawImage` downscale does: bilinear
 * interpolation on sRGB-ENCODED values, with no filter widening. It exists so the
 * Download Studio can show the two results side by side and let the buyer see the
 * difference rather than be told about it.
 */
export function resampleNaive(rgba, srcW, srcH, dstW, dstH) {
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  const xr = srcW / dstW, yr = srcH / dstH;
  for (let y = 0; y < dstH; y++) {
    const sy = Math.min(srcH - 1, (y + 0.5) * yr - 0.5);
    const y0 = Math.max(0, Math.floor(sy)), y1 = Math.min(srcH - 1, y0 + 1);
    const ty = sy - y0;
    for (let x = 0; x < dstW; x++) {
      const sx = Math.min(srcW - 1, (x + 0.5) * xr - 0.5);
      const x0 = Math.max(0, Math.floor(sx)), x1 = Math.min(srcW - 1, x0 + 1);
      const tx = sx - x0;
      const i00 = (y0 * srcW + x0) * 4, i10 = (y0 * srcW + x1) * 4;
      const i01 = (y1 * srcW + x0) * 4, i11 = (y1 * srcW + x1) * 4;
      const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
      const o = (y * dstW + x) * 4;
      for (let c = 0; c < 4; c++) {
        // Averaging encoded values - the gamma error, on purpose.
        out[o + c] = rgba[i00 + c] * w00 + rgba[i10 + c] * w10 + rgba[i01 + c] * w01 + rgba[i11 + c] * w11;
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Measurement
// ---------------------------------------------------------------------------

/**
 * Peak signal-to-noise ratio between two same-sized RGBA buffers, in dB.
 * Used to put a number on the comparison the UI shows. Computed on the linear
 * values, because a difference in the shadows matters as much as one in the
 * highlights and the encoded space would understate it.
 */
export function psnr(a, b) {
  if (a.length !== b.length) throw new Error('psnr needs two buffers of the same length');
  let se = 0, n = 0;
  for (let i = 0; i < a.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const d = DECODE_LUT[a[i + c]] - DECODE_LUT[b[i + c]];
      se += d * d; n++;
    }
  }
  if (se === 0) return Infinity;
  const mse = se / n;
  return 10 * Math.log10(1 / mse);
}

/** Mean absolute difference in 8-bit units. A blunter, more intuitive companion to PSNR. */
export function meanAbsDiff(a, b) {
  let sum = 0, n = 0;
  for (let i = 0; i < a.length; i += 4) {
    for (let c = 0; c < 3; c++) { sum += Math.abs(a[i + c] - b[i + c]); n++; }
  }
  return sum / n;
}

/**
 * Estimate the encoded byte size of an image before actually encoding it.
 *
 * Used to keep the Download Studio's size readout responsive while the user drags
 * a slider - encoding a 20-megapixel JPEG on every input event would make the
 * control unusable. The model is bytes-per-pixel as a function of quality, fitted
 * to typical photographic content, multiplied by a complexity factor derived from
 * the image's own high-frequency energy.
 *
 * It is an ESTIMATE and the UI must label it as one; the real figure replaces it
 * once the encode completes.
 */
export function estimateBytes(width, height, format, quality = 0.86, complexity = 1) {
  const px = width * height;
  if (format === 'png') {
    // PNG is lossless; smooth artwork compresses far better than photographs.
    return Math.round(px * 3 * (0.35 + 0.45 * complexity));
  }
  if (format === 'webp') {
    const bpp = 0.07 + 1.5 * Math.pow(quality, 3.2);
    return Math.round(px * bpp * complexity * 0.8);
  }
  if (format === 'avif') {
    const bpp = 0.05 + 1.1 * Math.pow(quality, 3.4);
    return Math.round(px * bpp * complexity * 0.62);
  }
  // JPEG
  const bpp = 0.1 + 2.0 * Math.pow(quality, 3.0);
  return Math.round(px * bpp * complexity);
}

/**
 * A cheap 0..2-ish measure of how much high-frequency detail an image carries,
 * feeding the size estimate above. Sampled rather than exhaustive so it stays
 * fast on very large images.
 */
export function complexityOf(rgba, width, height, sampleTarget = 200000) {
  const total = width * height;
  const step = Math.max(1, Math.floor(total / sampleTarget));
  let sum = 0, n = 0;
  for (let i = 0; i < total - width - 1; i += step) {
    const o = i * 4;
    const right = o + 4;
    const down = o + width * 4;
    const dv = Math.abs(rgba[o] - rgba[right]) + Math.abs(rgba[o + 1] - rgba[right + 1]) + Math.abs(rgba[o + 2] - rgba[right + 2])
      + Math.abs(rgba[o] - rgba[down]) + Math.abs(rgba[o + 1] - rgba[down + 1]) + Math.abs(rgba[o + 2] - rgba[down + 2]);
    sum += dv / 6;
    n++;
  }
  if (n === 0) return 1;
  // Normalise so that a typical photograph lands near 1.0.
  return Math.max(0.25, Math.min(2.2, (sum / n) / 12));
}
