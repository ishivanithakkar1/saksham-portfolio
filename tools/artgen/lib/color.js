/**
 * Colour science for the generative art engine.
 *
 * Two rules govern everything here, and breaking either is what makes generated
 * imagery look synthetic:
 *
 *  1. MIX IN LINEAR LIGHT. Averaging sRGB-encoded values is averaging the wrong
 *     numbers. Blend 0% and 100% red in sRGB and you get 0.5 -> #BC0000, far
 *     brighter than the true half-intensity #7F0000. Every blend, blur and
 *     resample in this engine happens on linear values.
 *
 *  2. INTERPOLATE HUE IN A PERCEPTUAL SPACE. A linear-RGB ramp from blue to
 *     yellow passes through a dead grey; the same ramp in OKLab stays saturated
 *     and keeps an even perceived lightness. Palettes and gradients therefore use
 *     OKLab/OKLCh, not RGB and not HSL.
 *
 * OKLab is Bjorn Ottosson's 2020 space. It is used rather than CIELAB because
 * CIELAB's blue hue shifts badly under interpolation (the notorious blue-to-white
 * ramp turning purple) and because OKLab needs no white-point bookkeeping here.
 */

// ---------------------------------------------------------------------------
// sRGB transfer function
// ---------------------------------------------------------------------------

/**
 * sRGB -> linear. The exact piecewise IEC 61966-2-1 function, not the common
 * `pow(v, 2.2)` shortcut. The shortcut is wrong by up to ~4% in the shadows,
 * which is exactly where an art print shows banding.
 */
export function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** Linear -> sRGB. Inverse of the above. */
export function linearToSrgb(c) {
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

// 8-bit lookup table: the decode direction is called once per source pixel and
// a 256-entry table removes a pow() from that loop entirely.
export const SRGB8_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) SRGB8_TO_LINEAR[i] = srgbToLinear(i / 255);

/**
 * Linear float -> 8-bit sRGB with ordered dithering support.
 * Rounding without dither produces visible banding across the wide, smooth
 * gradients this engine loves; the caller supplies a small triangular-noise
 * offset in `dither` (in 1/255 units) to break the contours up.
 */
export function linearToSrgb8(v, dither = 0) {
  let s = linearToSrgb(v <= 0 ? 0 : v >= 1 ? 1 : v) * 255 + dither;
  s = s < 0 ? 0 : s > 255 ? 255 : s;
  return (s + 0.5) | 0;
}

/** Linear float -> 16-bit sRGB-encoded. Used for the archival master. */
export function linearToSrgb16(v) {
  const s = linearToSrgb(v <= 0 ? 0 : v >= 1 ? 1 : v) * 65535;
  return (s < 0 ? 0 : s > 65535 ? 65535 : s) + 0.5 | 0;
}

// ---------------------------------------------------------------------------
// Hex / RGB
// ---------------------------------------------------------------------------

/** '#a3f' | '#aa33ff' -> {r,g,b} in 0..1 sRGB (non-linear). */
export function hexToRgb(hex) {
  let h = String(hex).trim().replace(/^#/, '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  if (!/^[0-9a-fA-F]{6}$/.test(h)) throw new Error(`Invalid hex colour: ${hex}`);
  const n = parseInt(h, 16);
  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
}

/** {r,g,b} in 0..1 sRGB -> '#rrggbb'. */
export function rgbToHex({ r, g, b }) {
  const to = (v) => {
    const n = Math.round(Math.min(1, Math.max(0, v)) * 255);
    return n.toString(16).padStart(2, '0');
  };
  return `#${to(r)}${to(g)}${to(b)}`;
}

/** Hex -> linear-light {r,g,b}. The form the painting engine actually works in. */
export function hexToLinear(hex) {
  const c = hexToRgb(hex);
  return { r: srgbToLinear(c.r), g: srgbToLinear(c.g), b: srgbToLinear(c.b) };
}

/** Linear-light {r,g,b} -> hex. */
export function linearToHex({ r, g, b }) {
  return rgbToHex({ r: linearToSrgb(r), g: linearToSrgb(g), b: linearToSrgb(b) });
}

// ---------------------------------------------------------------------------
// OKLab / OKLCh
// ---------------------------------------------------------------------------

/** Linear-light sRGB -> OKLab. Input and output are plain objects. */
export function linearToOklab({ r, g, b }) {
  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;
  const l_ = Math.cbrt(l), m_ = Math.cbrt(m), s_ = Math.cbrt(s);
  return {
    L: 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
    a: 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
    b: 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_,
  };
}

/** OKLab -> linear-light sRGB. May return out-of-gamut values; see clampGamut. */
export function oklabToLinear({ L, a, b }) {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ * l_ * l_, m = m_ * m_ * m_, s = s_ * s_ * s_;
  return {
    r: +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    g: -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    b: -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  };
}

/** OKLab -> OKLCh (polar form: lightness, chroma, hue in degrees). */
export function oklabToOklch({ L, a, b }) {
  const C = Math.hypot(a, b);
  let h = (Math.atan2(b, a) * 180) / Math.PI;
  if (h < 0) h += 360;
  return { L, C, h };
}

/** OKLCh -> OKLab. */
export function oklchToOklab({ L, C, h }) {
  const rad = (h * Math.PI) / 180;
  return { L, a: C * Math.cos(rad), b: C * Math.sin(rad) };
}

export function hexToOklch(hex) { return oklabToOklch(linearToOklab(hexToLinear(hex))); }
export function oklchToHex(lch) { return linearToHex(clampGamut(oklabToLinear(oklchToOklab(lch)))); }

/**
 * Bring an out-of-gamut OKLab colour into sRGB by reducing chroma while holding
 * hue and lightness. Naive per-channel clipping is the usual approach and it
 * shifts hue - a clipped saturated orange slides visibly toward red. Binary
 * search on chroma keeps the hue the artist chose.
 */
export function clampGamut(lin, iterations = 18) {
  const inGamut = (c) => c.r >= -1e-4 && c.g >= -1e-4 && c.b >= -1e-4 && c.r <= 1.0001 && c.g <= 1.0001 && c.b <= 1.0001;
  if (inGamut(lin)) return { r: clamp01(lin.r), g: clamp01(lin.g), b: clamp01(lin.b) };
  const lch = oklabToOklch(linearToOklab(lin));
  let lo = 0, hi = lch.C;
  for (let i = 0; i < iterations; i++) {
    const mid = (lo + hi) / 2;
    const test = oklabToLinear(oklchToOklab({ L: lch.L, C: mid, h: lch.h }));
    if (inGamut(test)) lo = mid; else hi = mid;
  }
  const out = oklabToLinear(oklchToOklab({ L: lch.L, C: lo, h: lch.h }));
  return { r: clamp01(out.r), g: clamp01(out.g), b: clamp01(out.b) };
}

function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

// ---------------------------------------------------------------------------
// Mixing and ramps
// ---------------------------------------------------------------------------

/** Linear-light lerp. Correct for light mixing (two projectors, additive glazes). */
export function mixLinear(a, b, t) {
  return { r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t };
}

/**
 * Perceptual mix through OKLab. Correct for choosing colours that a human reads
 * as evenly spaced - palettes, gradients, colour ramps.
 * `shortestHue` routes through OKLCh so the hue takes the short way round the
 * wheel instead of desaturating through the neutral axis.
 */
export function mixPerceptual(aHexOrLin, bHexOrLin, t, { shortestHue = true } = {}) {
  const la = typeof aHexOrLin === 'string' ? hexToLinear(aHexOrLin) : aHexOrLin;
  const lb = typeof bHexOrLin === 'string' ? hexToLinear(bHexOrLin) : bHexOrLin;
  if (!shortestHue) {
    const A = linearToOklab(la), B = linearToOklab(lb);
    return clampGamut(oklabToLinear({ L: A.L + (B.L - A.L) * t, a: A.a + (B.a - A.a) * t, b: A.b + (B.b - A.b) * t }));
  }
  const A = oklabToOklch(linearToOklab(la));
  const B = oklabToOklch(linearToOklab(lb));
  let dh = B.h - A.h;
  if (dh > 180) dh -= 360;
  if (dh < -180) dh += 360;
  // A near-neutral endpoint has a meaningless hue; borrow the other end's hue so
  // the ramp does not swing wildly on its way out of grey.
  const hA = A.C < 0.004 ? B.h : A.h;
  const h = A.C < 0.004 ? B.h : hA + dh * t;
  return clampGamut(oklabToLinear(oklchToOklab({ L: A.L + (B.L - A.L) * t, C: A.C + (B.C - A.C) * t, h })));
}

/**
 * A sampled colour ramp built from hex stops, resolved perceptually and cached
 * into a lookup table. Painting loops call `at(t)` millions of times, so the
 * per-sample cost has to be an array index, not an OKLab round trip.
 */
export function makeRamp(stops, { steps = 1024, shortestHue = true } = {}) {
  if (!Array.isArray(stops) || stops.length < 2) throw new Error('makeRamp needs at least two stops');
  // Accept ['#aaa', '#bbb'] or [{ at: 0, color: '#aaa' }, ...]
  const norm = stops.map((s, i) =>
    typeof s === 'string'
      ? { at: i / (stops.length - 1), color: s }
      : { at: s.at, color: s.color });
  norm.sort((a, b) => a.at - b.at);

  const R = new Float32Array(steps);
  const G = new Float32Array(steps);
  const B = new Float32Array(steps);
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1);
    let k = 0;
    while (k < norm.length - 2 && t > norm[k + 1].at) k++;
    const a = norm[k], b = norm[k + 1];
    const span = b.at - a.at;
    const lt = span <= 0 ? 0 : (t - a.at) / span;
    const c = mixPerceptual(a.color, b.color, Math.min(1, Math.max(0, lt)), { shortestHue });
    R[i] = c.r; G[i] = c.g; B[i] = c.b;
  }

  const last = steps - 1;
  return {
    stops: norm,
    /** Sample the ramp at t in [0,1]. Returns linear-light components. */
    at(t) {
      const i = t <= 0 ? 0 : t >= 1 ? last : (t * last + 0.5) | 0;
      return { r: R[i], g: G[i], b: B[i] };
    },
    /** Sample into an existing 3-element array to avoid allocating in hot loops. */
    into(t, out) {
      const i = t <= 0 ? 0 : t >= 1 ? last : (t * last + 0.5) | 0;
      out[0] = R[i]; out[1] = G[i]; out[2] = B[i];
      return out;
    },
    toHexArray(n = 9) {
      return Array.from({ length: n }, (_, i) => linearToHex(this.at(i / (n - 1))));
    },
  };
}

/**
 * Subtractive pigment mixing via single-constant Kubelka-Munk theory.
 *
 * Additive (light) mixing of blue and yellow gives a dull grey; every painter
 * knows it should give green. Getting that right matters here because several
 * series in this catalogue are meant to read as pigment on paper rather than
 * light on a screen, and additive blending is the tell that they are not.
 *
 * Kubelka-Munk models a pigment layer by its absorption-to-scattering ratio
 *   K/S = (1 - R)^2 / 2R
 * which, unlike reflectance, mixes LINEARLY with concentration. So: convert both
 * colours to K/S, blend there, and invert back with
 *   R = 1 + K/S - sqrt((K/S)^2 + 2(K/S))
 *
 * A plain multiply blend (R = Ra * Rb) also yields green, but it darkens far too
 * aggressively - two mid-tone paints multiply down to near-black, which no real
 * mixture does. K/S keeps mixtures in a believable tonal range because it
 * accounts for scattering back out of the layer.
 *
 * TINTING STRENGTH - important when calling this. `t` is a concentration, not a
 * visual midpoint. Because K/S spans orders of magnitude, a dark strong pigment
 * dominates the mixture until it is heavily outnumbered: mixPigment(blue, yellow,
 * 0.5) reads as a deep green, and the colour only swings to yellow in the last
 * few percent of t. Real paint behaves exactly like this - a drop of phthalo blue
 * turns a pool of white distinctly blue - but if you want a perceptually even
 * ramp for a gradient, use makeRamp/mixPerceptual instead. This function is for
 * simulating paint, not for laying out even colour scales.
 *
 * Caveat, stated honestly: true pigment mixing is spectral. Doing this on three
 * RGB channels is an approximation and will not predict a specific paint brand's
 * behaviour. It is used here for plausibility, not colour matching.
 */
export function mixPigment(a, b, t) {
  // R = 0 sends K/S to infinity, so hold reflectance just off the floor.
  const EPS = 1e-4;
  const ks = (R) => {
    const r = R < EPS ? EPS : R > 1 ? 1 : R;
    return ((1 - r) * (1 - r)) / (2 * r);
  };
  const unks = (v) => {
    const r = 1 + v - Math.sqrt(v * v + 2 * v);
    return clamp01(r);
  };
  const mix = (x, y) => unks(ks(x) * (1 - t) + ks(y) * t);
  return { r: mix(a.r, b.r), g: mix(a.g, b.g), b: mix(a.b, b.b) };
}

// ---------------------------------------------------------------------------
// Palette construction and analysis
// ---------------------------------------------------------------------------

/**
 * Build a harmonically related palette around a base hue in OKLCh.
 * Because OKLCh lightness is perceptual, holding L constant across the family
 * genuinely produces swatches of equal visual weight - something HSL cannot do
 * (HSL yellow at L=50% is far brighter than HSL blue at L=50%).
 */
export function harmonise(baseHex, scheme = 'analogous', { count = 5, chromaShift = 0, lightnessSpread = 0.18 } = {}) {
  const base = hexToOklch(baseHex);
  const offsets = {
    analogous: [-30, -15, 0, 15, 30],
    complementary: [0, 180],
    split: [0, 150, 210],
    triadic: [0, 120, 240],
    tetradic: [0, 90, 180, 270],
    monochrome: [0, 0, 0, 0, 0],
  }[scheme] || [0];

  const out = [];
  for (let i = 0; i < count; i++) {
    const hueOff = offsets[i % offsets.length];
    const spread = count === 1 ? 0 : (i / (count - 1) - 0.5) * 2 * lightnessSpread;
    out.push(oklchToHex({
      L: Math.min(0.98, Math.max(0.04, base.L + spread)),
      C: Math.max(0, base.C + chromaShift),
      h: (base.h + hueOff + 360) % 360,
    }));
  }
  return out;
}

/** Relative luminance (WCAG definition) from linear-light components. */
export function luminance({ r, g, b }) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two hex colours. Returns 1..21. */
export function contrastRatio(hexA, hexB) {
  const la = luminance(hexToLinear(hexA));
  const lb = luminance(hexToLinear(hexB));
  const lo = Math.min(la, lb), hi = Math.max(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Extract a representative palette from a linear-light pixel buffer using
 * k-means in OKLab. Working in OKLab rather than RGB matters: RGB k-means
 * repeatedly returns muddy averages because equal RGB distances are not equal
 * perceptual distances. The site uses these swatches to tint each artwork's page.
 */
export function extractPalette(linearRGB, width, height, k = 6, { seedRng, samples = 20000, iterations = 12 } = {}) {
  const n = width * height;
  const step = Math.max(1, Math.floor(n / samples));
  const pts = [];
  for (let i = 0; i < n; i += step) {
    const o = i * 3;
    pts.push(linearToOklab({ r: linearRGB[o], g: linearRGB[o + 1], b: linearRGB[o + 2] }));
  }
  if (pts.length === 0) return [];

  // k-means++ seeding: picking centroids proportional to squared distance from
  // the nearest existing centroid avoids the classic failure where all k
  // centroids land inside the dominant background colour and the actual subject
  // gets no swatch at all.
  const rnd = seedRng || (() => 0.5);
  const cents = [pts[Math.floor(rnd() * pts.length)]];
  const d2 = (p, c) => (p.L - c.L) ** 2 + (p.a - c.a) ** 2 + (p.b - c.b) ** 2;
  while (cents.length < k) {
    let total = 0;
    const dists = pts.map((p) => {
      let best = Infinity;
      for (const c of cents) best = Math.min(best, d2(p, c));
      total += best;
      return best;
    });
    let target = rnd() * total;
    let idx = 0;
    for (let i = 0; i < dists.length; i++) { target -= dists[i]; if (target <= 0) { idx = i; break; } }
    cents.push(pts[idx]);
  }

  const assign = new Int32Array(pts.length);
  for (let it = 0; it < iterations; it++) {
    let moved = 0;
    for (let i = 0; i < pts.length; i++) {
      let best = 0, bestD = Infinity;
      for (let c = 0; c < cents.length; c++) {
        const d = d2(pts[i], cents[c]);
        if (d < bestD) { bestD = d; best = c; }
      }
      if (assign[i] !== best) { assign[i] = best; moved++; }
    }
    const sums = cents.map(() => ({ L: 0, a: 0, b: 0, n: 0 }));
    for (let i = 0; i < pts.length; i++) {
      const s = sums[assign[i]];
      s.L += pts[i].L; s.a += pts[i].a; s.b += pts[i].b; s.n++;
    }
    for (let c = 0; c < cents.length; c++) {
      if (sums[c].n > 0) cents[c] = { L: sums[c].L / sums[c].n, a: sums[c].a / sums[c].n, b: sums[c].b / sums[c].n };
    }
    if (moved === 0) break;
  }

  const counts = new Array(cents.length).fill(0);
  for (let i = 0; i < pts.length; i++) counts[assign[i]]++;

  return cents
    .map((c, i) => {
      const lch = oklabToOklch(c);
      return {
        hex: linearToHex(clampGamut(oklabToLinear(c))),
        weight: counts[i] / pts.length,
        lightness: Number(lch.L.toFixed(4)),
        chroma: Number(lch.C.toFixed(4)),
        hue: Number(lch.h.toFixed(2)),
      };
    })
    .sort((a, b) => b.weight - a.weight);
}
