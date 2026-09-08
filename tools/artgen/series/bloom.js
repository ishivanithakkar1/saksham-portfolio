/**
 * BLOOM - pigment meeting wet paper.
 *
 * The whole series turns on one observation: a wash is a record of its own
 * drying. Water carries pigment outward, the water stops, the pigment keeps
 * going for another half-millimetre and then has nowhere to go. What is left is
 * a hard bright line of accumulated colour - the tidemark - with a softer,
 * lighter, mottled body behind it. Get that one edge right and the rest of the
 * picture is believed.
 *
 * Construction, in the order a painter would work:
 *
 *   1. GROUND      paper: base tone, a slow warm/cool stain, and a felted
 *                  tooth - three grains mixed by a slow field, so the surface
 *                  is cloudy and unevenly open the way rag actually is. It is
 *                  kept and reused, so every later deposit granulates into the
 *                  same physical sheet.
 *   2. UNDERWASH   two or three enormous, almost colourless fields that set the
 *                  tonal architecture. Each one stops somewhere, with a swell
 *                  of pigment at the stop: a soft passage with no boundary
 *                  anywhere in it is an airbrush, not water.
 *   3. PANEL       the largest and quietest event, and the only one with a
 *                  straight side: a flat laid in one pass, three edges lost in
 *                  the paper and one cut against a bristle.
 *   4. BLOOMS      the structure. Soft bodies inside broken tidemarks, laid
 *                  down largest first so the small ones read as later, drier,
 *                  more concentrated marks on top. The one saturated note goes
 *                  in EARLY, so the washes that follow can cross it.
 *   5. DRAG        a half-dry brush pulled once across the sheet: the only mark
 *                  here that says which way a hand moved.
 *   6. BACKRUNS    cauliflowers: a second wetting pushing pigment back into a
 *                  drying wash, leaving a rim with no body behind it.
 *   7. INCIDENT    flicked spatter that lands as comets, runs, drips.
 *   8. ATMOSPHERE  a whisper of bleed, an S-curve, vignette, grain.
 *
 * Three things decide whether any of it convinces, and all three are about
 * VARIETY rather than about softness:
 *
 *   - No edge may be uniform. Rim width, rim strength and edge hardness all
 *     come off one field per mark, so a tidemark is a hairline in one place,
 *     ten times that where the pool settled, and absent altogether for a third
 *     of the way round.
 *   - No two marks may crenellate at the same wavelength. Scallop frequency is
 *     derived from the size of the puddle, so a big slow pool throws a few
 *     broad lobes and a flicked drop crenellates finely.
 *   - Nothing may be inert inside. Every wash granulates into the tooth, strands
 *     ghosts of its own earlier edges, and settles its heavier pigment low.
 *
 * Everything is deposited subtractively. Pigment is converted to a
 * Kubelka-Munk absorption/scattering ratio, blended there, and inverted back, so
 * two overlapping washes mix like paint rather than like light: the indigo over
 * the ochre goes green-black, not grey.
 *
 * All lengths are quoted in reference pixels on a notional 1000px short edge and
 * multiplied by ctx.S. All placement happens in a fixed reference rectangle and
 * is mapped onto the real canvas afterwards, so the composition is bit-identical
 * at any output size.
 */

import { hexToLinear } from '../lib/color.js';
import { poissonDisc, smoothstep, clamp, lerp } from '../lib/geom.js';

// ---------------------------------------------------------------------------
// meta
// ---------------------------------------------------------------------------

export const meta = {
  id: 'bloom',
  name: 'Bloom',
  statement:
    'A wash is a record of its own drying: the water stops, the pigment does not, ' +
    'and the line left behind is one no hand drew. I have been collecting those lines ' +
    'for years - off a wall after the rain, off the underside of a bowl, off paper I ' +
    'had given up on - and these are made only of them.',
  medium: 'Generative pigment on wet-formed cotton rag',
  defaultAspect: 0.75,

  // Seven colours per palette, in fixed roles. Two of them matter more than the
  // rest: [2] and [3] are a warm pigment and a cool one from opposite sides of
  // the wheel, and every deep passage in these paintings is those two crossing
  // in the paper rather than a dark pulled ready-made out of the tube.
  //   0 deepest   1 primary dark   2 primary mid   3 counter pigment
  //   4 accent (the one saturated passage)   5 pale   6 paper
  palettes: [
    {
      // Indigo silt with a sienna running through it.
      name: 'Silt Indigo',
      colors: ['#0c141d', '#1c3a52', '#456a80', '#7d4028', '#ad4a20', '#bcb199', '#eae4d6'],
    },
    {
      // Dry season. Umber and burnt earth, cooled once by a verdigris.
      name: 'Rust Tidemark',
      colors: ['#170f09', '#3d2314', '#7f4726', '#4d6f74', '#2d8279', '#c99456', '#f2e9d7'],
    },
    {
      // Standing water under leaves, and one cadmium note where the sun got in.
      name: 'Green Monsoon',
      colors: ['#0c1610', '#1c3325', '#3f5e3e', '#6d4823', '#b8790e', '#9ba37c', '#eae7d3'],
    },
    {
      // Cold light, nearly nothing on the sheet, one wound of alizarin.
      name: 'Ash and Alizarin',
      colors: ['#1d151f', '#3d3143', '#6d6270', '#7d6a56', '#9d2c3e', '#c6bfbf', '#f4efe8'],
    },
  ],
};

// ---------------------------------------------------------------------------
// Kubelka-Munk helpers, inlined for the hot loops
// ---------------------------------------------------------------------------

const KS_EPS = 1e-4;

/** Reflectance -> absorption/scattering ratio. Mixes linearly with concentration. */
function ks(R) {
  const r = R < KS_EPS ? KS_EPS : R > 1 ? 1 : R;
  return ((1 - r) * (1 - r)) / (2 * r);
}

/** K/S -> reflectance. */
function unks(v) {
  if (v <= 0) return 1;
  const r = 1 + v - Math.sqrt(v * v + 2 * v);
  return r < 0 ? 0 : r > 1 ? 1 : r;
}

function ksOfHex(hex) {
  const c = hexToLinear(hex);
  return [ks(c.r), ks(c.g), ks(c.b)];
}

/** Perceptually-ish blend of two pigments, done where pigments actually blend. */
function ksMix(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

const ss = smoothstep;

// ---------------------------------------------------------------------------
// Coarse field: evaluate a smooth function on a grid in reference pixels and
// interpolate. Washes are smooth by nature; sampling them per-pixel at 22
// megapixels is thirty seconds of noise evaluation for a result no eye can tell
// from the interpolation.
// ---------------------------------------------------------------------------

function coarseField(width, height, S, stepRef, fn) {
  const step = Math.max(1, stepRef * S);
  const gw = Math.max(2, Math.ceil(width / step) + 1);
  const gh = Math.max(2, Math.ceil(height / step) + 1);
  const data = new Float32Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) {
    const y = (gy * (gh > 1 ? height / (gh - 1) : 0));
    for (let gx = 0; gx < gw; gx++) {
      const x = gx * (gw > 1 ? width / (gw - 1) : 0);
      data[gy * gw + gx] = fn(x / width, y / height);
    }
  }
  const kx = (gw - 1) / width;
  const ky = (gh - 1) / height;
  return function sample(x, y) {
    let fx = x * kx, fy = y * ky;
    if (fx < 0) fx = 0; else if (fx > gw - 1) fx = gw - 1;
    if (fy < 0) fy = 0; else if (fy > gh - 1) fy = gh - 1;
    const x0 = fx | 0, y0 = fy | 0;
    const x1 = x0 + 1 < gw ? x0 + 1 : x0;
    const y1 = y0 + 1 < gh ? y0 + 1 : y0;
    const tx = fx - x0, ty = fy - y0;
    const a = data[y0 * gw + x0], b = data[y0 * gw + x1];
    const c = data[y1 * gw + x0], d = data[y1 * gw + x1];
    return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
  };
}

// ---------------------------------------------------------------------------
// Fast separable box blur (three passes ~ gaussian). O(pixels), independent of
// radius, so a large atmospheric bleed costs the same as a small one.
// ---------------------------------------------------------------------------

function boxPassH(src, dst, w, h, r) {
  const inv = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    const row = y * w * 3;
    let sr = 0, sg = 0, sb = 0;
    for (let k = -r; k <= r; k++) {
      const x = k < 0 ? 0 : k >= w ? w - 1 : k;
      const i = row + x * 3;
      sr += src[i]; sg += src[i + 1]; sb += src[i + 2];
    }
    for (let x = 0; x < w; x++) {
      const o = row + x * 3;
      dst[o] = sr * inv; dst[o + 1] = sg * inv; dst[o + 2] = sb * inv;
      const xo = x - r, xi = x + r + 1;
      const ai = row + (xo < 0 ? 0 : xo) * 3;
      const bi = row + (xi >= w ? w - 1 : xi) * 3;
      sr += src[bi] - src[ai];
      sg += src[bi + 1] - src[ai + 1];
      sb += src[bi + 2] - src[ai + 2];
    }
  }
}

function boxPassV(src, dst, w, h, r) {
  const inv = 1 / (2 * r + 1);
  for (let x = 0; x < w; x++) {
    let sr = 0, sg = 0, sb = 0;
    for (let k = -r; k <= r; k++) {
      const y = k < 0 ? 0 : k >= h ? h - 1 : k;
      const i = (y * w + x) * 3;
      sr += src[i]; sg += src[i + 1]; sb += src[i + 2];
    }
    for (let y = 0; y < h; y++) {
      const o = (y * w + x) * 3;
      dst[o] = sr * inv; dst[o + 1] = sg * inv; dst[o + 2] = sb * inv;
      const yo = y - r, yi = y + r + 1;
      const ai = ((yo < 0 ? 0 : yo) * w + x) * 3;
      const bi = ((yi >= h ? h - 1 : yi) * w + x) * 3;
      sr += src[bi] - src[ai];
      sg += src[bi + 1] - src[ai + 1];
      sb += src[bi + 2] - src[ai + 2];
    }
  }
}

/**
 * In-place approximate Gaussian, `passes` box iterations each way. One scratch
 * buffer only - at 22 megapixels each full-size Float32 copy is a quarter of a
 * gigabyte, and holding an original plus a blurred copy plus scratch just to
 * blend 30% of one into the other is not worth 500MB.
 */
function fastBlur(buf, w, h, sigma, passes = 3) {
  const r = Math.max(1, Math.round(sigma * (passes >= 3 ? 1.09 : 1.5)));
  const tmp = new Float32Array(buf.length);
  for (let i = 0; i < passes; i++) {
    boxPassH(buf, tmp, w, h, r);
    boxPassV(tmp, buf, w, h, r);
  }
}

// ---------------------------------------------------------------------------
// Compositions. Four works, four different weather systems.
// ---------------------------------------------------------------------------

const VARIANTS = [
  {
    // Confluence: a heavy wet mass entering from the left edge and stopping
    // two-thirds across; one satellite pool low; the top-right quarter bare.
    name: 'confluence',
    attractors: [
      { x: 0.12, y: 0.52, sx: 0.34, sy: 0.30, rot: 0.25, w: 1.0 },
      { x: 0.58, y: 0.76, sx: 0.15, sy: 0.11, rot: -0.2, w: 0.72 },
      { x: 0.44, y: 0.30, sx: 0.09, sy: 0.08, rot: 0.0, w: 0.34, bw: 0.62 },
    ],
    bigCount: 3, bigR: [155, 245],
    spacing: 78, gamma: 1.9,
    medFrac: 0.34, medR: [72, 160], smallR: [9, 30],
    backruns: 4, spatterCount: 30, grav: 0.42, weight: 1.0, accentAt: 0, spotAt: 2, drips: 1,
    shore: { px: 0.615, py: 0.5, angle: 0.055, thick: 150, fade: 195, amp: 52,
             freq: 0.62, bfreq: 0.85, dfreq: 0.42, soft: 2.0, rimW: 5.5, mf: 2.2,
             rimAmp: 0.33, bodyAmp: 0.020, breakBase: -0.05, breakVar: 0.85,
             efreq: 0.34, lost: 26, jit: 3.2 },
    shoreScale: 0.26,
    washTilt: 0.35, exposure: -0.10,
    // A tall quiet wash holding the right third, its straight left edge cut
    // against nothing at all - the side the brush was drawn down.
    panel: { fx: 1.12, fy: 0.42, hw: 420, hh: 900, rot: 0.030, hardSide: 0, bodyAmp: 0.0058, pig: "mid" },
    drags: [
      { fx: 0.30, fy: 0.885, ang: -0.06, len: 300, wid: 34, pig: "dark", amp: 0.34 },
      { fx: 0.60, fy: 0.205, ang: 2.72, len: 190, wid: 20, pig: "counter", amp: 0.26 },
    ],
  },
  {
    // Tidemark: a wide shallow band of standing water across the lower third,
    // running off both edges. Almost everything above it is paper.
    name: 'tidemark',
    attractors: [
      { x: 0.50, y: 0.735, sx: 0.62, sy: 0.135, rot: -0.05, w: 1.0 },
      { x: 0.74, y: 0.30, sx: 0.11, sy: 0.10, rot: 0.2, w: 0.58 },
    ],
    bigCount: 3, bigR: [165, 260],
    spacing: 74, gamma: 2.0,
    medFrac: 0.32, medR: [66, 150], smallR: [8, 27],
    backruns: 3, spatterCount: 36, grav: 0.60, weight: 1.05, accentAt: 0, spotAt: 1, drips: 1,
    shore: { px: 0.5, py: 0.585, angle: -Math.PI / 2 + 0.030, thick: 265, fade: 275, amp: 40,
             freq: 0.50, bfreq: 0.72, dfreq: 0.38, soft: 2.2, rimW: 6.5, mf: 2.0,
             rimAmp: 0.30, bodyAmp: 0.042, breakBase: 0.06, breakVar: 0.80,
             efreq: 0.28, lost: 30, jit: 3.6 },
    shoreScale: 1.0,
    washTilt: -0.25, exposure: -0.06,
    panel: { fx: 0.42, fy: 1.10, hw: 900, hh: 340, rot: -0.014, hardSide: 2, bodyAmp: 0.0062, pig: "counter" },
    drags: [
      { fx: 0.66, fy: 0.155, ang: 0.10, len: 260, wid: 26, pig: "counter", amp: 0.30 },
      { fx: 0.22, fy: 0.50, ang: -0.34, len: 175, wid: 17, pig: "dark", amp: 0.24 },
    ],
  },
  {
    // Descent: a column entering from the top edge and running down the sheet,
    // pooling at the foot. Vertical, and open on the left.
    name: 'descent',
    attractors: [
      { x: 0.745, y: 0.075, sx: 0.175, sy: 0.125, rot: 0, w: 0.88, bw: 0.68 },
      { x: 0.560, y: 0.395, sx: 0.140, sy: 0.255, rot: 0.42, w: 1.0, bw: 1.20 },
      { x: 0.250, y: 0.855, sx: 0.150, sy: 0.100, rot: -0.15, w: 0.70, bw: 0.60 },
    ],
    bigCount: 3, bigR: [130, 215],
    spacing: 70, gamma: 1.7, glazeScale: 0.55,
    medFrac: 0.32, medR: [60, 136], smallR: [8, 26],
    backruns: 3, spatterCount: 44, grav: 0.9, weight: 1.0, accentAt: 1, spotAt: 1, drips: 3,
    shore: { px: 0.505, py: 0.47, angle: 2.42, thick: 215, fade: 235, amp: 66,
             freq: 0.80, bfreq: 0.95, dfreq: 0.5, soft: 2.0, rimW: 5.0, mf: 2.4,
             rimAmp: 0.25, bodyAmp: 0.046, breakBase: -0.08, breakVar: 0.88,
             efreq: 0.40, lost: 24, jit: 3.0 },
    shoreScale: 0.30,
    washTilt: 0.5, exposure: -0.12,
    panel: { fx: -0.02, fy: 0.58, hw: 420, hh: 1000, rot: -0.028, hardSide: 1, bodyAmp: 0.030, pig: "mid" },
    drags: [
      { fx: 0.245, fy: 0.30, ang: 1.52, len: 330, wid: 30, pig: "dark", amp: 0.36 },
      { fx: 0.70, fy: 0.90, ang: -0.20, len: 210, wid: 22, pig: "counter", amp: 0.26 },
    ],
  },
  {
    // Cold: a single pale field high-right leaving the sheet, and one small
    // violent concentration alone in the lower left. Mostly empty.
    name: 'cold',
    // One mass that owns the sheet, low and left of centre; a much smaller
    // satellite pulling away from it; a single dense incident high right with
    // nothing around it at all. Two circles of the same size on a diagonal is
    // spacing; this is a hierarchy.
    attractors: [
      { x: 0.315, y: 0.635, sx: 0.255, sy: 0.215, rot: -0.22, w: 1.0, bw: 1.0 },
      { x: 0.545, y: 0.845, sx: 0.085, sy: 0.060, rot: 0.28, w: 0.52, bw: 0.46 },
      { x: 0.735, y: 0.245, sx: 0.062, sy: 0.055, rot: 0.1, w: 0.44, bw: 0.30 },
    ],
    bigCount: 3, bigR: [215, 300],
    spacing: 62, gamma: 2.6, spotScale: 1.35, glazeScale: 0.36, glazeAmp: 2.0, glazeMix: 0.60, glazeDeep: 0.20,
    medFrac: 0.26, medR: [34, 96], smallR: [6, 20],
    backruns: 3, spatterCount: 26, grav: 0.3, weight: 1.5, accentAt: 0, spotAt: 2, drips: 1,
    shore: { px: 0.5, py: 0.315, angle: Math.PI / 2 - 0.022, thick: 175, fade: 215, amp: 58,
             freq: 0.62, bfreq: 0.7, dfreq: 0.35, soft: 2.4, rimW: 7.0, mf: 1.8,
             rimAmp: 0.24, bodyAmp: 0.017, breakBase: -0.02, breakVar: 0.78,
             efreq: 0.30, lost: 32, jit: 4.0 },
    shoreScale: 0.22,
    washTilt: 0.15, exposure: -0.02,
    panel: { fx: 0.46, fy: -0.10, hw: 900, hh: 460, rot: 0.062, hardSide: 3, bodyAmp: 0.013, pig: "mid" },
    drags: [
      { fx: 0.235, fy: 0.335, ang: 0.28, len: 260, wid: 27, pig: "dark", amp: 0.32 },
      { fx: 0.60, fy: 0.72, ang: 1.34, len: 155, wid: 16, pig: "counter", amp: 0.22 },
    ],
  },
];

/** Anisotropic, rotated gaussian density from the attractor list. */
function makeDensity(cfg) {
  const A = cfg.attractors.map((a) => ({
    ...a, ca: Math.cos(a.rot), sa: Math.sin(a.rot),
  }));
  return (nx, ny) => {
    let best = 0;
    for (const a of A) {
      const dx = nx - a.x, dy = ny - a.y;
      const rx = (dx * a.ca + dy * a.sa) / a.sx;
      const ry = (-dx * a.sa + dy * a.ca) / a.sy;
      const v = a.w * Math.exp(-(rx * rx + ry * ry) * 0.9);
      if (v > best) best = v;
    }
    return best > 1 ? 1 : best;
  };
}

// ---------------------------------------------------------------------------
// The bloom: a soft body inside a hard, pigment-loaded rim.
// ---------------------------------------------------------------------------

function paintBloom(surface, ctx, b, tooth) {
  const d = surface.data;
  const W = surface.width, H = surface.height;
  const S = ctx.S;
  const n2 = ctx.noise.noise2;

  const R = b.r;
  const ax = R * b.ax, ay = R * b.ay;
  const Rm = R * Math.sqrt(b.ax * b.ay);
  const ca = Math.cos(b.rot), sa = Math.sin(b.rot);
  const minA = Math.min(b.ax, b.ay);
  const grow = 1 + (b.warp * 1.45 + b.lobe) / minA + b.lostSoft + 0.04;
  const reachX = Math.abs(ax * ca) + Math.abs(ay * sa);
  const reachY = Math.abs(ax * sa) + Math.abs(ay * ca);

  const x0 = Math.max(0, Math.floor(b.cx - reachX * grow));
  const x1 = Math.min(W - 1, Math.ceil(b.cx + reachX * grow));
  const y0 = Math.max(0, Math.floor(b.cy - reachY * grow));
  const y1 = Math.min(H - 1, Math.ceil(b.cy + reachY * grow));
  if (x1 < x0 || y1 < y0) return;

  const invR = 1 / R, iax = 1 / b.ax, iay = 1 / b.ay;
  const aaHard = Math.max(0.7, b.soft * S);
  const lost = b.lostSoft * Rm;
  const rimW = Math.max(0.9, b.rimW * S);
  const cull = grow;
  const dcx = Math.cos(b.dir), dcy = Math.sin(b.dir);

  const f1 = b.wf, f2 = b.wf * 2.63, f3 = b.wf * 6.1;
  const ox = b.ox, oy = b.oy;
  const mf = b.mf, mox = b.mox, moy = b.moy;

  for (let y = y0; y <= y1; y++) {
    const dy = y + 0.5 - b.cy;
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - b.cx;
      // Two coordinate systems, and keeping them apart matters. (gx, gy) is
      // ISOTROPIC - plain distance from the centre in units of the radius - and
      // every noise field is sampled there, so the paper's texture is the same
      // shape whichever way a bloom happens to be stretched. (rx, ry) is the
      // squashed frame in which the boundary is the unit circle. Sampling the
      // warp in the squashed frame instead is what turns a long drip into a
      // row of spikes: the same noise wavelength, six times finer across.
      const gx = (dx * ca + dy * sa) * invR;
      const gy = (-dx * sa + dy * ca) * invR;
      const rx = gx * iax, ry = gy * iay;
      const r0sq = rx * rx + ry * ry;
      if (r0sq > cull * cull) continue;

      const w1x = n2(gx * f1 + ox, gy * f1 + oy);
      const w1y = n2(gx * f1 + ox + 41.3, gy * f1 + oy - 27.9);
      const w2x = n2(gx * f2 + ox * 1.7, gy * f2 + oy * 1.7);
      const w2y = n2(gx * f2 + ox * 1.7 + 13.1, gy * f2 + oy * 1.7 + 8.4);
      const ux = rx + b.warp * (w1x + 0.44 * w2x) * iax;
      const uy = ry + b.warp * (w1y + 0.44 * w2y) * iay;

      let rr = Math.sqrt(ux * ux + uy * uy);
      // Fine lobing only where it can be seen: right at the boundary. Its
      // wavelength is set in makeBloom from the size of the puddle - a big slow
      // pool throws a few broad scallops, a small fast one crenellates tightly -
      // because one fixed wavelength on every mass is the fastest way to tell a
      // viewer that a rule made this and not a hand.
      if (rr > 0.68 && rr < 1.36) {
        rr += b.lobe * (n2(gx * f3 + ox * 3.1, gy * f3 + oy * 3.1)
                      + 0.42 * n2(gx * f3 * 2.7 + oy * 2.2, gy * f3 * 2.7 - ox * 1.6));
      }

      const u = (1 - rr) * Rm;
      if (u < -aaHard - lost) continue;

      // ONE field governs the whole character of this stretch of edge.
      //
      // A wash does not dry evenly round its perimeter. On the side the water
      // ran to, it stands longest, dries last and leaves a hard line with all
      // the pigment in it. On the opposite side the water was already thin, so
      // it feathers away into the paper and there is no line at all - the "lost
      // edge" a painter spends years learning to leave alone. Driving edge
      // hardness, rim strength and body density from the same field is what
      // stops these reading as ink blots: a blot has one edge all the way round.
      // Two long wavelengths, not one, and both well under a cycle per radius,
      // so the perimeter is divided into a few LONG stretches rather than
      // flickering on and off. Where this goes negative there is no line at all,
      // and it must go negative over a third of the way round or the mark reads
      // as a shape somebody outlined.
      let em = b.rimBase
        + b.rimVar * n2(gx * 0.62 + b.rox, gy * 0.62 + b.roy)
        + b.rimVar * 0.52 * n2(gx * 1.55 + b.rox * 1.7, gy * 1.55 + b.roy * 1.7)
        + b.grav * gy
        + b.dirAmt * (gx * dcx + gy * dcy);
      const hs = em <= 0 ? 0 : em >= 1 ? 1 : em * em * (3 - 2 * em);

      const aaL = aaHard + (1 - hs) * lost;
      if (u < -aaL) continue;
      const cov = u >= aaL ? 1 : ss((u + aaL) / (2 * aaL));
      if (cov <= 0.002) continue;

      const p = y * W + x;
      const th = tooth[p];

      // A tidemark is not a stroke of constant width. It is 4px of line where
      // the water only just stopped and 40px of piled sediment in the low corner
      // where the pool stood for a minute after the rest had gone. Width and
      // strength come off the same field, so the heavy arc and the lost arc are
      // one continuous event round the edge.
      const wob = 0.5 + 0.5 * n2(gx * 1.15 + b.wox, gy * 1.15 + b.woy);
      const rimWl = rimW * (0.16 + 2.15 * hs * hs + 0.8 * wob * hs);
      const ru = u < 0 ? 0 : u;
      const q = ru / rimWl;
      const rimShape = q > 3 ? 0 : Math.exp(-q * q);
      const rim = b.rimAmp * rimShape * hs * hs * hs * (0.55 + 0.85 * wob);

      const m1 = n2(gx * mf + mox, gy * mf + moy);
      const m2 = n2(gx * mf * 0.36 + moy, gy * mf * 0.36 + mox);
      const mott = 0.46 + 0.30 * (0.5 + 0.5 * m1) + 0.34 * (0.5 + 0.5 * m2);

      // INSIDE. The commonest failure of a painted wash is that nothing happens
      // between its rim and its middle. Three things happen in a real one:
      //
      //  - granulation. Heavy pigment falls out of suspension and settles into
      //    the pits of the paper, so the tooth is not a texture laid over the
      //    colour, it is where the colour IS. The effect is strongest where the
      //    water stood deepest, which is why it comes in slow cloudy patches.
      //  - ghost edges. The pool retreats in stages; each pause leaves a fainter
      //    version of the tidemark stranded inside the final one.
      //  - settling by weight. The dense pigment of a two-colour mix creeps to
      //    the low side of the pool and the light one stays up, so the bottom of
      //    a wash is a different colour from its top.
      const cloud = 0.5 + 0.5 * n2(gx * 0.5 + b.cox, gy * 0.5 + b.coy);
      let gv = b.gran1 * (th - 0.5) * (0.25 + 1.30 * cloud) * (0.45 + 0.75 * (1 - rr));
      const gran = 1 + (gv < -0.5 ? -0.5 : gv > 0.7 ? 0.7 : gv);

      // A ghost edge is a WEAKER, WIDER, MORE BROKEN version of the outer
      // tidemark - the pool paused there for a few seconds, not a minute. Made
      // too narrow or too continuous it stops being a stranded edge and becomes
      // a wire drawn round the inside of the shape, which is worse than nothing.
      let ghost = 0;
      if (b.ghostAmp > 0 && rr < 1.0) {
        const g1 = 0.5 + 0.5 * n2(gx * 0.55 + b.gox, gy * 0.55 + b.goy);
        const g2 = 0.5 + 0.5 * n2(gx * 1.25 + b.goy, gy * 1.25 - b.gox);
        const gate = g1 * g1 * (0.35 + 0.85 * g2);
        if (gate > 0.10) {
          const gw = b.ghostW / Rm;
          const wander = 0.10 * n2(gx * 0.9 + b.gox * 1.4, gy * 0.9 + b.goy * 1.4);
          const e1 = (rr - b.ghostR - wander) / gw;
          if (e1 > -3 && e1 < 3) ghost = b.ghostAmp * Math.exp(-e1 * e1) * (gate - 0.10);
          const e2 = (rr - b.ghostR2 + wander) / (gw * 1.9);
          if (e2 > -3 && e2 < 3) {
            ghost += b.ghostAmp * 0.45 * Math.exp(-e2 * e2) * Math.max(0, 0.85 - gate);
          }
        }
      }

      // Pigment migrates outward as the pool shrinks: the middle is always the
      // thinnest part of a wash.
      const outward = 0.52 + 0.48 * ss(rr * 1.28);
      let body = b.bodyAmp * mott * outward * gran * (0.40 + 0.60 * hs);

      const rimT = rim + ghost;
      let conc = cov * (body + rimT);
      if (conc <= 0.0006) continue;
      if (conc > 0.985) conc = 0.985;

      // The ghost carries mostly the body pigment with only a trace of the rim's
      // concentrate: it is the same wash, briefly stalled, not a second darker
      // colour laid inside the first.
      const wRim = (rim + 0.30 * ghost) / (rimT + body + 1e-5);
      let k0 = b.ksBody[0] + (b.ksRim[0] - b.ksBody[0]) * wRim;
      let k1 = b.ksBody[1] + (b.ksRim[1] - b.ksBody[1]) * wRim;
      let k2 = b.ksBody[2] + (b.ksRim[2] - b.ksBody[2]) * wRim;

      if (b.pool > 0) {
        let pt = b.pool * (0.35 + 0.75 * gy + 0.5 * (cloud - 0.5)) * (1 - 0.55 * rr);
        if (pt > 0) {
          if (pt > 0.9) pt = 0.9;
          k0 += (b.ksPool[0] - k0) * pt;
          k1 += (b.ksPool[1] - k1) * pt;
          k2 += (b.ksPool[2] - k2) * pt;
        }
      }

      // Lifting. Fresh water dropped into a wash that has begun to set pushes
      // pigment outward off the paper it already stained; the middle goes pale
      // and everything it displaced piles up at the new edge. Modelled as a
      // reduction of the absorption already on the sheet, which is the one thing
      // a purely additive glaze model can never do.
      const liftF = b.lift > 0
        ? 1 - b.lift * cov * (1 - rimShape) * (0.5 + 0.5 * mott)
        : 1;

      const i = p * 3;
      const ic = 1 - conc;
      d[i] = unks(ks(d[i]) * liftF * ic + k0 * conc);
      d[i + 1] = unks(ks(d[i + 1]) * liftF * ic + k1 * conc);
      d[i + 2] = unks(ks(d[i + 2]) * liftF * ic + k2 * conc);
    }
  }
}

// ---------------------------------------------------------------------------
// The shore: the straight-ish edge of a flat wash.
//
// Everything else here is round, and a picture made only of round things has
// nothing in it for the eye to measure against. A wash laid with a loaded brush
// and left to stand has one long, nearly straight boundary where the water
// stopped - against a strip of tape, against the lip of the board, against
// nothing at all - and that single line does more for the architecture of the
// sheet than another twenty blooms would. It carries the heaviest tidemark in
// the painting, and like every other edge here it is present only in places.
//
// The wobble along the line and the breaks in its tidemark depend on distance
// ALONG the line and nothing else, so both are precomputed into 1D tables and
// the per-pixel cost is a dot product and two lookups.
// ---------------------------------------------------------------------------

function paintShore(surface, ctx, sh, tooth) {
  const d = surface.data;
  const W = surface.width, H = surface.height, S = ctx.S;
  const n2 = ctx.noise.noise2;

  const nx = Math.cos(sh.angle), ny = Math.sin(sh.angle);
  const tx = -ny, ty = nx;
  const cx0 = W * 0.5, cy0 = H * 0.5;
  const diag = Math.hypot(W, H) * 1.05;

  const N = 2048, last = N - 1;
  const wob = new Float32Array(N), brk = new Float32Array(N);
  const dep = new Float32Array(N), env = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const u = ((i / last) - 0.5) * (diag / (1000 * S));
    wob[i] = (n2(u * sh.freq + sh.o1, sh.o2) * 0.74
            + n2(u * sh.freq * 2.9 + sh.o2, sh.o1) * 0.26) * sh.amp * S;
    brk[i] = sh.breakBase + sh.breakVar * (
      n2(u * sh.bfreq + sh.o3, sh.o1 * 0.37) * 0.7
      + n2(u * sh.bfreq * 2.3 + sh.o1, sh.o3) * 0.3);
    dep[i] = sh.thick * S * (0.42 + 0.95 * (0.5 + 0.5 * n2(u * sh.dfreq + sh.o2, sh.o3)));
    // The brush did not carry water the whole way across. Where it ran out,
    // the wash and its tidemark simply are not there - which is the difference
    // between a wash edge and a printed bar.
    const e = 0.52 + 1.35 * n2(u * sh.efreq + sh.o1 * 0.7, sh.o2 * 1.3);
    env[i] = e <= 0 ? 0 : e >= 1 ? 1 : e * e * (3 - 2 * e);
  }

  const aa = Math.max(0.7, sh.soft * S);
  const rimW = Math.max(0.9, sh.rimW * S);
  const invRimW = 1 / rimW;
  const fade = sh.fade * S;
  const kt = last / diag;
  const cOff = (sh.px * W - cx0) * nx + (sh.py * H - cy0) * ny;

  for (let y = 0; y < H; y++) {
    const py = y + 0.5 - cy0;
    for (let x = 0; x < W; x++) {
      const px = x + 0.5 - cx0;
      let ti = ((px * tx + py * ty) * kt + last * 0.5);
      ti = ti < 0 ? 0 : ti > last ? last : ti;
      const i0 = ti | 0, i1 = i0 < last ? i0 + 1 : last, ft = ti - i0;

      const sd = px * nx + py * ny - cOff - (wob[i0] + (wob[i1] - wob[i0]) * ft);
      if (sd > aa + sh.lost * S) continue;
      const k = -sd;                       // depth into the wash
      const thick = dep[i0] + (dep[i1] - dep[i0]) * ft;
      if (k > thick + fade) continue;

      const ev = env[i0] + (env[i1] - env[i0]) * ft;
      if (ev <= 0.004) continue;
      const br0 = brk[i0] + (brk[i1] - brk[i0]) * ft;
      const hs = br0 <= 0 ? 0 : br0 >= 1 ? 1 : br0 * br0 * (3 - 2 * br0);

      const back = 1 - ss((k - thick) / fade);
      if (back <= 0.002) continue;

      const p = y * W + x;
      const th = tooth[p];
      const ux = px / (900 * S) * sh.mf, uy = py / (900 * S) * sh.mf;
      const mott = 0.34 + 0.52 * (0.5 + 0.5 * n2(ux, uy + sh.o1))
                        + 0.42 * (0.5 + 0.5 * n2(ux * 0.31 + sh.o2, uy * 0.31));

      // A tidemark is made of the pigment the wash was carrying. Where the
      // wash was thin the line is faint; a strong line over no wash at all is
      // the tell that gave this away as a drawn stroke rather than a dried one.
      // The same quantity governs how hard the edge is allowed to be, because a
      // wash with nothing in it cannot leave a crisp boundary either - and a
      // crisp boundary with no line on it is just cut paper.
      const load = (0.30 + 0.70 * mott) * ss(thick / (150 * S));
      const hl = hs * load * ev;

      const aaL = aa + (1 - hl) * sh.lost * S;
      const cov = sd <= -aaL ? 1 : ss((aaL - sd) / (2 * aaL));

      // Fibre. Cotton rag does not have a smooth border, so neither does
      // anything that dries against it - the edge is ragged at the scale of the
      // paper, which is the last thing separating this from a vector shape.
      let kk = k;
      if (k < rimW * 3.5 + aa) {
        const jf = 21 / (1000 * S);
        kk = k + n2(px * jf + sh.o3, py * jf + sh.o1) * sh.jit * S;
        if (kk < 0) kk = 0;
      }
      const q = kk * invRimW;
      const rim = sh.rimAmp * Math.exp(-q * q) * hl * hs;

      const body = sh.bodyAmp * back * mott * ev * (0.78 + 0.44 * th) * (0.5 + 0.5 * hs);

      let conc = cov * (body + rim);
      if (conc <= 0.0006) continue;
      if (conc > 0.985) conc = 0.985;

      const wRim = rim / (rim + body + 1e-5);
      const k0 = sh.ksBody[0] + (sh.ksRim[0] - sh.ksBody[0]) * wRim;
      const k1 = sh.ksBody[1] + (sh.ksRim[1] - sh.ksBody[1]) * wRim;
      const k2 = sh.ksBody[2] + (sh.ksRim[2] - sh.ksBody[2]) * wRim;

      const i = p * 3, ic = 1 - conc;
      d[i] = unks(ks(d[i]) * ic + k0 * conc);
      d[i + 1] = unks(ks(d[i + 1]) * ic + k1 * conc);
      d[i + 2] = unks(ks(d[i + 2]) * ic + k2 * conc);
    }
  }
}


// ---------------------------------------------------------------------------
// The panel: a large, flat, quiet wash with one edge that a bristle made.
//
// A sheet made only of puddles has only one size of event on it, and the eye
// exhausts it in seconds. What is missing is the biggest register of all: a
// broad area of almost nothing, laid in one loaded pass, that occupies a third
// of the paper and does not compete for attention. Its whole value is in a
// single boundary - the side where the brush started, which is straight because
// the bristles were, and where the wash stood long enough to leave a tidemark.
// The other three sides are lost: the pass ran out of water and the colour
// walks off into the paper with no line at all.
//
// Sides are treated independently, so the mark is not a rectangle - it is one
// straight edge with three feathered ones hanging off it.
// ---------------------------------------------------------------------------

function paintPanel(surface, ctx, pn, tooth) {
  const d = surface.data;
  const W = surface.width, H = surface.height, S = ctx.S;
  const n2 = ctx.noise.noise2;

  const ca = Math.cos(pn.rot), sa = Math.sin(pn.rot);
  const hw = pn.hw * S, hh = pn.hh * S;
  const sides = pn.sides;
  let maxLost = 0;
  for (const s of sides) maxLost = Math.max(maxLost, s.lost * S + s.wob * S);
  const ex = Math.abs(hw * ca) + Math.abs(hh * sa) + maxLost + 4 * S;
  const ey = Math.abs(hw * sa) + Math.abs(hh * ca) + maxLost + 4 * S;
  const x0 = Math.max(0, Math.floor(pn.cx - ex));
  const x1 = Math.min(W - 1, Math.ceil(pn.cx + ex));
  const y0 = Math.max(0, Math.floor(pn.cy - ey));
  const y1 = Math.min(H - 1, Math.ceil(pn.cy + ey));
  if (x1 < x0 || y1 < y0) return;

  const inv = 1 / (900 * S);

  for (let y = y0; y <= y1; y++) {
    const py = y + 0.5 - pn.cy;
    for (let x = x0; x <= x1; x++) {
      const px = x + 0.5 - pn.cx;
      const lx = px * ca + py * sa;
      const ly = -px * sa + py * ca;

      // Depth inside each of the four boundaries, each wandering on its own
      // slow wobble, so nothing here is actually ruled.
      let cov = 1, rim = 0;
      for (let k = 0; k < 4; k++) {
        const sd = sides[k];
        const along = (k < 2 ? ly : lx) * inv;
        const base = k < 2 ? (k === 0 ? hw + lx : hw - lx) : (k === 2 ? hh + ly : hh - ly);
        const wob = n2(along * sd.wf + sd.o1, sd.o2) * sd.wob * S
                  + n2(along * sd.wf * 2.7 + sd.o2, sd.o1) * sd.wob * 0.34 * S;
        const dep = base + wob;

        // The straight side is straight because a bristle was, but it is not
        // uniformly hard: over the stretches where the wash stood, it is a
        // knife-edge with a tidemark on it; where the brush had already begun
        // to starve, the same edge simply feathers away. Hardness, tidemark
        // strength and the width of the line are one quantity, so the hard part
        // and the lost part are the same event and not two decisions.
        let g = 1;
        if (sd.rimAmp > 0) {
          const gate0 = 0.44 + 0.70 * n2(along * sd.gf + sd.o3, sd.o1 * 0.6)
                      + 0.30 * n2(along * sd.gf * 2.4 + sd.o1, sd.o2 * 0.5);
          g = gate0 <= 0 ? 0 : gate0 >= 1 ? 1 : gate0 * gate0 * (3 - 2 * gate0);
        }
        const soft = Math.max(0.8, sd.lost * S * (1 + sd.slack * (1 - g) * (1 - g)));
        if (dep < -soft) { cov = 0; break; }
        const c = dep >= soft ? 1 : ss((dep + soft) / (2 * soft));
        cov *= c;
        if (sd.rimAmp > 0 && g > 0.02) {
          const rw = Math.max(0.9, sd.rimW * S) * (0.30 + 2.6 * g * g);
          const dd = dep < 0 ? 0 : dep;
          const q = dd / rw;
          if (q < 3) rim += sd.rimAmp * Math.exp(-q * q) * g * g * g;
        }
      }
      if (cov <= 0.004) continue;

      // The pass ran out. Over some stretches of its length the panel simply is
      // not there, which is the difference between a wash and a fill.
      {
        const a = lx * inv, b2 = ly * inv;
        const e0 = 0.74 + 0.82 * n2(a * pn.ef + pn.o2, b2 * pn.ef * 0.72 - pn.o1)
                 + 0.24 * n2(a * pn.ef * 2.4 - pn.o1, b2 * pn.ef * 2.4 + pn.o2);
        cov *= e0 <= 0 ? 0 : e0 >= 1 ? 1 : e0 * e0 * (3 - 2 * e0);
        if (cov <= 0.004) continue;
      }

      const p = y * W + x;
      const th = tooth[p];
      const ux = px * inv, uy = py * inv;
      const cl = 0.5 + 0.5 * n2(ux * pn.cf + pn.o1, uy * pn.cf + pn.o2);
      const cl2 = 0.5 + 0.5 * n2(ux * pn.cf * 2.6 + pn.o2, uy * pn.cf * 2.6 - pn.o1);
      const mott = 0.55 + 0.62 * cl + 0.30 * cl2;
      const gran = 1 + pn.gran * (th - 0.5) * (0.4 + 1.4 * cl);
      // Weather inside the flat. A loaded pass is never even: the sheet was
      // wetter here than there, and where it was wetter the pigment spread
      // thinner. Without this the panel is a fill with a nice edge on it.
      const w1 = 0.5 + 0.5 * n2(ux * pn.wf1 - pn.o2, uy * pn.wf1 * 0.7 + pn.o1);
      const w2 = 0.5 + 0.5 * n2(ux * pn.wf1 * 3.1 + pn.o1, uy * pn.wf1 * 3.1 + pn.o2);
      const weather = 0.30 + 1.25 * w1 * (0.55 + 0.55 * w2);

      const body = pn.bodyAmp * cov * mott * gran * weather;
      // A tidemark is made of the pigment the wash was carrying. Where this
      // pass laid almost nothing there is nothing to pile up, and a strong line
      // over bare paper is a drawn line, not a dried one.
      const rc = rim * cov * ss(body / (pn.bodyAmp * 0.62));
      let conc = body + rc;
      if (conc <= 0.0006) continue;
      if (conc > 0.985) conc = 0.985;

      const wRim = rc / (conc + 1e-5);
      const k0 = pn.ksBody[0] + (pn.ksRim[0] - pn.ksBody[0]) * wRim;
      const k1 = pn.ksBody[1] + (pn.ksRim[1] - pn.ksBody[1]) * wRim;
      const k2 = pn.ksBody[2] + (pn.ksRim[2] - pn.ksBody[2]) * wRim;

      const i = p * 3, ic = 1 - conc;
      d[i] = unks(ks(d[i]) * ic + k0 * conc);
      d[i + 1] = unks(ks(d[i + 1]) * ic + k1 * conc);
      d[i + 2] = unks(ks(d[i + 2]) * ic + k2 * conc);
    }
  }
}

// ---------------------------------------------------------------------------
// The drag: a half-dry brush pulled across the sheet.
//
// This is the one mark in the series that is unambiguously made by a hand. It
// has a direction - you can see which way the arm moved, because the brush is
// loaded at the heel and starving by the tip. It has a straight side, because
// the bristles were clamped in a straight ferrule, and a ragged one where they
// splayed. And it skips: once the brush is dry, pigment only reaches the tops
// of the tooth and the pits stay bare, which is a texture no amount of noise
// over a gradient will imitate, because it is the paper making it and not the
// mark.
// ---------------------------------------------------------------------------

function paintDrag(surface, ctx, dg, tooth) {
  const d = surface.data;
  const W = surface.width, H = surface.height, S = ctx.S;
  const n2 = ctx.noise.noise2;

  const ca = Math.cos(dg.ang), sa = Math.sin(dg.ang);
  const L = dg.len * 0.5 * S, HW = dg.wid * 0.5 * S;
  const reach = HW * 2.4 + dg.wobA * S + 3 * S;
  const ex = Math.abs(L * ca) + Math.abs(reach * sa) + 2 * S;
  const ey = Math.abs(L * sa) + Math.abs(reach * ca) + 2 * S;
  const x0 = Math.max(0, Math.floor(dg.cx - ex));
  const x1 = Math.min(W - 1, Math.ceil(dg.cx + ex));
  const y0 = Math.max(0, Math.floor(dg.cy - ey));
  const y1 = Math.min(H - 1, Math.ceil(dg.cy + ey));
  if (x1 < x0 || y1 < y0) return;

  const invL = 1 / L, invHW = 1 / HW;

  for (let y = y0; y <= y1; y++) {
    const py = y + 0.5 - dg.cy;
    for (let x = x0; x <= x1; x++) {
      const px = x + 0.5 - dg.cx;
      const s = (px * ca + py * sa) * invL;          // -1 heel .. +1 tip
      if (s < -1.08 || s > 1.12) continue;
      let t = (-px * sa + py * ca) * invHW;

      // The hand is not a ruler. The whole stroke drifts across its own axis on
      // a wavelength longer than itself, so the straight side stays legibly
      // straight while never being mathematically straight.
      t -= n2(s * dg.wf + dg.o1, dg.o2) * dg.wobA * S * invHW;
      if (t < -2.2 || t > 2.2) continue;

      const u = (s + 1) * 0.5;                        // 0 heel .. 1 tip
      // The brush is fattest just after it lands and comes to a point as the
      // hand lifts it.
      const wp = (0.74 + 0.26 * ss(u * 7.0)) * (1 - dg.taper * ss((u - 0.14) / 0.94));

      // Bristle side (t < 0) is nearly a straight cut; the splayed side is
      // simply lost in the paper.
      let cov;
      if (t < 0) {
        const dep = (wp + t) / dg.hard;
        cov = dep <= 0 ? 0 : dep >= 1 ? 1 : ss(dep);
      } else {
        const dep = (wp * 0.85 - t) / dg.soft;
        cov = dep <= 0 ? 0 : dep >= 1 ? 1 : ss(dep);
      }
      if (cov <= 0.004) continue;

      const ent = u / 0.055;
      const ext = (1.03 - u) / 0.17;
      const env = (ent <= 0 ? 0 : ent >= 1 ? 1 : ss(ent))
                * (ext <= 0 ? 0 : ext >= 1 ? 1 : ss(ext));
      if (env <= 0.004) continue;

      const p = y * W + x;
      const th = tooth[p];

      // Striation: the bristles are separate hairs, so the load varies across
      // the stroke on a scale far finer than the stroke is wide and varies only
      // slowly along it.
      const streak = 0.60 + 0.52 * (0.5 + 0.5 * n2(s * dg.sfl + dg.o3, t * dg.sfa + dg.o1));

      // Running dry. The height the tooth has to reach rises along the stroke,
      // so the heel is a solid wet mark and the tip is nothing but skipping.
      const thr = dg.dry0 + (dg.dry1 - dg.dry0) * u
                + 0.10 * n2(s * 2.1 + dg.o2, t * 0.7 + dg.o3);
      const dw = (th - thr) / 0.24;
      const dry = dw <= 0 ? 0 : dw >= 1 ? 1 : ss(dw);
      const wet = 1 - ss(u / 0.34);
      const carry = wet + (1 - wet) * dry;
      if (carry <= 0.006) continue;

      const rimq = (wp + t) / (dg.rimW * S * invHW);
      const rim = t < 0 && rimq < 3 && rimq > -3
        ? dg.rimAmp * Math.exp(-rimq * rimq) * (0.25 + 0.75 * (1 - u))
        : 0;

      const body = dg.bodyAmp * cov * env * streak * carry * (0.75 + 0.45 * th);
      const rc = rim * cov * env * carry;
      let conc = body + rc;
      if (conc <= 0.0008) continue;
      if (conc > 0.985) conc = 0.985;

      const wRim = rc / (conc + 1e-5);
      const k0 = dg.ksBody[0] + (dg.ksRim[0] - dg.ksBody[0]) * wRim;
      const k1 = dg.ksBody[1] + (dg.ksRim[1] - dg.ksBody[1]) * wRim;
      const k2 = dg.ksBody[2] + (dg.ksRim[2] - dg.ksBody[2]) * wRim;

      const i = p * 3, ic = 1 - conc;
      d[i] = unks(ks(d[i]) * ic + k0 * conc);
      d[i + 1] = unks(ks(d[i + 1]) * ic + k1 * conc);
      d[i + 2] = unks(ks(d[i + 2]) * ic + k2 * conc);
    }
  }
}


// ---------------------------------------------------------------------------
// paint
// ---------------------------------------------------------------------------

export function paint(surface, ctx) {
  const { rng, noise, palette, S, width, height, variant, progress } = ctx;
  const cfg = VARIANTS[((variant % VARIANTS.length) + VARIANTS.length) % VARIANTS.length];
  const C = palette.colors;

  const P = {
    deep: C[0], dark: C[1], mid: C[2], counter: C[3],
    accent: C[4], pale: C[5], paper: C[6],
  };
  const KS = {
    deep: ksOfHex(P.deep), dark: ksOfHex(P.dark), mid: ksOfHex(P.mid),
    counter: ksOfHex(P.counter), accent: ksOfHex(P.accent), pale: ksOfHex(P.pale),
  };
  // A weak tint of the counter pigment: enough to swing an overlap, not enough
  // to announce itself on bare paper.
  KS.counterThin = ksMix(KS.pale, KS.counter, 0.72);
  KS.deepCounter = ksMix(KS.deep, KS.counter, 0.4);
  KS.midThin = ksMix(KS.pale, KS.mid, 0.62);

  // The reference frame. Every position in this file is expressed in a fixed
  // rectangle of refW x refH and mapped onto the real canvas afterwards, so the
  // composition is derived from constants and is therefore bit-identical at any
  // output size - as opposed to being derived from the pixel dimensions, where
  // floating-point rounding can send the point-scattering down a different path
  // at one size than at another and quietly produce a different painting.
  //
  // Note that refW/refH tile the LONG edge into 1000 units while ctx.S tiles the
  // SHORT edge into 1000, so a "reference pixel" of position and a "reference
  // pixel" of radius differ by a constant factor. That is deliberate and
  // harmless: the factor depends only on the aspect ratio, never on resolution.
  const aspect = meta.defaultAspect;
  const refW = 1000 * aspect, refH = 1000;
  const sx = width / refW, sy = height / refH;

  const density = makeDensity(cfg);

  // ------------------------------------------------------------- 1. ground
  progress(0.02, 'ground');

  const paperLin = hexToLinear(P.paper);
  const paleLin = hexToLinear(P.pale);
  const warmPaper = {
    r: paperLin.r * 0.935 + paleLin.r * 0.055,
    g: paperLin.g * 0.930 + paleLin.g * 0.048,
    b: paperLin.b * 0.915 + paleLin.b * 0.038,
  };

  // Paper is nearly flat. All it carries is a slow drift of a few percent - the
  // sheet was damp in one corner, the light falls across it - plus its tooth.
  // Anything more assertive stops being paper and starts being pattern.
  const stainRng = rng.fork('stain');
  const so1 = stainRng.range(0, 60), so2 = stainRng.range(0, 60);
  const stain = coarseField(width, height, S, 6, (nx, ny) => {
    const v = noise.fbm2(nx * 1.15 + so1, ny * 1.35 + so2, { octaves: 3, gain: 0.45 });
    const tilt = (nx - 0.5) * cfg.washTilt * 0.4 - (ny - 0.5) * cfg.washTilt * 0.7;
    return clamp(0.5 + 0.42 * v + tilt, 0, 1);
  });

  // The tooth. Cotton rag is not a uniform speckle: it is felted, so the fibre
  // clumps into slow cloudy districts where the surface is coarse and open, and
  // between them the sheet goes almost smooth. It also carries the faint
  // horizontal shadow of the wires it was couched on. One flat noise layer at
  // one frequency over the whole sheet is the single most reliable way to tell a
  // viewer that the paper is not paper - so there are three grains here, mixed
  // by a slow field, with their amplitude riding the same field.
  const tooth = new Float32Array(width * height);
  {
    const d = surface.data;
    const cyc1 = 118, cyc2 = 271, cyc3 = 47;
    const to1 = stainRng.range(0, 40), to2 = stainRng.range(0, 40);
    const co1 = stainRng.range(0, 50), co2 = stainRng.range(0, 50);
    const felt = coarseField(width, height, S, 7, (nx, ny) =>
      clamp(0.5 + 0.62 * noise.fbm2(nx * 2.3 + co1, ny * 2.7 + co2, { octaves: 3, gain: 0.5 }), 0, 1));
    for (let y = 0, p = 0; y < height; y++) {
      const ny = y / height;
      for (let x = 0; x < width; x++, p++) {
        const nx = x / width;
        const fc = felt(x, y);
        const t1 = noise.noise2(nx * cyc1 * aspect + to1, ny * cyc1 + to2);
        const t2 = noise.noise2(nx * cyc2 * aspect + to2 + 7.3, ny * cyc2 + to1 - 4.1);
        const t3 = noise.noise2(nx * cyc3 * aspect + to1 * 0.6, ny * cyc3 + to2 * 0.6);
        // The mould lines: very fine one way, very long the other.
        const lay = noise.noise2(nx * 13 * aspect + to2 * 1.9, ny * 340 + to1 * 1.9);
        const amp = 0.55 + 0.95 * fc;
        const t = 0.5 + amp * (0.27 * t1 + 0.17 * t2 * (1.25 - fc) + 0.15 * t3 * fc)
                + 0.035 * lay;
        tooth[p] = t < 0 ? 0 : t > 1 ? 1 : t;
        const s = stain(x, y);
        const lift = 1 + (tooth[p] - 0.5) * 0.105;
        const i = p * 3;
        d[i] = lerp(warmPaper.r, paperLin.r, s) * lift;
        d[i + 1] = lerp(warmPaper.g, paperLin.g, s) * lift;
        d[i + 2] = lerp(warmPaper.b, paperLin.b, s) * lift;
      }
    }
  }

  // --------------------------------------------------------- 2. underwash
  progress(0.16, 'underwash');
  {
    const d = surface.data;
    const wr = rng.fork('underwash');
    const washes = [];
    const nWash = 3;
    for (let i = 0; i < nWash; i++) {
      const a = cfg.attractors[i % cfg.attractors.length];
      washes.push({
        ox: wr.range(0, 80), oy: wr.range(0, 80),
        cx: a.x + wr.gaussian(0, 0.05), cy: a.y + wr.gaussian(0, 0.05),
        rx: a.sx * wr.range(0.85, 1.25), ry: a.sy * wr.range(0.85, 1.25),
        freq: wr.range(1.4, 2.3),
        amp: wr.range(0.040, 0.075) * (i === 0 ? 1.3 : 0.65),
        ksv: i === 0 ? KS.mid : i === 1 ? KS.dark : KS.pale,
      });
    }
    for (const w of washes) {
      const f = coarseField(width, height, S, 5, (nx, ny) => {
        const dx = (nx - w.cx) / w.rx, dy = (ny - w.cy) / w.ry;
        const rad = Math.exp(-(dx * dx + dy * dy) * 2.1);
        if (rad < 0.02) return 0;
        const wx = noise.fbm2(nx * 1.9 + w.ox, ny * 1.9 + w.oy, { octaves: 3 });
        const wy = noise.fbm2(nx * 1.9 + w.ox + 5.5, ny * 1.9 + w.oy + 2.2, { octaves: 3 });
        const v = noise.fbm2(nx * w.freq + wx * 1.1, ny * w.freq + wy * 1.1, { octaves: 4 });
        // Thresholded, so the wash has a shape and an outside rather than
        // fogging the entire sheet.
        const e = ss((0.5 + 0.9 * v - (1 - rad) * 0.45 - 0.235) / 0.19);
        return rad * (e + 1.15 * e * (1 - e));
      });
      const k = w.ksv;
      for (let y = 0, p = 0; y < height; y++) {
        for (let x = 0; x < width; x++, p++) {
          const t = f(x, y) * w.amp * (0.75 + 0.5 * tooth[p]);
          if (t <= 0.002) continue;
          const i = p * 3, it = 1 - t;
          d[i] = unks(ks(d[i]) * it + k[0] * t);
          d[i + 1] = unks(ks(d[i + 1]) * it + k[1] * t);
          d[i + 2] = unks(ks(d[i + 2]) * it + k[2] * t);
        }
      }
    }
  }

  // ------------------------------------------------- 2b. the flat panel
  //
  // The largest and quietest thing on the sheet, and the only one with a
  // straight side. It goes down before any of the structure, because that is
  // when a painter lays a flat: on damp paper, in one pass, before there is
  // anything to be careful of.
  progress(0.26, 'flat wash');
  const pr = rng.fork('panel');
  {
    const pc = cfg.panel;
    const sides = [];
    for (let k = 0; k < 4; k++) {
      const isHard = k === pc.hardSide;
      sides.push({
        wob: isHard ? pr.range(9, 22) : pr.range(30, 66),
        wf: isHard ? pr.range(1.5, 2.9) : pr.range(1.1, 2.2),
        gf: pr.range(2.6, 5.0),
        lost: isHard ? pr.range(1.4, 2.6) : pr.range(80, 180),
        slack: isHard ? pr.range(4, 12) : 0,
        rimAmp: isHard ? pr.range(0.26, 0.46) : 0,
        rimW: pr.range(3.2, 6.5),
        o1: pr.range(0, 60), o2: pr.range(0, 60), o3: pr.range(0, 60),
      });
    }
    paintPanel(surface, ctx, {
      cx: pc.fx * width, cy: pc.fy * height,
      hw: pc.hw, hh: pc.hh, rot: pc.rot, sides, hardSide: pc.hardSide,
      bodyAmp: pc.bodyAmp * cfg.weight,
      gran: pr.range(0.62, 0.98),
      cf: pr.range(3.6, 6.2),
      wf1: pr.range(2.1, 3.8),
      ef: pr.range(1.5, 2.6),
      o1: pr.range(0, 60), o2: pr.range(0, 60),
      ksBody: pc.pig === 'mid' ? KS.midThin : pc.pig === 'counter' ? KS.counterThin : KS.pale,
      ksRim: ksMix(pc.pig === 'mid' ? KS.mid : pc.pig === 'counter' ? KS.counter : KS.pale,
              pr.bool(0.55) ? KS.dark : KS.deep, 0.66),
    }, tooth);
  }

  // Build the drag descriptors once; one of them goes down here, under
  // everything, and the rest are the last marks made on the sheet.
  const dr = rng.fork('drag');
  const drags = cfg.drags.map((g, i) => ({
    cx: g.fx * width, cy: g.fy * height,
    ang: g.ang + dr.gaussian(0, 0.03),
    len: g.len * dr.range(0.92, 1.08),
    wid: g.wid * dr.range(0.9, 1.15),
    wobA: dr.range(2.5, 6.5),
    wf: dr.range(0.6, 1.3),
    taper: dr.range(0.26, 0.52),
    hard: dr.range(0.035, 0.085),
    soft: dr.range(0.5, 1.15),
    sfl: dr.range(2.2, 4.5), sfa: dr.range(9, 17),
    dry0: dr.range(0.02, 0.14), dry1: dr.range(0.52, 0.74),
    rimW: dr.range(1.2, 2.6), rimAmp: dr.range(0.10, 0.24),
    bodyAmp: g.amp * cfg.weight * dr.range(0.85, 1.15),
    o1: dr.range(0, 60), o2: dr.range(0, 60), o3: dr.range(0, 60),
    ksBody: g.pig === 'dark' ? KS.dark : g.pig === 'counter' ? KS.counter : KS.mid,
    ksRim: KS.deep,
  }));
  if (drags.length > 1) paintDrag(surface, ctx, drags[1], tooth);

  // ------------------------------------------------------------- 3. blooms
  progress(0.34, 'blooms');

  const br = rng.fork('blooms');

  /** Build one bloom descriptor from a reference-space position and size. */
  function makeBloom(rxRef, ryRef, rRef, opts = {}) {
    const dens = density(rxRef / refW, ryRef / refH);
    const strong = opts.strong ?? 0;
    // Most marks are the primary family; roughly a third are the counter
    // pigment, so that wherever two washes cross the paper does the mixing.
    const roll = br();
    const bodyPig = opts.bodyKs ?? (
      roll < 0.40 ? KS.mid :
      roll < 0.62 ? KS.dark :
      roll < 0.92 ? KS.counter : KS.counterThin);
    const rimPig = opts.rimKs ?? (
      bodyPig === KS.counter || bodyPig === KS.counterThin
        ? (br.bool(0.55) ? KS.deepCounter : KS.counter)
        : (br.bool(0.7) ? KS.deep : KS.dark));
    // Scallop wavelength follows the puddle. A big slow pool has only a few
    // broad soft lobes on it; a small fast drop crenellates finely. sizeK is
    // near 2 for a speck and near 0.6 for a mass, and it multiplies every
    // boundary frequency while dividing the boundary amplitude, so both the
    // wavelength AND the depth of the scallops scale with the water.
    const sizeK = Math.pow(115 / Math.max(14, rRef), 0.5);
    const bigness = 1 / sizeK;
    return {
      cx: rxRef * sx,
      cy: ryRef * sy,
      r: rRef * S,
      ax: opts.ax ?? br.range(0.82, 1.22),
      ay: opts.ay ?? br.range(0.82, 1.22),
      rot: br.range(0, Math.PI * 2),
      warp: opts.warp ?? br.range(0.16, 0.32),
      wf: (opts.wf ?? br.range(1.1, 2.1)) * sizeK,
      lobe: (opts.lobe ?? br.range(0.02, 0.075)) * bigness,
      ox: br.range(0, 90), oy: br.range(0, 90),
      soft: opts.soft ?? br.range(1.4, 3.2),
      rimW: opts.rimW ?? br.range(3.5, 9.0) * (1 + rRef / 400),
      rimAmp: opts.rimAmp ?? br.range(0.20, 0.42),
      rimBase: opts.rimBase ?? br.range(0.10, 0.52),
      rimVar: opts.rimVar ?? br.range(0.40, 0.85),
      rox: br.range(0, 70), roy: br.range(0, 70),
      dir: br.range(0, Math.PI * 2),
      dirAmt: opts.dirAmt ?? br.range(0.20, 0.55),
      lostSoft: opts.lostSoft ?? br.range(0.05, 0.12),
      grav: cfg.grav * br.range(0.5, 1.1),
      bodyAmp: (opts.bodyAmp ?? lerp(0.07, 0.26, dens) * br.range(0.7, 1.3) * (1 + strong)) * cfg.weight,
      mf: br.range(1.6, 3.4) * sizeK, mox: br.range(0, 90), moy: br.range(0, 90),
      wox: br.range(0, 70), woy: br.range(0, 70),
      cox: br.range(0, 70), coy: br.range(0, 70),
      gox: br.range(0, 70), goy: br.range(0, 70),
      gran0: 1.0, gran1: opts.gran ?? br.range(0.22, 0.62),
      // Ghost edges only on the marks big enough to have retreated in stages.
      ghostAmp: opts.ghostAmp ?? (rRef > 55 ? br.range(0.035, 0.095) : 0),
      ghostR: br.range(0.52, 0.80),
      ghostR2: br.range(0.24, 0.50),
      ghostW: br.range(4.0, 11.0) * S * (0.6 + rRef / 190),
      pool: opts.pool ?? (rRef > 55 ? br.range(0.10, 0.34) : 0),
      ksPool: opts.ksPool ?? (br.bool(0.5) ? KS.counter : KS.deep),
      lift: opts.lift ?? 0,
      ksBody: bodyPig,
      ksRim: rimPig,
    };
  }

  const blooms = [];

  // Large masses, anchored on the attractors.
  for (let i = 0; i < cfg.bigCount; i++) {
    const a = cfg.attractors[i % cfg.attractors.length];
    const px = (a.x + br.gaussian(0, 0.05)) * refW;
    const py = (a.y + br.gaussian(0, 0.05)) * refH;
    const rr = br.range(cfg.bigR[0], cfg.bigR[1]) * (a.bw ?? 1);
    // The large masses are passages of tone, not shapes: mostly lost edges,
    // one or two stretches where a real tidemark caught.
    blooms.push(makeBloom(px, py, rr, {
      warp: br.range(0.14, 0.26),
      wf: br.range(1.0, 1.8),
      lobe: br.range(0.015, 0.045),
      soft: br.range(2.0, 4.0),
      rimW: br.range(5, 12),
      rimAmp: br.range(0.22, 0.38),
      rimBase: br.range(0.02, 0.32),
      rimVar: br.range(0.55, 0.95),
      dirAmt: br.range(0.35, 0.7),
      lostSoft: br.range(0.10, 0.20),
      bodyAmp: br.range(0.085, 0.16),
      bodyKs: i === 0 ? KS.mid : KS.dark,
      rimKs: KS.deep,
      ax: br.range(0.85, 1.35), ay: br.range(0.75, 1.2),
    }));
  }

  // The scatter. Blue noise, thinned by the density field so there is genuine
  // empty paper rather than an even sprinkle.
  const pts = poissonDisc(refW, refH, cfg.spacing, br.fork('scatter'));
  for (const pt of pts) {
    const dn = density(pt.x / refW, pt.y / refH);
    if (br() > Math.pow(dn, cfg.gamma)) continue;
    const medium = br() < cfg.medFrac;
    const rr = medium
      ? lerp(cfg.medR[0], cfg.medR[1], br() * br() + dn * 0.3)
      : lerp(cfg.smallR[0], cfg.smallR[1], br() * br());
    blooms.push(makeBloom(pt.x, pt.y, rr, {
      strong: medium ? 0.2 : br.range(0.6, 1.8),
      rimAmp: medium ? br.range(0.18, 0.36) : br.range(0.10, 0.26),
      rimW: medium ? br.range(4, 9) : br.range(1.6, 3.6),
      soft: medium ? br.range(1.6, 3.0) : br.range(1.0, 2.0),
      lostSoft: medium ? br.range(0.06, 0.14) : br.range(0.04, 0.10),
      rimBase: medium ? br.range(0.10, 0.42) : br.range(0.24, 0.60),
      dirAmt: medium ? br.range(0.30, 0.62) : br.range(0.15, 0.40),
    }));
  }

  // The accent arrives first as a broad, weak passage whose whole job is to
  // be crossed by everything that comes after it.
  {
    const a0 = cfg.attractors[cfg.accentAt];
    blooms.push(makeBloom(
      (a0.x + br.gaussian(0, 0.10)) * refW,
      (a0.y + br.gaussian(0, 0.10)) * refH,
      br.range(115, 195) * (cfg.glazeScale ?? 1),
      {
        warp: br.range(0.18, 0.30),
        wf: br.range(1.0, 1.8),
        lobe: br.range(0.02, 0.05),
        soft: br.range(2.0, 3.6),
        rimW: br.range(5, 11),
        rimAmp: br.range(0.04, 0.09),
        rimBase: br.range(-0.55, -0.18),
        rimVar: br.range(0.35, 0.65),
        lostSoft: br.range(0.30, 0.46),
        dirAmt: br.range(0.40, 0.75),
        bodyAmp: br.range(0.030, 0.058) * cfg.weight * (cfg.glazeAmp ?? 1),
        // Alizarin straight out of the pan, thin, over paper, is a sweet pink
        // and nothing else. Crossed with the earth it becomes a madder that has
        // been somewhere - which is the only reason it earns a whole passage.
        bodyKs: ksMix(ksMix(KS.accent, KS.counter, cfg.glazeMix ?? 0.42), KS.deep, cfg.glazeDeep ?? 0),
        rimKs: ksMix(KS.accent, KS.deep, 0.45),
      }
    ));
  }

  // The one loud note.
  //
  // A saturated dot painted last, on top of everything, with its own tidy rim
  // and its own little corona, is a sticker: it belongs to no sequence of
  // events and the eye files it as decoration in under a second. The same
  // pigment, at the same strength, put down BEFORE the washes that surround it
  // - so that a later, colder pass runs over one side of it, dilutes it, drags
  // a tongue of it outward and leaves the other side alone - is the loudest
  // thing on the sheet and still belongs to the picture. Nothing here changes
  // except when it happens.
  const accentSpot = (() => {
    const sr2 = br.fork('spot');
    const focus = cfg.attractors[Math.min(cfg.spotAt, cfg.attractors.length - 1)];
    const b = makeBloom(
      (focus.x + sr2.gaussian(0, 0.030)) * refW,
      (focus.y + sr2.gaussian(0, 0.030)) * refH,
      sr2.range(21, 37) * (cfg.spotScale ?? 1),
      {
        warp: sr2.range(0.24, 0.42),
        wf: sr2.range(1.6, 2.6),
        soft: sr2.range(1.2, 2.2),
        rimW: sr2.range(2.0, 5.0),
        rimAmp: sr2.range(0.10, 0.22),
        rimBase: sr2.range(-0.34, 0.10),
        rimVar: sr2.range(0.45, 0.85),
        lostSoft: sr2.range(0.22, 0.44),
        dirAmt: sr2.range(0.55, 1.00),
        bodyAmp: sr2.range(0.40, 0.62),
        ax: sr2.range(0.7, 1.5), ay: sr2.range(0.65, 1.3),
        bodyKs: ksMix(KS.accent, KS.counter, 0.20),
        rimKs: ksMix(KS.accent, KS.deep, 0.5),
        pool: 0, ghostAmp: 0,
      }
    );
    return b;
  })();

  // The deep passage. Two or three pools where the sheet never fully drained,
  // laid in the primary dark and the counter pigment so they cross and go
  // black-green or black-violet rather than simply grey.
  {
    for (let i = 0; i < 3; i++) {
      const a = cfg.attractors[i % cfg.attractors.length];
      const ang = br.range(0, Math.PI * 2);
      const rad = br.range(0.04, 0.46);
      const px = (a.x + Math.cos(ang) * a.sx * rad) * refW;
      const py = (a.y + Math.sin(ang) * a.sy * rad) * refH;
      blooms.push(makeBloom(px, py, br.range(44, 105) * (0.55 + 0.45 * (a.bw ?? 1)), {
        warp: br.range(0.26, 0.44),
        wf: br.range(1.1, 2.0),
        lobe: br.range(0.02, 0.05),
        soft: br.range(1.4, 2.8),
        rimW: br.range(4, 10),
        rimAmp: br.range(0.14, 0.28),
        rimBase: br.range(0.05, 0.36),
        rimVar: br.range(0.5, 0.9),
        dirAmt: br.range(0.45, 0.85),
        lostSoft: br.range(0.09, 0.19),
        ax: br.range(0.7, 1.6), ay: br.range(0.6, 1.4),
        bodyAmp: br.range(0.46, 0.80) * cfg.weight,
        bodyKs: i === 1 ? KS.counter : i === 0 ? KS.deep : KS.dark,
        rimKs: KS.deep,
      }));
    }
  }

  // Largest first: later marks read as drier, later, more concentrated.
  blooms.sort((a, b) => b.r - a.r);
  for (let i = 0; i < blooms.length; i++) {
    // The flat wash goes down once the big masses are in and before the small,
    // dry, decisive marks - which is exactly where a painter would lay it.
    if (i === cfg.bigCount) {
      progress(0.44, 'wash edge');
      const sr = rng.fork('shore');
      paintShore(surface, ctx, {
        ...cfg.shore,
        o1: sr.range(0, 60), o2: sr.range(0, 60), o3: sr.range(0, 60),
        // The panel is now the sheet's large flat. The shore stays where it
        // earned its place - the horizon in the brown painting - and elsewhere
        // it drops back to a whisper, because two big flats with a straight
        // side apiece, stacked in the same corner, is one flat too many.
        bodyAmp: cfg.shore.bodyAmp * cfg.weight * (cfg.shoreScale ?? 1) * sr.range(0.85, 1.15),
        rimAmp: cfg.shore.rimAmp * Math.pow(cfg.shoreScale ?? 1, 0.45) * sr.range(0.85, 1.15),
        ksBody: sr.bool(0.65) ? KS.mid : KS.dark,
        ksRim: KS.deep,
      }, tooth);
    }
    if (i === 1) paintBloom(surface, ctx, accentSpot, tooth);
    paintBloom(surface, ctx, blooms[i], tooth);
    if ((i & 7) === 0) progress(0.46 + 0.30 * (i / blooms.length), 'blooms');
  }

  // ------------------------------------------------------ 3b. the drag
  //
  // A half-dry brush, pulled once across dry paper. It is the only mark here
  // that tells you where the hand was and which way it went.
  progress(0.76, 'drag');
  paintDrag(surface, ctx, drags[0], tooth);
  for (let i = 2; i < drags.length; i++) paintDrag(surface, ctx, drags[i], tooth);

  // ----------------------------------------------------------- 4. backruns
  progress(0.78, 'backruns');
  {
    const kr = rng.fork('backrun');
    for (let i = 0; i < cfg.backruns; i++) {
      const host = blooms[Math.min(blooms.length - 1, kr.int(0, Math.min(6, blooms.length - 1)))];
      const rRef = (host.r / S) * kr.range(0.42, 0.78);
      const off = host.r * kr.range(0.0, 0.30);
      const ang = kr.range(0, Math.PI * 2);
      const b = makeBloom(
        (host.cx + Math.cos(ang) * off) / sx,
        (host.cy + Math.sin(ang) * off) / sy,
        rRef,
        {
          warp: kr.range(0.22, 0.34),
          wf: kr.range(1.2, 2.2),
          lobe: kr.range(0.020, 0.048),
          soft: kr.range(1.6, 3.0),
          rimW: kr.range(5, 11),
          rimAmp: kr.range(0.11, 0.22),
          rimBase: kr.range(0.10, 0.40),
          rimVar: kr.range(0.45, 0.80),
          lostSoft: kr.range(0.04, 0.10),
          dirAmt: kr.range(0.25, 0.55),
          bodyAmp: kr.range(0.012, 0.030),
          rimKs: kr.bool(0.5) ? KS.deep : KS.dark,
          bodyKs: KS.dark,
        }
      );
      b.lift = kr.range(0.28, 0.52);
      paintBloom(surface, ctx, b, tooth);
    }
  }

  // ----------------------------------------------- 5. incident and accent
  progress(0.84, 'accent');
  {
    const ar = rng.fork('accent');

    // Spatter. A brush is flicked, not sprinkled: the drops leave in one
    // direction from one point in the arc of the arm, they stretch along that
    // direction because they were still moving when they landed, and their
    // sizes follow a heavy tail - a great many almost invisible ones and, every
    // so often, one that is far too big and lands where it likes.
    const flicks = [];
    for (let i = 0; i < 3; i++) {
      const a = cfg.attractors[i % cfg.attractors.length];
      flicks.push({
        x: (a.x + ar.gaussian(0, 0.07)) * refW,
        y: (a.y + ar.gaussian(0, 0.07)) * refH,
        dir: ar.range(0, Math.PI * 2),
        spread: ar.range(0.30, 0.95),
        reach: ar.range(120, 340),
        w: i === 0 ? 1 : ar.range(0.35, 0.8),
      });
    }
    const total = cfg.spatterCount;
    for (let i = 0; i < total; i++) {
      const f = ar.weighted(flicks);
      const th0 = f.dir + ar.gaussian(0, f.spread);
      const dist = f.reach * Math.pow(ar(), 0.55) * ar.range(0.15, 1.15);
      const px = f.x + Math.cos(th0) * dist;
      const py = f.y + Math.sin(th0) * dist * 1.15;
      if (px < -30 || py < -30 || px > refW + 30 || py > refH + 30) continue;
      // Heavy-tailed sizes: mostly specks, rarely a blot.
      const rr = 1.5 * Math.pow(1 - ar() * 0.985, -0.42);
      const stretch = 1 + Math.min(1.9, dist / f.reach) * ar.range(0.5, 2.2);
      const useAccent = ar() < 0.12;
      // A flicked drop is not a disc. It is still travelling when it hits, so
      // it lands as a comet: everything it was carrying piles up on the leading
      // side, the trailing side has no line on it at all and simply bleeds out
      // along the fibre, and behind it there is a thin tail of the pigment that
      // could not stop in time.
      const b = makeBloom(px, py, Math.min(rr, 26), {
        warp: ar.range(0.14, 0.34),
        wf: ar.range(1.6, 2.8),
        soft: ar.range(0.9, 1.6),
        rimW: ar.range(0.7, 2.2),
        rimAmp: ar.range(0.10, 0.30),
        rimBase: ar.range(-0.22, 0.16),
        rimVar: ar.range(0.30, 0.62),
        dirAmt: ar.range(0.60, 1.05),
        lostSoft: ar.range(0.10, 0.28),
        bodyAmp: ar.range(0.30, 0.70),
        ax: 1 / Math.sqrt(stretch), ay: Math.sqrt(stretch),
        bodyKs: useAccent ? KS.accent : ar.bool(0.75) ? KS.deep : KS.counter,
        rimKs: useAccent ? KS.accent : KS.deep,
        pool: 0, ghostAmp: 0,
      });
      b.rot = th0 + Math.PI / 2;
      b.dir = Math.PI / 2;                     // leading edge, in the mark's own frame
      b.grav = 0;
      paintBloom(surface, ctx, b, tooth);

      if (rr > 3.2 && ar.bool(0.55)) {
        const tl = rr * ar.range(1.8, 4.5);
        const t2 = makeBloom(px - Math.cos(th0) * tl * 0.55, py - Math.sin(th0) * tl * 0.55, tl, {
          warp: ar.range(0.10, 0.22),
          wf: ar.range(1.4, 2.4),
          soft: ar.range(0.9, 1.6),
          rimW: ar.range(0.6, 1.5),
          rimAmp: ar.range(0.03, 0.10),
          rimBase: ar.range(-0.35, 0.02),
          lostSoft: ar.range(0.16, 0.34),
          dirAmt: ar.range(0.3, 0.7),
          bodyAmp: ar.range(0.10, 0.26),
          ax: ar.range(0.16, 0.34), ay: 1,
          bodyKs: useAccent ? KS.accent : KS.deep,
          rimKs: KS.deep,
          pool: 0, ghostAmp: 0,
        });
        t2.rot = th0 + Math.PI / 2;
        t2.dir = Math.PI / 2;
        t2.grav = 0;
        paintBloom(surface, ctx, t2, tooth);
      }
    }

    // Runs. On a sheet that was not lying flat, some of the standing water
    // leaves down the slope and dries as a narrow streak with all of its
    // pigment along the bottom lip.
    for (let i = 0; i < cfg.drips; i++) {
      const a = cfg.attractors[ar.int(0, cfg.attractors.length - 1)];
      const px = (a.x + ar.gaussian(0, 0.08)) * refW;
      const py = (a.y + ar.range(0.02, 0.16)) * refH;
      const len = ar.range(70, 210);
      const b = makeBloom(px, py + len * 0.35, len, {
        warp: ar.range(0.05, 0.11),
        wf: ar.range(1.1, 1.9),
        lobe: ar.range(0.004, 0.012),
        soft: ar.range(1.2, 2.2),
        rimW: ar.range(2.0, 4.5),
        rimAmp: ar.range(0.11, 0.21),
        rimBase: ar.range(-0.10, 0.18),
        rimVar: ar.range(0.45, 0.8),
        lostSoft: ar.range(0.18, 0.34),
        dirAmt: ar.range(0.1, 0.25),
        bodyAmp: ar.range(0.07, 0.16) * cfg.weight,
        ax: ar.range(0.085, 0.18), ay: 1,
        bodyKs: ar.bool(0.6) ? KS.dark : KS.counter,
        rimKs: KS.deep,
      });
      b.rot = ar.gaussian(0, 0.09);
      b.grav = 1.0;
      paintBloom(surface, ctx, b, tooth);
    }
  }

  // -------------------------------------------------------- 6. atmosphere
  progress(0.92, 'atmosphere');
  {
    // A whisper of bleed. The sheet was still damp when the last marks went
    // down, so nothing on it has a truly optical edge - everything has been
    // eaten into by half a paper fibre.
    fastBlur(surface.data, width, height, 0.9 * S, 2);
  }

  surface.exposure(cfg.exposure);
  surface.vignette(0.10, 2.6);
  surface.grain(rng.fork('grain'), { amount: 0.010, mono: false });

  // The final curve, and the two ends of it are the whole point.
  //
  // A linear contrast boost about a positive pivot sends everything below the
  // pivot negative, and the deepest pigment then clips channel by channel to a
  // flat, hueless black - which is the one thing these darks must never be. So
  // the curve is a gentle S that cannot leave [0,1], and underneath it sits a
  // floor taken from the palette's own deepest colour: paper always scatters a
  // little light back out, so the darkest thing on the sheet is a very dark
  // INDIGO or a very dark AUBERGINE, never #000000. The matching ceiling keeps
  // the brightest paper a shade off #ffffff for the same reason.
  {
    const d = surface.data;
    const deepLin = hexToLinear(P.deep);
    const fl = [deepLin.r * 0.5, deepLin.g * 0.5, deepLin.b * 0.5];
    const CEIL = 0.988;
    for (let i = 0; i < d.length; i += 3) {
      for (let c = 0; c < 3; c++) {
        let v = d[i + c];
        v = v < 0 ? 0 : v > 1 ? 1 : v;
        v += (v * v * (3 - 2 * v) - v) * 0.24;   // gentle S, endpoints fixed
        d[i + c] = fl[c] + v * (CEIL - fl[c]);
      }
    }
  }
  progress(1, 'done');
}
