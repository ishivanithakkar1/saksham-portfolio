/**
 * The painting surface: a linear-light floating-point canvas.
 *
 * Everything is stored as Float32 linear-light RGB, planar-interleaved (r,g,b per
 * pixel). Two consequences worth stating up front, because they are the whole
 * reason this exists instead of a plain 8-bit buffer:
 *
 *  - NO QUANTISATION BETWEEN OPERATIONS. An artwork here is fifty or more layered
 *    glazes. At 8 bits per channel each glaze rounds, and the rounding error
 *    accumulates into visible banding and colour drift. Float32 carries the full
 *    precision through to a single quantisation at export.
 *
 *  - NO GAMMA ERROR. Compositing, blurring and resampling are all weighted
 *    averages, and a weighted average is only physically meaningful on linear
 *    values. Blending in sRGB is the single most common reason generated imagery
 *    looks subtly wrong - edges darken, glows turn muddy, and blurred highlights
 *    lose energy.
 *
 * Values are NOT clamped to [0,1] during painting. Highlights are allowed to run
 * hot so that a later exposure or tone curve can pull them back with the detail
 * intact, exactly as a raw photograph holds headroom. Clamping happens once, at
 * export.
 */

import { linearToSrgb8, linearToSrgb16, hexToLinear } from './color.js';

export class Surface {
  /**
   * @param {number} width
   * @param {number} height
   * @param {object} [opts]
   * @param {string|{r,g,b}} [opts.background] initial fill; hex string or linear triple
   */
  constructor(width, height, opts = {}) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
      throw new Error(`Surface needs positive integer dimensions, got ${width}x${height}`);
    }
    // A 6000x8000 surface is 48M pixels * 3 channels * 4 bytes = 576MB. Refuse
    // politely rather than dying inside an allocation, and tell the caller what
    // to do about it.
    const bytes = width * height * 3 * 4;
    if (bytes > 2_000_000_000) {
      throw new Error(
        `Surface ${width}x${height} would need ${(bytes / 1e9).toFixed(1)}GB. ` +
        `Render smaller and upscale, or raise Node's heap with --max-old-space-size.`
      );
    }
    this.width = width;
    this.height = height;
    this.data = new Float32Array(width * height * 3);
    if (opts.background) this.fill(opts.background);
  }

  /** Total pixels. */
  get length() { return this.width * this.height; }

  /** Index of pixel (x,y) in the data array. No bounds checking - hot path. */
  idx(x, y) { return (y * this.width + x) * 3; }

  clone() {
    const s = new Surface(this.width, this.height);
    s.data.set(this.data);
    return s;
  }

  // ------------------------------------------------------------------ fill

  /** Fill the entire surface with a colour. */
  fill(color) {
    const c = typeof color === 'string' ? hexToLinear(color) : color;
    const d = this.data;
    for (let i = 0; i < d.length; i += 3) { d[i] = c.r; d[i + 1] = c.g; d[i + 2] = c.b; }
    return this;
  }

  /**
   * Fill from a per-pixel callback. `fn(x, y, out)` writes three components into
   * `out`. The out-array convention avoids allocating an object per pixel, which
   * at 40 megapixels is the difference between a fast render and a GC death
   * spiral.
   */
  fillFn(fn) {
    const d = this.data, w = this.width, h = this.height;
    const out = [0, 0, 0];
    for (let y = 0, i = 0; y < h; y++) {
      for (let x = 0; x < w; x++, i += 3) {
        fn(x, y, out);
        d[i] = out[0]; d[i + 1] = out[1]; d[i + 2] = out[2];
      }
    }
    return this;
  }

  // ------------------------------------------------------- pixel access

  /** Read pixel into `out` (or a fresh array). Out-of-bounds reads clamp to edge. */
  get(x, y, out = [0, 0, 0]) {
    const xi = x < 0 ? 0 : x >= this.width ? this.width - 1 : x | 0;
    const yi = y < 0 ? 0 : y >= this.height ? this.height - 1 : y | 0;
    const i = (yi * this.width + xi) * 3;
    out[0] = this.data[i]; out[1] = this.data[i + 1]; out[2] = this.data[i + 2];
    return out;
  }

  /**
   * Bilinear sample at fractional coordinates. Used by warps and displacement
   * passes. Clamps at the border rather than wrapping, so a warp cannot smear
   * the opposite edge of the canvas into view.
   */
  sample(fx, fy, out = [0, 0, 0]) {
    const w = this.width, h = this.height, d = this.data;
    let x = fx, y = fy;
    if (x < 0) x = 0; else if (x > w - 1) x = w - 1;
    if (y < 0) y = 0; else if (y > h - 1) y = h - 1;
    const x0 = x | 0, y0 = y | 0;
    const x1 = x0 + 1 < w ? x0 + 1 : x0;
    const y1 = y0 + 1 < h ? y0 + 1 : y0;
    const tx = x - x0, ty = y - y0;
    const i00 = (y0 * w + x0) * 3, i10 = (y0 * w + x1) * 3;
    const i01 = (y1 * w + x0) * 3, i11 = (y1 * w + x1) * 3;
    const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty);
    const w01 = (1 - tx) * ty, w11 = tx * ty;
    out[0] = d[i00] * w00 + d[i10] * w10 + d[i01] * w01 + d[i11] * w11;
    out[1] = d[i00 + 1] * w00 + d[i10 + 1] * w10 + d[i01 + 1] * w01 + d[i11 + 1] * w11;
    out[2] = d[i00 + 2] * w00 + d[i10 + 2] * w10 + d[i01 + 2] * w01 + d[i11 + 2] * w11;
    return out;
  }

  /** Source-over composite of a single pixel. Alpha is linear coverage. */
  blend(x, y, r, g, b, alpha) {
    if (alpha <= 0 || x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const a = alpha > 1 ? 1 : alpha;
    const i = ((y | 0) * this.width + (x | 0)) * 3;
    const d = this.data, ia = 1 - a;
    d[i] = d[i] * ia + r * a;
    d[i + 1] = d[i + 1] * ia + g * a;
    d[i + 2] = d[i + 2] * ia + b * a;
  }

  /**
   * Additive deposit. Models light accumulating (a glow, a scatter of sparks)
   * rather than paint covering paint. Kept separate from blend() because using
   * source-over for accumulation is a classic way to lose energy in bright areas.
   */
  add(x, y, r, g, b, amount = 1) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const i = ((y | 0) * this.width + (x | 0)) * 3;
    const d = this.data;
    d[i] += r * amount; d[i + 1] += g * amount; d[i + 2] += b * amount;
  }

  /**
   * Anti-aliased point deposit: distributes one sample across the four pixels it
   * straddles. Particle systems that round to the nearest pixel produce visibly
   * stair-stepped strokes; this is what makes a flow line look drawn rather than
   * plotted.
   */
  splat(fx, fy, r, g, b, alpha) {
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const tx = fx - x0, ty = fy - y0;
    this.blend(x0, y0, r, g, b, alpha * (1 - tx) * (1 - ty));
    this.blend(x0 + 1, y0, r, g, b, alpha * tx * (1 - ty));
    this.blend(x0, y0 + 1, r, g, b, alpha * (1 - tx) * ty);
    this.blend(x0 + 1, y0 + 1, r, g, b, alpha * tx * ty);
  }

  // ----------------------------------------------------------- brushwork

  /**
   * A soft circular dab with a smooth falloff - the fundamental mark.
   *
   * `hardness` in [0,1) sets where the falloff begins as a fraction of the
   * radius. The falloff is smoothstep rather than linear because a linear edge
   * leaves a faintly visible ring where the gradient changes abruptly.
   */
  dab(cx, cy, radius, color, alpha = 1, hardness = 0.0) {
    if (radius <= 0 || alpha <= 0) return;
    const c = typeof color === 'string' ? hexToLinear(color) : color;
    const x0 = Math.max(0, Math.floor(cx - radius));
    const x1 = Math.min(this.width - 1, Math.ceil(cx + radius));
    const y0 = Math.max(0, Math.floor(cy - radius));
    const y1 = Math.min(this.height - 1, Math.ceil(cy + radius));
    const inner = radius * Math.min(0.999, hardness);
    const span = radius - inner;
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - cy;
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - cx;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist >= radius) continue;
        let t = span <= 0 ? 1 : (radius - dist) / span;
        if (t > 1) t = 1;
        const falloff = t * t * (3 - 2 * t); // smoothstep
        this.blend(x, y, c.r, c.g, c.b, alpha * falloff);
      }
    }
  }

  /**
   * Stroke a polyline by stamping dabs along it at a fixed spacing.
   * Spacing is a fraction of the radius; below ~0.25 the dabs overlap enough that
   * the stroke reads as continuous. `taper` shrinks the radius toward the ends,
   * which is what stops every stroke from looking like a machine-cut tube.
   */
  stroke(points, { radius = 2, color = '#000000', alpha = 0.5, spacing = 0.2, hardness = 0, taper = 0 } = {}) {
    if (points.length < 2) return;
    const c = typeof color === 'string' ? hexToLinear(color) : color;
    // Total length first, so taper can be expressed in normalised arc length.
    let total = 0;
    for (let i = 1; i < points.length; i++) {
      total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    }
    if (total <= 0) return;
    const step = Math.max(0.35, radius * spacing);
    let travelled = 0;
    let carry = 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const segLen = Math.hypot(b.x - a.x, b.y - a.y);
      if (segLen <= 0) continue;
      let s = carry;
      while (s < segLen) {
        const t = s / segLen;
        const x = a.x + (b.x - a.x) * t;
        const y = a.y + (b.y - a.y) * t;
        const u = (travelled + s) / total;
        let rad = radius;
        if (taper > 0) {
          // Ease both ends down to (1 - taper) of the nominal radius.
          const edge = Math.min(u, 1 - u) * 2;
          const e = edge < 1 ? edge : 1;
          rad = radius * (1 - taper + taper * (e * e * (3 - 2 * e)));
        }
        this.dab(x, y, rad, c, alpha, hardness);
        s += step;
      }
      carry = s - segLen;
      travelled += segLen;
    }
  }

  // ---------------------------------------------------------------- blur

  /**
   * Separable Gaussian blur, in place.
   *
   * Separability makes this O(w*h*2k) instead of O(w*h*k^2) - at sigma 40 that is
   * the difference between two seconds and four minutes on a large canvas.
   *
   * The kernel is explicitly normalised to sum to 1, and edges are handled by
   * clamping the sample coordinate rather than by shrinking the kernel. Getting
   * either wrong is insidious: an unnormalised kernel darkens the whole image a
   * little on every blur, and shrinking the kernel at the edges darkens the
   * border specifically, producing a vignette nobody asked for.
   */
  blur(sigma) {
    if (!(sigma > 0)) return this;
    const radius = Math.max(1, Math.ceil(sigma * 3));
    const size = radius * 2 + 1;
    const kernel = new Float32Array(size);
    const denom = 2 * sigma * sigma;
    let sum = 0;
    for (let i = 0; i < size; i++) {
      const d = i - radius;
      const v = Math.exp(-(d * d) / denom);
      kernel[i] = v;
      sum += v;
    }
    for (let i = 0; i < size; i++) kernel[i] /= sum;

    const w = this.width, h = this.height;
    const src = this.data;
    const tmp = new Float32Array(src.length);

    // Horizontal pass
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        let r = 0, g = 0, b = 0;
        for (let k = 0; k < size; k++) {
          let sx = x + k - radius;
          if (sx < 0) sx = 0; else if (sx >= w) sx = w - 1;
          const si = (row + sx) * 3;
          const kv = kernel[k];
          r += src[si] * kv; g += src[si + 1] * kv; b += src[si + 2] * kv;
        }
        const di = (row + x) * 3;
        tmp[di] = r; tmp[di + 1] = g; tmp[di + 2] = b;
      }
    }

    // Vertical pass
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let r = 0, g = 0, b = 0;
        for (let k = 0; k < size; k++) {
          let sy = y + k - radius;
          if (sy < 0) sy = 0; else if (sy >= h) sy = h - 1;
          const si = (sy * w + x) * 3;
          const kv = kernel[k];
          r += tmp[si] * kv; g += tmp[si + 1] * kv; b += tmp[si + 2] * kv;
        }
        const di = (y * w + x) * 3;
        src[di] = r; src[di + 1] = g; src[di + 2] = b;
      }
    }
    return this;
  }

  // --------------------------------------------------------- compositing

  /**
   * Composite another surface over this one with a blend mode and opacity.
   * `mask` is an optional Float32Array of per-pixel coverage in [0,1].
   */
  composite(other, { mode = 'normal', opacity = 1, mask = null } = {}) {
    if (other.width !== this.width || other.height !== this.height) {
      throw new Error(`composite size mismatch: ${this.width}x${this.height} vs ${other.width}x${other.height}`);
    }
    const dst = this.data, src = other.data;
    const n = this.length;
    const f = BLEND_MODES[mode];
    if (!f) throw new Error(`Unknown blend mode "${mode}". Known: ${Object.keys(BLEND_MODES).join(', ')}`);
    for (let p = 0, i = 0; p < n; p++, i += 3) {
      const a = (mask ? mask[p] : 1) * opacity;
      if (a <= 0) continue;
      const ia = 1 - a;
      dst[i] = dst[i] * ia + f(dst[i], src[i]) * a;
      dst[i + 1] = dst[i + 1] * ia + f(dst[i + 1], src[i + 1]) * a;
      dst[i + 2] = dst[i + 2] * ia + f(dst[i + 2], src[i + 2]) * a;
    }
    return this;
  }

  // ------------------------------------------------------------ tonality

  /** Multiply exposure in stops. +1 doubles the light. */
  exposure(stops) {
    const m = Math.pow(2, stops);
    const d = this.data;
    for (let i = 0; i < d.length; i++) d[i] *= m;
    return this;
  }

  /** Contrast about a pivot, applied in linear light. */
  contrast(amount, pivot = 0.18) {
    const d = this.data;
    for (let i = 0; i < d.length; i++) d[i] = pivot + (d[i] - pivot) * amount;
    return this;
  }

  /**
   * Filmic tone mapping, based on Krzysztof Narkowicz's ACES curve fit.
   *
   * Generative renders routinely produce values well above 1.0 where strokes
   * accumulate. Hard-clipping those to white destroys the shape of every
   * highlight - a bright core becomes a flat white blob with a hard edge. Rolling
   * them off preserves the gradient inside the highlight, which is what makes a
   * render read as photographic rather than computed.
   *
   * The published fit
   *     f(x) = x(2.51x + 0.03) / (x(2.43x + 0.14) + 0.14)
   * tends to 2.51/2.43 = 1.0329 as x grows, so it crosses 1.0 at about x = 2.6
   * and everything brighter than that clips to flat white - reintroducing the
   * exact problem the curve exists to solve. Dividing by that asymptote gives a
   * curve that approaches 1 without ever reaching it, so a value of 4 and a value
   * of 20 stay distinguishable and highlight structure survives all the way up.
   *
   * The curve is monotonic on the whole of x >= 0: the numerator of its
   * derivative is 0.2785x^2 + 0.7028x + 0.0042, which is positive throughout.
   */
  toneMap(exposure = 1) {
    const d = this.data;
    const a = 2.51, b = 0.03, c = 2.43, e = 0.14, f = 0.14;
    const limit = a / c; // 1.0329..., the value the fit approaches as x -> infinity
    for (let i = 0; i < d.length; i++) {
      const v = d[i] * exposure;
      const x = v < 0 ? 0 : v;
      const y = (x * (a * x + b)) / (x * (c * x + e) + f) / limit;
      d[i] = y > 1 ? 1 : y;
    }
    return this;
  }

  /** Clamp every channel into [0,1]. */
  clamp() {
    const d = this.data;
    for (let i = 0; i < d.length; i++) d[i] = d[i] < 0 ? 0 : d[i] > 1 ? 1 : d[i];
    return this;
  }

  /**
   * Darken toward the corners. `amount` 0..1, `power` shapes the falloff.
   * Applied multiplicatively in linear light so it reads as light falling off,
   * not as a grey overlay.
   */
  vignette(amount = 0.3, power = 2.4) {
    const w = this.width, h = this.height, d = this.data;
    const cx = (w - 1) / 2, cy = (h - 1) / 2;
    const maxD = Math.hypot(cx, cy);
    for (let y = 0, i = 0; y < h; y++) {
      for (let x = 0; x < w; x++, i += 3) {
        const r = Math.hypot(x - cx, y - cy) / maxD;
        const f = 1 - amount * Math.pow(r, power);
        d[i] *= f; d[i + 1] *= f; d[i + 2] *= f;
      }
    }
    return this;
  }

  /**
   * Film grain. Applied as a luminance-dependent perturbation because real grain
   * is most visible in the midtones and nearly absent in blown highlights and
   * crushed blacks; uniform noise across the whole range immediately reads as a
   * digital overlay.
   */
  grain(rng, { amount = 0.012, mono = true } = {}) {
    if (amount <= 0) return this;
    const d = this.data;
    for (let i = 0; i < d.length; i += 3) {
      const lum = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      // Peaks at mid-grey, falls to zero at both ends.
      const weight = 4 * Math.max(0, Math.min(1, lum)) * (1 - Math.max(0, Math.min(1, lum)));
      if (mono) {
        const n = rng.gaussian(0, amount) * weight;
        d[i] += n; d[i + 1] += n; d[i + 2] += n;
      } else {
        d[i] += rng.gaussian(0, amount) * weight;
        d[i + 1] += rng.gaussian(0, amount) * weight;
        d[i + 2] += rng.gaussian(0, amount) * weight;
      }
    }
    return this;
  }

  // ------------------------------------------------------------- export

  /**
   * Quantise to 8-bit sRGB with triangular-probability-density dithering.
   *
   * Wide smooth gradients are exactly where 8-bit banding shows, and this engine
   * produces almost nothing but wide smooth gradients. TPDF dither of +/-1 LSB
   * costs nothing visually and removes the contours entirely.
   */
  toSRGB8(rng = null) {
    const out = new Uint8Array(this.length * 3);
    const d = this.data;
    for (let i = 0; i < d.length; i++) {
      const dither = rng ? (rng() - rng()) : 0; // triangular PDF over (-1, 1)
      out[i] = linearToSrgb8(d[i], dither);
    }
    return out;
  }

  /** Quantise to 16-bit sRGB, big-endian pairs, for the archival master. */
  toSRGB16(bigEndian = true) {
    const out = new Uint8Array(this.length * 3 * 2);
    const d = this.data;
    for (let i = 0, o = 0; i < d.length; i++, o += 2) {
      const v = linearToSrgb16(d[i]);
      if (bigEndian) { out[o] = (v >> 8) & 255; out[o + 1] = v & 255; }
      else { out[o] = v & 255; out[o + 1] = (v >> 8) & 255; }
    }
    return out;
  }

  /** Basic statistics, used by the render harness to sanity-check output. */
  stats() {
    const d = this.data;
    let min = Infinity, max = -Infinity, sum = 0;
    let clippedLow = 0, clippedHigh = 0, nonFinite = 0;
    for (let i = 0; i < d.length; i++) {
      const v = d[i];
      if (!Number.isFinite(v)) { nonFinite++; continue; }
      if (v < min) min = v;
      if (v > max) max = v;
      sum += v;
      if (v <= 0) clippedLow++;
      if (v >= 1) clippedHigh++;
    }
    const n = d.length;
    return {
      min, max,
      mean: sum / n,
      clippedLowPct: (clippedLow / n) * 100,
      clippedHighPct: (clippedHigh / n) * 100,
      nonFinite,
    };
  }
}

/**
 * Blend modes, operating on single linear-light components.
 *
 * Note that `screen` and `overlay` are defined on [0,1] and behave oddly outside
 * it. Because this engine allows values above 1.0, callers should tone-map before
 * relying on those two, and `multiply`/`add` are safer on unbounded data.
 */
export const BLEND_MODES = {
  normal: (dst, src) => src,
  multiply: (dst, src) => dst * src,
  screen: (dst, src) => 1 - (1 - dst) * (1 - src),
  add: (dst, src) => dst + src,
  subtract: (dst, src) => dst - src,
  darken: (dst, src) => Math.min(dst, src),
  lighten: (dst, src) => Math.max(dst, src),
  overlay: (dst, src) => (dst < 0.5 ? 2 * dst * src : 1 - 2 * (1 - dst) * (1 - src)),
  softLight: (dst, src) => {
    // W3C compositing spec formulation.
    if (src <= 0.5) return dst - (1 - 2 * src) * dst * (1 - dst);
    const d = dst <= 0.25 ? ((16 * dst - 12) * dst + 4) * dst : Math.sqrt(Math.max(0, dst));
    return dst + (2 * src - 1) * (d - dst);
  },
  difference: (dst, src) => Math.abs(dst - src),
};
