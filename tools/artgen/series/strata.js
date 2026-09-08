/**
 * STRATA - sediment, and the horizon as a stack of accumulated time.
 *
 * The picture is built the way a section of ground is built: a paper ground and
 * a few slow washes first, then the beds themselves.
 *
 * The governing decision is that a bedding surface is its OWN surface. There is
 * a slow regional fold that everything shares - that much is true of real
 * ground - but on top of it every plane in the section carries an independent
 * shape of its own, with an amplitude comparable to the thickness of the bed it
 * bounds. Beds therefore thicken and thin against one another, and where a
 * plane catches the plane above it the bed between them is simply gone: it is
 * truncated, angularly, which is what a bed does. One or two surfaces in each
 * work are unconformities - everything below them is tilted, so the older beds
 * are cut off one after another along the length of the picture.
 *
 * Then incident, then a gesture: one broad dragged mark per work that runs
 * across the grain of the bedding, made in a single movement, that lifts the
 * pigment it passes over. Then light, tone, grain.
 *
 * Resolution independence: all structure lives in normalised-coordinate lookup
 * fields and functions of nx; all lengths are reference pixels at a notional
 * 1000px short edge multiplied by ctx.S; high-frequency noise is sampled in
 * reference pixels (x / S). Counts are fixed, never derived from pixel area.
 */

import { hexToLinear, hexToOklch, makeRamp, mixLinear } from '../lib/color.js';
import { clamp, lerp, smoothstep, poissonDisc, INV_PHI } from '../lib/geom.js';

const TAU = Math.PI * 2;

export const meta = {
  id: 'strata',
  name: 'Strata',
  statement:
    'A place remembered as a section cut through it: season pressed on season, and one line where the weight of it changes. The beds are never level - they pinch, they slip, they are cut off by whatever came after - and water finds its way down through them, staining whatever it passes on the way.',
  medium: 'Generative pigment and mineral wash, archival cotton rag',
  defaultAspect: 1.32,
  palettes: [
    {
      name: 'Ferrous Bed',
      colors: ['#191315', '#2d221c', '#4e3a2a', '#a8481d', '#9c7f52', '#c9b18c', '#e7dcc6'],
    },
    {
      name: 'Oxidised Slate',
      colors: ['#0d1017', '#1a212a', '#2e3a3f', '#2f6f5c', '#5d6763', '#8d9089', '#c2c1b4'],
    },
    {
      name: 'Kaolin Ledge',
      colors: ['#26221f', '#5f5445', '#3c6d9c', '#a3937d', '#cbc2b0', '#e0d8c8', '#efe9dc'],
    },
    {
      name: 'Nightfall Basalt',
      colors: ['#0f1215', '#161e21', '#232c27', '#3b4036', '#7c7967', '#c9a24a', '#ddd6c0'],
    },
  ],
};

/**
 * Four works, four structures - not one structure in four colourways. What
 * changes is where the weight sits, which end of the picture is allowed to run
 * clear off the edge, and how emphatic the plane that organises it all is.
 */
const MOODS = [
  {
    // 0. A wide cream field breathing above a deep umber mass. Fine material
    //    top and bottom; the horizon low, on the golden section.
    horizon: INV_PHI, quietSide: 'above', quietThick: 0.255, quietTone: 0.70,
    keyThick: 0.135, keyTone: 0.14, tilt: 0.026, fold: 0.052, ripple: 0.006,
    pinch: 0.16, rough: 0.0040, faults: 1, soft: 1.0, hairBias: 1.0, seams: 2,
    depthLo: 0.78, depthHi: 0.16, gritBeds: 3, expose: 0.28, vig: 0.20,
    openTop: false, openBot: false, unconfs: 2, unconfTilt: 0.085,
    lines: 5, blooms: 2, scour: true,
    drag: { x: 0.74, y: 0.02, ang: 0.24, len: 0.84, w: 0.062, mode: 'wipe', alpha: 0.20 },
  },
  {
    // 1. Everything happens in the top third: dense laminae, a thin hard bar,
    //    and then one long slate field that runs clear off the bottom edge.
    horizon: 0.300, quietSide: 'below', quietThick: 0.90, quietTone: 0.52,
    keyThick: 0.048, keyTone: 0.13, tilt: -0.020, fold: 0.070, ripple: 0.008,
    pinch: 0.22, rough: 0.0035, faults: 0, soft: 1.8, hairBias: 2.2, seams: 1,
    depthLo: 0.72, depthHi: 0.34, gritBeds: 2, expose: 0.62, vig: 0.15,
    openTop: false, openBot: true, unconfs: 1, unconfTilt: 0.105,
    lines: 4, blooms: 2, scour: false,
    drag: { x: 0.66, y: 0.22, ang: -0.15, len: 0.72, w: 0.086, mode: 'load', alpha: 0.34 },
  },
  {
    // 2. Inverted: a broad pale field occupying the whole upper part, a hard
    //    ledge high on the picture, and a coarse broken section below it.
    horizon: 1 - INV_PHI, quietSide: 'above', quietThick: 0.30, quietTone: 0.74,
    keyThick: 0.075, keyTone: 0.12, tilt: 0.040, fold: 0.044, ripple: 0.005,
    pinch: 0.13, rough: 0.0055, faults: 2, soft: 0.6, hairBias: 0.7, seams: 2,
    depthLo: 0.58, depthHi: 0.12, gritBeds: 3, expose: 0.06, vig: 0.26,
    openTop: true, openBot: false, unconfs: 2, unconfTilt: 0.120,
    lines: 6, blooms: 1, scour: true,
    drag: { x: 0.22, y: 0.05, ang: 0.32, len: 0.80, w: 0.056, mode: 'load', alpha: 0.26 },
  },
  {
    // 3. A core sample: bedded from edge to edge with no large silence at all,
    //    low key, one massive bed carrying the weight and one seam alight in
    //    the dark beneath it. The interest is rhythm, not emptiness.
    horizon: INV_PHI, quietSide: 'above', quietThick: 0.085, quietTone: 0.44,
    keyThick: 0.145, keyTone: 0.10, tilt: 0.044, fold: 0.042, ripple: 0.006,
    pinch: 0.20, rough: 0.0045, faults: 1, soft: 0.8, hairBias: 2.4, seams: 2,
    depthLo: 0.62, depthHi: 0.18, gritBeds: 3, expose: 0.66, vig: 0.19, haze: 0.55,
    openTop: false, openBot: false, unconfs: 2, unconfTilt: 0.090,
    lines: 5, blooms: 1, scour: true,
    drag: { x: 0.30, y: 0.05, ang: 0.30, len: 0.84, w: 0.066, mode: 'wipe', alpha: 0.22 },
  },
];

/**
 * A low-frequency scalar field stored on a small grid in normalised canvas
 * coordinates and interpolated with a quintic curve. Everything slow in this
 * painting - the fold, the pinch, the light, the stains - lives in one of
 * these: identical at every render size, and about three hundred times cheaper
 * than evaluating fBm per pixel.
 */
function field(cols, rows, fn) {
  const d = new Float32Array(cols * rows);
  for (let j = 0; j < rows; j++) {
    const v = j / (rows - 1);
    for (let i = 0; i < cols; i++) d[j * cols + i] = fn(i / (cols - 1), v);
  }
  return {
    at(u, v) {
      const fx = (u < 0 ? 0 : u > 1 ? 1 : u) * (cols - 1);
      const fy = (v < 0 ? 0 : v > 1 ? 1 : v) * (rows - 1);
      const x0 = fx | 0, y0 = fy | 0;
      const x1 = x0 + 1 < cols ? x0 + 1 : x0;
      const y1 = y0 + 1 < rows ? y0 + 1 : y0;
      let tx = fx - x0, ty = fy - y0;
      tx = tx * tx * tx * (tx * (tx * 6 - 15) + 10);
      ty = ty * ty * ty * (ty * (ty * 6 - 15) + 10);
      const a = d[y0 * cols + x0], b = d[y0 * cols + x1];
      const c = d[y1 * cols + x0], e = d[y1 * cols + x1];
      return (a + (b - a) * tx) * (1 - ty) + (c + (e - c) * tx) * ty;
    },
  };
}

export function paint(surface, ctx) {
  const { rng, noise, palette, S, width: W, height: H, variant, progress } = ctx;
  const mood = MOODS[((variant % MOODS.length) + MOODS.length) % MOODS.length];

  // ---------------------------------------------------------------- palette
  const hexes = palette.colors;
  const lin = hexes.map(hexToLinear);
  const lch = hexes.map(hexToOklch);
  // The one saturated colour in the set earns its place as a mineral seam; the
  // rest are the earth the picture is actually made of.
  let accentIdx = 0;
  for (let i = 1; i < lch.length; i++) if (lch[i].C > lch[accentIdx].C) accentIdx = i;
  const accent = lin[accentIdx];
  const earthHexes = hexes.filter((_, i) => i !== accentIdx);
  const earth = makeRamp(earthHexes.length >= 2 ? earthHexes : hexes);
  const deep = earth.at(0.0);
  const pale = earth.at(1.0);

  const RU = S / H;                 // one reference pixel, in u units
  const hp = mood.horizon;          // the horizon, in u

  // ------------------------------------------------------------ slow fields
  // The regional fold. Deformation weakens upward - the beds near the top were
  // laid down after most of the folding - and eases again at the very foot of
  // the section so the beds do not tie themselves in a knot against the edge.
  const defo = (ny) => (0.46 + 0.58 * smoothstep((ny - 0.02) / 0.72))
    * (1 - 0.28 * smoothstep((ny - 0.80) / 0.30));
  const foldPhase = rng.range(0, 30);
  const foldAmp = (nx) => {
    const a = noise.fbm2(nx * 1.15 + foldPhase, 3.7, { octaves: 2, gain: 0.5 });
    return clamp(0.16 + 1.35 * (0.5 + 0.65 * a), 0.05, 1.6);
  };
  const warpF = field(320, 260, (nx, ny) => {
    const d = defo(ny) * foldAmp(nx);
    // The fold changes shape with depth. Held constant in ny it is a single
    // waveform every bed in the picture is forced to copy, which is the whole
    // reason a section like this reads as a contour map.
    const fold = noise.fbm2(nx * 1.35 + 11.2, ny * 0.95 + 3.1, { octaves: 2, gain: 0.5 });
    const ripple = noise.fbm2(nx * 4.4 + 40.5, ny * 2.4 + 7.7, { octaves: 3, gain: 0.5 });
    return (nx - 0.5) * mood.tilt * defo(ny)
      + (fold * mood.fold + ripple * mood.ripple) * d;
  });
  const pinchF = field(220, 180, (nx, ny) =>
    noise.fbm2(nx * 2.1 + 61.3, ny * 0.5 + 17.9, { octaves: 3, gain: 0.55 }));
  const mottleF = field(300, 240, (nx, ny) =>
    noise.warp2(nx * 3.2 + 5.5, ny * 2.4 + 21.7, { strength: 0.9, octaves: 4, warpFrequency: 0.6 }));
  // Granulation. Pigment that separates as a wash dries does not fade off
  // smoothly - it leaves patches with an edge to them. A second, harder field.
  const blotchF = field(300, 250, (nx, ny) => {
    const a = noise.warp2(nx * 6.5 + 131.7, ny * 5.2 + 55.3, { strength: 0.6, octaves: 3, warpFrequency: 0.9 });
    return smoothstep(a * 1.6 + 0.5) - 0.5;
  });
  // Where a broad wash starved on the tooth. Patchy, not flowing - a warped
  // field here reads as smoke and ruins the paper.
  const dryF = field(300, 250, (nx, ny) => clamp(
    0.5 + 1.05 * noise.fbm2(nx * 9.5 + 201.3, ny * 8.0 + 17.6, { octaves: 4, gain: 0.52 })
    + 0.34 * noise.fbm2(nx * 22.0 + 9.4, ny * 19.0 + 44.1, { octaves: 2 }), 0, 1));
  // Broad washes settle along the bedding, not in curls. A field stretched
  // sideways keeps a large quiet passage reading as sediment rather than smoke.
  const veilF = field(260, 300, (nx, ny) =>
    noise.fbm2(nx * 1.8 + 411.3, ny * 7.5 + 62.1, { octaves: 3, gain: 0.55 })
    + 0.45 * noise.fbm2(nx * 4.6 + 88.9, ny * 21.0 + 7.3, { octaves: 2 })
    + 0.80 * noise.fbm2(nx * 0.85 + 17.4, ny * 2.1 + 33.8, { octaves: 2 }));
  const lamF = field(200, 160, (nx, ny) =>
    0.5 + 0.5 * noise.fbm2(nx * 2.6 + 33.1, ny * 1.8 + 9.4, { octaves: 3 }));
  // Where the surface is worked and where it is left bare. Without this every
  // bed carries its texture edge to edge at one amplitude, which is the single
  // most machine-like thing a picture like this can do. The range is wide on
  // purpose: parts of a quiet field should be very nearly untouched paper.
  const workF = field(260, 210, (nx, ny) => {
    const a = noise.warp2(nx * 2.05 + 88.2, ny * 3.1 + 12.9, { strength: 0.55, octaves: 3, warpFrequency: 0.7 });
    const b = noise.fbm2(nx * 1.1 + 300.5, ny * 1.7 + 12.2, { octaves: 2 });
    return clamp(0.02 + 1.45 * (0.5 + 0.72 * a) * (0.55 + 0.75 * (0.5 + b)), 0, 1.7);
  });

  // Illumination: one soft passage of light, placed off centre, plus a slow
  // fall of tone across the whole field.
  const lightX = rng.range(0.20, 0.36) + (rng.bool() ? 0.42 : 0);
  const lightY = clamp(hp + rng.range(-0.24, -0.04), 0.08, 0.9);
  const lightF = field(240, 200, (nx, ny) => {
    const d = Math.hypot((nx - lightX) / 0.68, (ny - lightY) / 0.58);
    const glow = 1 - smoothstep(clamp(d, 0, 1));
    const slow = noise.fbm2(nx * 1.3 + 77.7, ny * 1.1 + 2.2, { octaves: 3 });
    return 0.88 + 0.19 * glow + 0.12 * slow - 0.09 * ny;
  });

  // Stains that bleed across bedding planes - water finding its way down.
  const blobs = [];
  for (let i = 0, n = 2 + (rng.bool(0.6) ? 1 : 0); i < n; i++) {
    blobs.push({
      x: rng.range(0.08, 0.92),
      y: clamp(hp + rng.gaussian(0, 0.26), 0.06, 0.94),
      rx: rng.range(0.16, 0.40),
      ry: rng.range(0.06, 0.17),
      k: rng.range(0.24, 0.62),
      o: rng.range(0, 90),
    });
  }
  const bleedF = field(260, 220, (nx, ny) => {
    let v = 0;
    for (const b of blobs) {
      const wob = 1 + 0.38 * noise.fbm2(nx * 3.4 + b.o, ny * 3.0 + b.o, { octaves: 3 });
      const d = Math.hypot((nx - b.x) / b.rx, (ny - b.y) / b.ry) * wob;
      const s = 1 - smoothstep(clamp(d, 0, 1));
      v = Math.max(v, s * s * b.k);
    }
    return v;
  });

  // ---------------------------------------------------------------- faults
  const faults = [];
  for (let i = 0; i < mood.faults; i++) {
    faults.push({
      x: 0.14 + (i + rng.range(0.2, 0.8)) / mood.faults * 0.72,
      dip: rng.range(-0.13, 0.13),
      wob: rng.range(0.012, 0.030),
      o: rng.range(0, 70),
      w: rng.range(24.0, 72.0) * S / W,
      throw: rng.range(0.005, 0.014) * (rng.bool() ? 1 : -1),
      top: rng.range(0.10, 0.62),      // where the slip has died away entirely
      span: rng.range(0.14, 0.40),
    });
  }
  const faultX = (f, ny) => f.x + f.dip * (ny - 0.5)
    + f.wob * (noise.noise2(f.o, ny * 2.2 + f.o) + 0.5 * noise.noise2(f.o + 7, ny * 6.5 + f.o));
  const faultW = (f, ny) => smoothstep((ny - f.top) / f.span);

  /** Canvas position -> the REGIONAL stratigraphic coordinate (the fold only). */
  const uAt = (nx, ny) => {
    let u = hp + (ny - hp) * (1 + mood.pinch * pinchF.at(nx, ny));
    u += warpF.at(nx, ny);
    for (let i = 0; i < faults.length; i++) {
      const f = faults[i];
      const side = smoothstep((nx - faultX(f, ny)) / f.w + 0.5);
      u += f.throw * side * faultW(f, ny);
    }
    return u;
  };

  /** Inverse of the above along y, by three Newton steps (the slope is ~1). */
  const yForU = (uTarget, nx) => {
    let ny = uTarget;
    for (let i = 0; i < 3; i++) ny -= uAt(nx, ny) - uTarget;
    return ny * H;
  };

  // ----------------------------------------------------------------- beds
  const U_LO = -0.26, U_HI = 1.26;
  const bands = [];
  let packetId = 0;
  const toneWave = rng.range(0, 40);
  const toneSwing = rng.range(0.14, 0.26);
  const depthTone = (u) => clamp(
    lerp(mood.depthLo, mood.depthHi, clamp(u, 0, 1))
    + toneSwing * noise.noise2(u * 2.9 + toneWave, 1.7)
    + toneSwing * 0.45 * noise.noise2(u * 6.8 + toneWave, 4.4), 0.02, 0.98);

  const pushBand = (u0, u1, opts = {}) => {
    const mid = (u0 + u1) / 2;
    const th = u1 - u0;
    let tone = opts.tone;
    if (tone == null) {
      tone = depthTone(mid) + rng.gaussian(0, 0.09);
      if (rng.bool(0.14)) tone += rng.bool() ? 0.34 : -0.30;
    }
    tone = clamp(tone, 0.015, 0.985);
    const graded = clamp(tone + (opts.graded != null ? opts.graded : rng.range(-0.20, 0.07)), 0.01, 0.99);
    const quiet = !!opts.quiet;
    const b = {
      u0, u1, mid, th, quiet, pk: packetId, hair: th < 0.016,
      tone,
      c0: earth.at(tone),
      c1: earth.at(graded),
      accent: false,
      alpha: opts.alpha != null ? opts.alpha
        : quiet ? rng.range(0.40, 0.62)
          : clamp(rng.range(0.74, 0.97) - (th > 0.09 ? 0.10 : 0), 0.2, 0.98),
      mottle: quiet ? rng.range(0.18, 0.30) : rng.range(0.05, 0.20),
      // Pigment settles to the foot of a wash and leaves the top edge starved.
      pool: th > 0.03 ? rng.range(0.04, 0.15) : 0,
      blotch: rng.range(0.03, 0.15) * (th > 0.03 ? 1.4 : 0.5),
      // Coverage modulation is reserved for the mineral seams; ordinary beds
      // pinch out geometrically now, which is the honest way to do it.
      lens: 0, lensO: rng.range(0, 90), lensF: rng.range(1.6, 4.2),
      lensK: 0.7, lensB: 0.55, under: null, swell: 0,
      // Dry brush: where a broad wash starved, the tooth of the paper takes it
      // and the colour lifts. Only broad, quiet beds are laid down that way.
      // Dry brush belongs on a pale bed of moderate size. A threshold-gated
      // second colour across a large field is camouflage, not painting; the
      // variation in a broad wash comes from its veils and its tooth instead.
      skip: (!quiet && th > 0.04 && th < 0.24 && !opts.accent && tone > 0.52)
        ? rng.range(0.05, 0.12) * (tone - 0.52) * 2.1 : 0,
      dry: null,
      lam: 0, lamFreq: 0, lamPhase: rng.range(0, TAU),
      grain: 0, grainF: 0,
      streak: 0, streakF: rng.range(0.003, 0.022), streakY: rng.range(0.030, 0.230),
      grit: 0, gritScale: 1, gritAlpha: 0, gritCol: null,
      gCx: 0.5, gW: 0.3, gO: 0,
      // Wet edges: a rim of pooled pigment, and a bed that bleeds downward past
      // its own boundary. Both are set deliberately on a few beds, not by rule.
      veil: 0,
      rim: 0, rimW: 0.006, rimF: 3.0, rimO: 0, rimAt: 'bot',
      bleed: 0, bleedF: 3.0, bleedO: 0,
      crisp: 0, line: 0,
      softTop: 0, softBot: 0,
      // Per-boundary surface shape, filled in below.
      sA: 0, sF: 1, sO: 0, sA2: 0, sF2: 4, sO2: 0,
    };
    // Character. Every bed has one dominant habit, not a blend of all of them.
    let char = opts.char;
    if (!char) {
      char = quiet ? 'quiet' : rng.weighted(
        [{ c: 'lam', w: 1.0 }, { c: 'gran', w: 1.1 }, { c: 'wash', w: 1.0 }, { c: 'smooth', w: 0.7 }],
        (o) => o.w).c;
    }
    b.char = char;
    if (char === 'lam') {
      b.lam = rng.range(0.022, 0.060);
      b.lamFreq = rng.range(36, 105);
      b.grain = rng.range(0.010, 0.022);
      b.grainF = rng.range(0.09, 0.22);
    } else if (char === 'gran') {
      b.grain = rng.range(0.024, 0.048);
      b.grainF = rng.range(0.11, 0.30);
    } else if (char === 'wash') {
      b.streak = rng.range(0.012, 0.030);
      b.grain = rng.range(0.008, 0.017);
      b.grainF = rng.range(0.05, 0.14);
      b.veil = rng.range(0.05, 0.11);
    } else if (char === 'quiet') {
      // A very broad field carries its variation along the bedding, and the
      // curled granulation is dialled right back or it turns into smoke.
      b.veil = rng.range(0.13, 0.23);
      if (th > 0.40) { b.mottle *= 0.34; b.blotch *= 0.45; b.veil *= 1.30; }
      // A large quiet passage still has to be a painted surface. Ghost bedding
      // that surfaces only where the wash was worked, and a drift of grains.
      b.streak = rng.range(0.010, 0.022);
      b.grain = rng.range(0.008, 0.016);
      b.grainF = rng.range(0.05, 0.13);
      b.lam = rng.range(0.008, 0.016);
      b.lamFreq = rng.range(9, 22);
      b.pool = rng.range(0.06, 0.16);
      b.blotch = rng.range(0.06, 0.14);
    } else {
      b.grain = rng.range(0.006, 0.013);
      b.grainF = rng.range(0.05, 0.15);
      b.mottle *= 1.5;
      b.veil = rng.range(0.04, 0.09);
    }
    // Anything broad enough to read as a mass has to be worked, or it is an
    // airbrushed panel with a shape cut out of it.
    if (th > 0.075 && !quiet) {
      b.veil = Math.max(b.veil, rng.range(0.10, 0.19));
      b.blotch = Math.max(b.blotch, rng.range(0.11, 0.21));
      b.pool = Math.max(b.pool, rng.range(0.10, 0.19));
      b.streak = Math.max(b.streak, rng.range(0.012, 0.026));
    }
    // Edge softness for the plane at the TOP of this bed.
    const soft = opts.softTop != null ? opts.softTop : rng.weighted(
      [{ v: rng.range(1.2, 2.6), w: 3.0 },      // crisp
        { v: rng.range(4, 12), w: 2.2 },        // firm
        { v: rng.range(18, 46), w: 1.5 },       // diffuse
        { v: rng.range(60, 140), w: 0.7 }],     // dissolved
      (o) => o.w).v * mood.soft;
    b.softTop = soft * RU;
    bands.push(b);
    return b;
  };

  /**
   * Beds do not arrive one at a time and independently. They arrive in packets -
   * a run of fine laminae, a single massive bed, a graded set fining upward -
   * and it is the contrast BETWEEN packets that gives a section its rhythm.
   */
  const emitPacket = (u, room) => {
    packetId++;
    const kind = rng.weighted([
      { t: 'laminae', w: 2.6 * mood.hairBias },
      { t: 'graded', w: 1.5 },
      { t: 'rubble', w: 1.4 },
      { t: 'massive', w: 1.5 },
      { t: 'wash', w: 1.3 },
    ], (o) => o.w).t;
    let centre = depthTone(u) + rng.gaussian(0, 0.08);
    if (rng.bool(0.42)) centre += rng.bool() ? rng.range(0.20, 0.42) : -rng.range(0.20, 0.42);
    centre = clamp(centre, 0.03, 0.97);
    const put = (th, opts) => {
      const t = Math.min(th, room);
      if (t < 0.0016) return false;
      pushBand(u, u + t, opts);
      u += t; room -= t;
      return room > 0.0016;
    };

    if (kind === 'laminae') {
      const n = 4 + rng.int(0, 11);
      const swing = rng.range(0.06, 0.20);
      const inner = rng.range(1.1, 3.0);
      const lf = rng.range(50, 130);
      for (let i = 0; i < n; i++) {
        const dark = i % 2 === 0;
        const ok = put(rng.range(0.0035, 0.014), {
          tone: centre + (dark ? -swing : swing) * rng.range(0.6, 1.2),
          char: dark ? 'lam' : rng.bool(0.6) ? 'gran' : 'lam',
          softTop: i === 0 ? undefined : inner,
        });
        bands[bands.length - 1].lamFreq = lf * rng.range(0.85, 1.15);
        if (!ok) return u;
      }
    } else if (kind === 'graded') {
      const n = 3 + rng.int(0, 3);
      let th = rng.range(0.045, 0.095);
      for (let i = 0; i < n; i++) {
        const ok = put(th, {
          tone: centre - 0.10 + (i / n) * 0.22,
          graded: rng.range(-0.20, -0.06),
          char: i === 0 ? 'gran' : rng.bool(0.5) ? 'gran' : 'wash',
          softTop: i === 0 ? rng.range(1.2, 4) : rng.range(6, 26),
        });
        if (!ok) return u;
        th *= rng.range(0.5, 0.72);
      }
    } else if (kind === 'rubble') {
      const n = 2 + rng.int(0, 3);
      for (let i = 0; i < n; i++) {
        const ok = put(rng.range(0.026, 0.070), {
          tone: centre + rng.gaussian(0, 0.05),
          char: 'gran',
          softTop: rng.range(1.4, 7),
        });
        if (!ok) return u;
      }
    } else if (kind === 'massive') {
      put(rng.range(0.085, 0.175), {
        tone: centre,
        char: rng.bool(0.55) ? 'wash' : 'smooth',
        softTop: rng.bool(0.5) ? rng.range(1.2, 5) : rng.range(20, 70),
        alpha: rng.range(0.66, 0.92),
      });
    } else {
      const n = 1 + rng.int(0, 1);
      for (let i = 0; i < n; i++) {
        const ok = put(rng.range(0.045, 0.110), {
          tone: centre + rng.gaussian(0, 0.05),
          char: 'wash',
          softTop: rng.range(16, 90),
        });
        if (!ok) return u;
      }
    }
    return u;
  };

  let keyIdx = 0;
  let stringerU = null;
  {
    const quietAbove = mood.quietSide === 'above';
    let u = U_LO;
    let guard = 0;
    const packUntil = (limit) => {
      while (u < limit - 0.003 && guard++ < 240) {
        const before = u;
        u = emitPacket(u, Math.max(0.002, limit - u));
        if (u <= before + 1e-9) u = before + 0.004;
      }
      u = Math.min(u, limit);
    };
    const putQuiet = (u0, u1) => {
      pushBand(u0, u1, {
        quiet: true, tone: mood.quietTone,
        softTop: rng.range(10, 50), alpha: rng.range(0.80, 0.94),
      });
    };

    if (quietAbove) {
      if (mood.openTop) { putQuiet(U_LO, hp); u = hp; }
      else { packUntil(hp - mood.quietThick); putQuiet(u, hp); u = hp; }
    } else {
      packUntil(hp);
    }

    // The horizon itself: the most emphatic plane in the picture.
    keyIdx = bands.length;
    const key = pushBand(hp, hp + mood.keyThick, {
      tone: mood.keyTone, alpha: 0.985, softTop: rng.range(1.0, 1.8),
      char: rng.bool(0.5) ? 'wash' : 'smooth',
    });
    key.crisp = 1; key.line = 1;
    // The horizon carries the weight of the picture. A palette whose ramp has
    // no true dark in it still has to produce one here.
    if (mood.keyTone < 0.30) {
      key.c0 = mixLinear(key.c0, deep, 0.56);
      key.c1 = mixLinear(key.c1, deep, 0.46);
    }
    key.mottle = rng.range(0.22, 0.34);
    key.streak = rng.range(0.016, 0.030);
    key.streakF = rng.range(0.004, 0.011);
    key.grain = rng.range(0.030, 0.052);
    key.grainF = rng.range(0.10, 0.26);
    key.blotch = rng.range(0.10, 0.20);
    key.pool = rng.range(0.10, 0.20);
    u = hp + mood.keyThick;

    if (!quietAbove) {
      const end = mood.openBot ? U_HI : Math.min(U_HI, u + mood.quietThick);
      putQuiet(u, end);
      // One thin stringer low in the long silence, drawn later as a mark: a
      // field with nothing at all in it is an empty panel, but splitting the
      // wash in two to get the line would restart its gradient.
      if (mood.openBot && end - u > 0.5) stringerU = u + (end - u) * rng.range(0.50, 0.70);
      u = end;
    }
    if (u < U_HI - 0.003) packUntil(U_HI);
    if (bands[bands.length - 1].u1 < U_HI) {
      const last = bands[bands.length - 1];
      last.u1 = U_HI; last.th = U_HI - last.u0; last.mid = (last.u0 + U_HI) / 2;
    }
  }

  // Soft edges are a property of the plane, shared by the beds either side, and
  // may not eat more than about half of either bed.
  const fixSoft = () => {
    for (let i = 0; i < bands.length; i++) {
      const b = bands[i], prev = bands[i - 1];
      let s = b.softTop;
      if (prev) s = Math.min(s, prev.th * 0.9);
      s = Math.min(s, b.th * 0.9);
      b.softTop = Math.max(s, 0.9 * RU);
    }
    for (let i = 0; i < bands.length; i++) {
      bands[i].softBot = i + 1 < bands.length ? bands[i + 1].softTop : bands[i].softTop;
    }
  };
  fixSoft();

  // The mineral seam. Not a stripe of colour laid over the picture but a thin
  // bed cut INTO an existing one, and cut discontinuously: mineral collects in
  // lenses and pinches out to nothing between them.
  const seams = [];
  {
    const order = [];
    for (let i = 1; i < bands.length - 1; i++) {
      const b = bands[i];
      if (b.quiet || b.crisp || b.th < 0.030) continue;
      if (b.mid < 0.06 || b.mid > 0.96) continue;
      order.push({ i, near: Math.abs(b.mid - hp) });
    }
    order.sort((a, c) => a.near - c.near);
    const picks = [];
    for (const o of order) {
      if (picks.some((p) => Math.abs(bands[p].mid - bands[o.i].mid) < 0.13)) continue;
      picks.push(o.i);
      if (picks.length >= mood.seams) break;
    }
    picks.sort((a, c) => c - a);   // splice from the bottom up so indices hold
    let rank = picks.length - 1;
    for (const idx of picks) {
      const host = bands[idx];
      const th = rng.range(2.6, 6.5) * RU * (rank === 0 ? 1.15 : 0.80);
      const at = host.u0 + host.th * rng.range(0.25, 0.7);
      const strength = rank === 0 ? rng.range(0.60, 0.76) : rng.range(0.36, 0.52);
      const lower = {
        ...host, u0: at + th, u1: host.u1, th: host.u1 - at - th,
        mid: (at + th + host.u1) / 2, softTop: 2.2 * RU, lensO: rng.range(0, 90),
      };
      const seam = {
        ...host,
        u0: at, u1: at + th, th, mid: at + th / 2,
        accent: true,
        c0: mixLinear(host.c0, mixLinear(accent, deep, 0.30), strength),
        c1: mixLinear(host.c1, mixLinear(accent, deep, 0.44), strength * 0.85),
        alpha: 0.97,
        lam: 0, streak: 0, grit: 0, rim: 0, bleed: 0, line: 0,
        grain: rng.range(0.020, 0.038),
        grainF: rng.range(0.16, 0.40),
        mottle: 0.12,
        // Present over a minority of the width, and thicker where it is present.
        lens: rank === 0 ? rng.range(0.62, 0.78) : rng.range(0.82, 0.94),
        lensK: rng.range(1.5, 2.4),
        lensB: rank === 0 ? rng.range(-0.20, 0.06) : rng.range(-0.45, -0.15),
        swell: rank === 0 ? rng.range(0.28, 0.46) : rng.range(0.38, 0.66),
        lensF: rng.range(1.5, 3.2),
        lensO: rng.range(0, 90),
        softTop: rng.range(1.6, 3.2) * RU,
        softBot: rng.range(2.4, 6.0) * RU,
        crisp: 0,
      };
      seam.under = mixLinear(host.c1, lower.c0, 0.5);
      host.u1 = at; host.th = at - host.u0; host.mid = (host.u0 + at) / 2;
      bands.splice(idx + 1, 0, seam, lower);
      seams.push(seam);
      rank--;
    }
    for (let i = 0; i < bands.length; i++) {
      bands[i].softBot = i + 1 < bands.length ? bands[i + 1].softTop : bands[i].softBot;
    }
  }

  const NB = bands.length;

  // ================================================ per-boundary surfaces
  /*
   * Boundary i is the top of bands[i]. Each carries its own low-frequency shape
   * with an amplitude set by the thinner of the two beds it separates, so beds
   * genuinely swell and starve against each other. Where a surface catches the
   * one above it, the running maximum truncates it: the bed between them ends,
   * angularly, and the bed below subcrops against the surface above. Two of
   * these surfaces are unconformities - everything older than them is tilted -
   * which is what cuts the older beds off one after another across the picture.
   */
  for (let i = 0; i < NB; i++) {
    const b = bands[i], prev = bands[i - 1];
    const thin = Math.min(b.th, prev ? prev.th : b.th);
    // The amplitude is set by the THINNER of the two beds, so a bed swells and
    // starves against its neighbours by a fraction of its own thickness. A fat
    // neighbour must not be allowed to inflate it: a hairline lamina next to a
    // massive bed would otherwise wander into a wedge the size of the mass.
    const big = Math.min(Math.max(b.th, prev ? prev.th : b.th), thin * 4 + 0.015);
    b.sA = clamp(thin * rng.range(0.50, 1.45) + big * 0.028, 0.0016, 0.034);
    b.sF = rng.range(0.60, 3.8);
    b.sO = rng.range(0, 900);
    b.sA2 = b.sA * rng.range(0.12, 0.45);
    b.sF2 = rng.range(3.4, 9.5);
    b.sO2 = rng.range(0, 900);
    // Every surface takes the regional fold at its own gain, and some take it
    // negatively. Beds therefore thicken over the crest where their neighbours
    // thin, which is how folded ground actually behaves - and it is the only
    // way a stack of beds sharing one fold stops reading as nested contours.
    b.sFold = clamp(thin * rng.range(0.9, 2.6), 0.0012, 0.030)
      * rng.gaussian(0, 1) * (rng.bool(0.5) ? 1 : 1.6);
  }
  // The horizon is the one plane that must stay legible across the whole width.
  if (bands[keyIdx]) {
    bands[keyIdx].sA *= 0.35; bands[keyIdx].sA2 *= 0.4; bands[keyIdx].sFold *= 0.4;
  }
  // A seam is a single thin thing: its two surfaces must stay near enough to
  // parallel that it survives as a seam rather than being swallowed whole.
  for (let i = 0; i < NB; i++) {
    if (!bands[i].accent) continue;
    for (const j of [i, i + 1]) {
      if (j >= NB) continue;
      bands[j].sA *= 0.45; bands[j].sA2 *= 0.5; bands[j].sFold *= 0.30;
    }
  }

  const unconfs = [];
  {
    const cands = [];
    for (let i = 2; i < NB - 3; i++) {
      const b = bands[i], prev = bands[i - 1];
      if (b.u0 < 0.04 || b.u0 > 0.94) continue;
      // Tilting the whole section under a broad silence just skews the silence.
      if (b.quiet || prev.quiet || prev.th > 0.24) continue;
      cands.push(i);
    }
    const wanted = mood.unconfs;
    // The horizon is always one of them when there is section beneath it.
    if (keyIdx > 1 && keyIdx < NB - 3 && bands[keyIdx].u0 > 0.02 && bands[keyIdx].u0 < 0.95) {
      unconfs.push({ k: keyIdx + 1, tilt: mood.unconfTilt * (rng.bool() ? 1 : -1), o: rng.range(0, 60), amp: rng.range(0.010, 0.026) });
    }
    let guard = 0;
    while (unconfs.length < wanted && cands.length && guard++ < 60) {
      const k = rng.pick(cands);
      if (unconfs.some((v) => Math.abs(bands[v.k].u0 - bands[k].u0) < 0.14)) continue;
      unconfs.push({
        k, tilt: mood.unconfTilt * rng.range(0.7, 1.25) * (rng.bool() ? 1 : -1),
        o: rng.range(0, 60), amp: rng.range(0.008, 0.024),
      });
      bands[k].line = Math.max(bands[k].line, 0.85);
      if (bands[k - 1]) bands[k - 1].softTop = Math.min(bands[k - 1].softTop, 3 * RU);
    }
    unconfs.sort((a, c) => a.k - c.k);
  }

  const foldPhase2 = rng.range(0, 40);
  const foldShape = (nx) =>
    noise.fbm2(nx * 1.25 + foldPhase2, 2.9, { octaves: 2, gain: 0.5 })
    + 0.5 * noise.fbm2(nx * 3.4 + foldPhase2, 8.1, { octaves: 2 });
  const dispAt = (i, nx) => {
    const b = bands[i];
    let d = b.sA * noise.noise2(nx * b.sF + b.sO, b.sO * 0.37 + 4.1)
      + b.sA2 * noise.noise2(nx * b.sF2 + b.sO2, b.sO2 * 0.21 + 9.3)
      + b.sFold * foldShape(nx);
    for (let k = 0; k < unconfs.length; k++) {
      const uc = unconfs[k];
      if (i < uc.k) continue;
      d += uc.tilt * (nx - 0.5)
        + uc.amp * noise.noise2(nx * 1.7 + uc.o, uc.o * 0.5 + 2.2);
    }
    return d;
  };

  const NXS = 2048;
  const BND = new Float32Array(NB * NXS);
  for (let j = 0; j < NXS; j++) {
    const nx = j / (NXS - 1);
    let prev = -1e9;
    for (let i = 0; i < NB; i++) {
      let v = bands[i].u0 + dispAt(i, nx);
      if (v < prev) v = prev;
      BND[i * NXS + j] = v;
      prev = v;
    }
  }
  /** Boundary i at an arbitrary nx (linear - the truncation kinks must stay sharp). */
  const bU = (i, nx) => {
    const f = (nx < 0 ? 0 : nx > 1 ? 1 : nx) * (NXS - 1);
    const j0 = f | 0, j1 = j0 + 1 < NXS ? j0 + 1 : j0, t = f - j0;
    const o = i * NXS;
    return BND[o + j0] + (BND[o + j1] - BND[o + j0]) * t;
  };
  /** Does bed i exist at all at this column? */
  const thAt = (i, nx) => (i + 1 < NB ? bU(i + 1, nx) : U_HI + 1) - bU(i, nx);
  /** y of boundary i at nx. */
  const yOfB = (i, nx) => yForU(bU(i, nx), nx);

  // ------------------------------------------------------------- the scour
  // One event in the picture that runs across the beds instead of with them:
  // a channel cut down through what was already there, filled with something
  // else. Broad and shallow, so it reads as a surface and not as a hole.
  let channel = null;
  if (mood.scour) {
    const cands = [];
    for (let i = 2; i < NB - 4; i++) {
      const b = bands[i];
      if (b.u0 < 0.10 || b.u0 > 0.86) continue;
      if (Math.abs(b.u0 - hp) < 0.03) continue;
      let fine = 0, span = 0;
      for (let k = i; k < NB && span < 0.10; k++) { fine += bands[k].th < 0.035 ? 1 : -1.4; span += bands[k].th; }
      if (fine <= 0) continue;
      cands.push({ i, w: 1 + 2.4 / (0.16 + Math.abs(b.u0 - hp)) });
    }
    if (cands.length) {
      const pick = rng.weighted(cands, (c) => c.w);
      const cx = rng.bool() ? rng.range(0.16, 0.36) : rng.range(0.64, 0.86);
      const hw = rng.range(0.28, 0.50);
      const depth = rng.range(0.070, 0.140);
      const skew = rng.range(0.55, 1.8);
      const o = rng.range(0, 60);
      const host = bands[pick.i];
      const away = clamp(host.tone > 0.5 ? host.tone - rng.range(0.24, 0.42)
        : host.tone + rng.range(0.22, 0.40), 0.04, 0.96);
      const fill = [];
      const nf = 3 + rng.int(0, 3);
      let v = 0;
      for (let i = 0; i < nf; i++) {
        const th = i === nf - 1 ? 1 - v : (1 - v) * rng.range(0.25, 0.55);
        const tone = i === nf - 1
          ? clamp(host.tone + rng.gaussian(0, 0.06), 0.03, 0.97)
          : clamp(away + (i / nf) * rng.range(0.08, 0.22) + rng.gaussian(0, 0.04), 0.03, 0.97);
        fill.push({
          v0: v, v1: v + th,
          c0: earth.at(tone), c1: earth.at(clamp(tone - rng.range(0.02, 0.14), 0, 1)),
          tone,
          grain: rng.range(0.016, 0.042),
          grainF: rng.range(0.10, 0.30),
          streak: i === nf - 1 ? rng.range(0.010, 0.024) : 0,
          lam: 0, lamFreq: 0, lamPhase: rng.range(0, TAU),
          mottle: rng.range(0.06, 0.18),
          lens: 0, lensF: 2, lensO: 0, u0: 0, mid: 0.5, rim: 0, skip: 0,
          pool: rng.range(0.04, 0.14), blotch: rng.range(0.04, 0.12),
          alpha: i === nf - 1 ? rng.range(0.82, 0.95) : 0.97,
          th: 1,
        });
        v += th;
      }
      channel = {
        idx: pick.i, cx, hw, depth, skew, o, fill,
        x0: Math.max(0, cx - hw), x1: Math.min(1, cx + hw),
        soft: rng.range(1.4, 3.4) * RU,
        lagCol: earth.at(clamp(away - 0.18, 0, 1)),
        cut(nx) {
          let q = (nx - this.cx) / this.hw;
          q = q < 0 ? q * this.skew : q / this.skew;
          if (q <= -1 || q >= 1) return 0;
          const wob = 1 + 0.34 * noise.noise2(nx * 4.0 + this.o, 2.2 + this.o)
            + 0.16 * noise.noise2(nx * 11.0 + this.o, 7.7);
          const a = 1 - q * q;
          return this.depth * a * Math.sqrt(a) * Math.max(0, wob);
        },
      };
    }
  }

  for (const b of bands) {
    if (b.skip > 0) {
      b.dry = earth.at(clamp(b.tone + rng.range(0.10, 0.22), 0, 1));
      if (b.quiet) b.dry = mixLinear(b.dry, pale, 0.10);
    }
  }

  // -------------------------------------------------------------- wet edges
  // Two or three planes in each picture carry a tidemark - pigment run down to
  // the foot of a wash and dried there in a dark rim - and one or two beds are
  // allowed to bleed downward past their own boundary in irregular fingers.
  {
    const cand = [];
    for (let i = 1; i < NB - 1; i++) {
      const b = bands[i];
      if (b.accent || b.th < 0.024) continue;
      if (b.u1 < 0.03 || b.u0 > 0.97) continue;
      cand.push(i);
    }
    // Prefer planes with room either side of them - a tidemark on a hairline
    // is invisible, and a bleed needs somewhere to bleed into.
    cand.sort((a, c) => bands[c].th - bands[a].th);
    const shuffled = rng.shuffle(cand.slice(0, Math.max(6, (cand.length * 0.6) | 0)));
    for (const i of shuffled.slice(0, 3)) {
      const b = bands[i];
      b.rim = rng.range(0.24, 0.46);
      b.rimW = rng.range(3.5, 11.0) * RU;
      b.rimF = rng.range(1.6, 4.5);
      b.rimO = rng.range(0, 80);
      b.rimAt = rng.bool(0.75) ? 'bot' : 'top';
    }
    for (const i of shuffled.slice(3, 5)) {
      const b = bands[i];
      const below = bands[i + 1];
      if (!below || below.accent) continue;
      b.bleed = Math.min(below.th * rng.range(0.45, 0.95), rng.range(18, 60) * RU);
      b.bleedF = rng.range(2.2, 6.0);
      b.bleedO = rng.range(0, 80);
      b.bleedCol = mixLinear(b.c1, earth.at(clamp(b.tone - 0.16, 0, 1)), 0.5);
    }
  }

  // ------------------------------------------------------------------ grit
  // Two or three beds per picture, each at its own grain size, each present in
  // one part of its bed and absent in the rest. Not a garnish on every edge.
  {
    const cand = bands.filter((b) => b.th > 0.020 && b.u1 > -0.02 && b.u0 < 1.02 && !b.accent);
    const sizes = rng.shuffle([0.55, 0.95, 1.65, 2.6]);
    const chosen = rng.shuffle(cand.slice()).slice(0, mood.gritBeds);
    for (let i = 0; i < chosen.length; i++) {
      const b = chosen[i];
      b.grit = rng.range(0.55, 1.0);
      b.gritScale = sizes[i % sizes.length];
      b.gritAlpha = rng.range(0.10, 0.26) / Math.sqrt(b.gritScale);
      b.gCx = rng.range(0.05, 0.95);
      b.gW = rng.range(0.12, 0.32);
      b.gO = rng.range(0, 90);
      b.gritCol = rng.bool(0.55)
        ? earth.at(clamp(b.tone - rng.range(0.18, 0.38), 0, 1))
        : earth.at(clamp(b.tone + rng.range(0.18, 0.38), 0, 1));
    }
  }

  // ---------------------------------------------------------------- blooms
  // A backrun: a wash that flooded back into a drying one and dried with a hard
  // edge and a bright interior. Placed deliberately in the dark passages, where
  // the light coming up through the pigment is the whole point.
  const bloomSpecs = [];
  {
    const cand = [];
    for (let i = 0; i < NB; i++) {
      const b = bands[i];
      if (b.th < 0.055 || b.accent || b.tone > 0.55) continue;
      if (b.mid < 0.05 || b.mid > 0.95) continue;
      cand.push({ b, w: (1.15 - b.tone) * (1.15 - b.tone) * Math.min(b.th, 0.3) });
    }
    for (let i = 0; i < mood.blooms && cand.length; i++) {
      const c = rng.weighted(cand, (o) => o.w);
      const nx = rng.range(0.16, 0.86);
      const ny = clamp(yForU(c.b.u0 + c.b.th * rng.range(0.25, 0.75), nx) / H, 0.13, 0.83);
      bloomSpecs.push({
        x: nx, y: ny,
        rx: rng.range(0.10, 0.22), ry: rng.range(0.026, 0.070),
        k: rng.range(0.55, 1.0), o: rng.range(0, 70),
      });
    }
  }
  const bloomF = bloomSpecs.length ? field(340, 280, (nx, ny) => {
    let v = 0;
    for (const s of bloomSpecs) {
      // Feathered and lobed, the way a wash floods back into a drying one.
      // A smooth ellipse here reads as an airbrushed lozenge.
      const w = 1 + 0.58 * noise.fbm2(nx * 3.2 + s.o, ny * 2.7 + s.o, { octaves: 5, gain: 0.58 })
        + 0.26 * noise.fbm2(nx * 8.0 + s.o, ny * 6.9 + s.o, { octaves: 3 });
      const d = Math.hypot((nx - s.x) / s.rx, (ny - s.y) / s.ry) * Math.max(0.3, w);
      const core = 1 - smoothstep(clamp((d - 0.05) / 1.10, 0, 1));
      const rim = Math.exp(-((d - 1.00) * (d - 1.00)) / 0.16);
      const val = (core * 1.05 - rim * 0.30) * s.k;
      if (Math.abs(val) > Math.abs(v)) v = val;
    }
    return v;
  }) : null;
  const bloomCol = mixLinear(earth.at(0.58), accent, 0.40);
  const bloomRim = mixLinear(earth.at(0.10), accent, 0.18);

  // ------------------------------------------------- per-column boundaries
  const colB = new Float32Array(NB * W);   // [x * NB + i]
  for (let x = 0; x < W; x++) {
    const f = (x / (W - 1 || 1)) * (NXS - 1);
    const j0 = f | 0, j1 = j0 + 1 < NXS ? j0 + 1 : j0, t = f - j0;
    const o = x * NB;
    for (let i = 0; i < NB; i++) {
      const p = i * NXS;
      colB[o + i] = BND[p + j0] + (BND[p + j1] - BND[p + j0]) * t;
    }
  }
  const bandIndexAt = (u, nx) => {
    let lo = 0, hi = NB - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (bU(mid, nx) <= u) lo = mid; else hi = mid - 1;
    }
    return lo;
  };

  progress(0.05, 'ground');

  // ============================================================== 1. ground
  // The ground has to be a plausible thing to see through the wash above it.
  const groundBase = mixLinear(earth.at(clamp(mood.quietTone + 0.10, 0, 1)), pale,
    mood.openTop ? 0.12 : 0.30);
  const groundDeep = earth.at(clamp(mood.quietTone - 0.34, 0, 1));
  const washCol = mixLinear(earth.at(0.42), accent, 0.10);
  surface.fillFn((x, y, out) => {
    const nx = x / W, ny = y / H;
    const m = mottleF.at(nx, ny);
    let t = clamp(0.5 + 0.5 * m, 0, 1);
    let r = lerp(groundBase.r, groundDeep.r, t * 0.55);
    let g = lerp(groundBase.g, groundDeep.g, t * 0.55);
    let b = lerp(groundBase.b, groundDeep.b, t * 0.55);
    const wash = clamp(0.35 + 0.65 * mottleF.at(1 - nx, ny * 0.6 + 0.2), 0, 1) * 0.35;
    r = lerp(r, washCol.r, wash); g = lerp(g, washCol.g, wash); b = lerp(b, washCol.b, wash);
    const li = lightF.at(nx, ny);
    out[0] = r * li; out[1] = g * li; out[2] = b * li;
  });

  progress(0.15, 'beds');

  // ================================================================ 2. beds
  const tmp = [0, 0, 0];
  /** Colour of bed b at stratigraphic position u, given its LOCAL top and thickness. */
  const colOf = (b, u, top, th, nx, ny, xr, yr, out) => {
    const t = th > 1e-9 ? clamp((u - top) / th, 0, 1) : 0;
    let r = b.c0.r + (b.c1.r - b.c0.r) * t;
    let g = b.c0.g + (b.c1.g - b.c0.g) * t;
    let bl = b.c0.b + (b.c1.b - b.c0.b) * t;
    let mul = 1;
    const work = workF.at(nx, ny);
    if (b.mottle > 0) mul += b.mottle * mottleF.at(nx, ny);
    if (b.veil > 0) mul += b.veil * veilF.at(nx, ny);
    if (b.pool > 0) {
      mul *= 1 - b.pool * smoothstep((t - 0.62) / 0.34) + 0.55 * b.pool * (1 - smoothstep(t / 0.16));
    }
    if (b.blotch > 0) mul += b.blotch * (0.35 + 1.3 * work) * blotchF.at(nx, ny);
    // A tidemark: pigment that ran to the foot of the wash and dried there.
    if (b.rim > 0) {
      const gate = clamp(0.30 + 1.5 * noise.noise2(nx * b.rimF + b.rimO, b.rimO * 0.31 + 5.5), 0, 1);
      const d = (b.rimAt === 'bot' ? (1 - t) : t) * th / b.rimW;
      mul *= 1 - b.rim * gate * (1 - smoothstep(d))
        + 0.30 * b.rim * gate * smoothstep((d - 1.1) / 1.6) * (1 - smoothstep((d - 3.2) / 2.0));
    }
    let dryK = 0;
    if (b.skip > 0 && b.dry) dryK = b.skip * smoothstep((dryF.at(nx, ny) - 0.42) / 0.34) * (0.4 + 0.9 * work);
    if (b.lam > 0) {
      const amp = b.lam * work * (0.20 + 1.0 * lamF.at(nx, ny));
      mul += amp * Math.sin(u * b.lamFreq * TAU + b.lamPhase + 3.0 * mottleF.at(nx, ny));
    }
    if (b.streak > 0) {
      // Capped hard: an uncapped work^2 turns a wash into corduroy.
      const w2 = Math.min(work * work * 1.1, 1.15);
      mul += b.streak * 7.5 * w2 * (
        noise.noise2(xr * b.streakF + 3.3, yr * b.streakY + b.lamPhase)
        + 0.55 * noise.noise2(xr * b.streakF * 0.31 + 21.7, yr * b.streakY * 2.8 + 5.5));
    }
    if (b.grain > 0) {
      mul += b.grain * 11.0 * clamp(1.15 * work - 0.16, 0, 1.35)
        * noise.noise2(xr * b.grainF, yr * b.grainF * 1.9 + 12.0);
    }
    if (mul < 0.25) mul = 0.25;
    out[0] = r * mul; out[1] = g * mul; out[2] = bl * mul;
    // A broad wash is not laid down evenly. Where the surface was barely
    // worked the paper comes through it; where it was worked it covers.
    const cover = 1;
    if (dryK > 0) {
      out[0] += (b.dry.r * mul - out[0]) * dryK;
      out[1] += (b.dry.g * mul - out[1]) * dryK;
      out[2] += (b.dry.b * mul - out[2]) * dryK;
    }
    if (b.lens <= 0 || !b.under) return b.alpha * cover;
    // Mineral lenses: present over a minority of the length, thick where present.
    const q = noise.noise2(nx * b.lensF + b.lensO, b.mid * 9 + b.lensO)
      + 0.45 * noise.noise2(nx * b.lensF * 2.7 + b.lensO, 3.3);
    let f = 1 - b.lens * (1 - smoothstep(q * b.lensK + b.lensB));
    if (b.swell > 0) {
      // Thickness follows presence. The noise term must not carry a floor of
      // its own, or the seam reappears at full thickness in the very places
      // the lens says it has pinched out - which is what turns a deposit into
      // a stroked line running the whole width of the picture.
      const w = clamp(1.9 * f - 0.55
        + 0.35 * noise.noise2(nx * b.lensF * 1.7 + 9.1, 1.9), 0, 1.4);
      // Fray the ends: a lens that tapers to a clean point reads as vector art.
      const d = Math.abs(t - 0.5) * 2
        * (1 + 0.30 * noise.noise2(nx * 13.0 + b.lensO, 3.7));
      f = smoothstep((w - d) / b.swell);
    }
    const g2 = 1 - f;
    out[0] += (b.under.r * mul - out[0]) * g2;
    out[1] += (b.under.g * mul - out[1]) * g2;
    out[2] += (b.under.b * mul - out[2]) * g2;
    return b.alpha * cover * (1 - 0.25 * g2);
  };

  const data = surface.data;
  const stainCol = mixLinear(earth.at(0.20), accent, 0.30);
  const cutOf = new Float32Array(W);
  if (channel) for (let x = 0; x < W; x++) cutOf[x] = channel.cut(x / W);
  const hint = new Int32Array(W);
  const EMPTY = 1e-7;

  for (let y = 0; y < H; y++) {
    const ny = y / H;
    const yr = y / S;
    for (let x = 0; x < W; x++) {
      const nx = x / W;
      const xr = x / S;
      const u = uAt(nx, ny);
      const o = x * NB;

      // Walk to the bed containing u. u increases monotonically down a column,
      // so this is amortised constant time.
      let i = hint[x];
      while (i + 1 < NB && u >= colB[o + i + 1]) i++;
      while (i > 0 && u < colB[o + i]) i--;
      hint[x] = i;
      let b = bands[i];
      let top = colB[o + i];
      let th = (i + 1 < NB ? colB[o + i + 1] : U_HI + 1) - top;

      let a = colOf(b, u, top, th, nx, ny, xr, yr, tmp);
      let r = tmp[0], g = tmp[1], bl = tmp[2];

      // Inside the scour, the beds are gone and the fill takes their place.
      if (channel) {
        const cutD = cutOf[x];
        if (cutD > 0) {
          const cTop = colB[o + channel.idx];
          if (u > cTop && u < cTop + cutD) {
            const v = (u - cTop) / cutD;
            let f = channel.fill[channel.fill.length - 1];
            for (let k = 0; k < channel.fill.length; k++) {
              if (v < channel.fill[k].v1) { f = channel.fill[k]; break; }
            }
            const fa = colOf(f, v, 0, 1, nx, ny, xr, yr, tmp);
            const dEdge = Math.min(u - cTop, cTop + cutD - u);
            const k = smoothstep(dEdge / channel.soft);
            r = lerp(r, tmp[0], k * 0.98); g = lerp(g, tmp[1], k * 0.98); bl = lerp(bl, tmp[2], k * 0.98);
            a = lerp(a, fa, k * 0.98);
          }
        }
      }

      // Cross the bedding plane by blending with the neighbour over its width.
      // Skip beds that have been truncated to nothing at this column.
      const dTop = u - top, dBot = th - dTop;
      if (dTop < b.softTop * 0.5) {
        let j = i - 1;
        while (j > 0 && (colB[o + j + 1] - colB[o + j]) < EMPTY) j--;
        if (j >= 0 && j !== i) {
          const n = bands[j];
          const nTop = colB[o + j];
          const nTh = colB[o + j + 1] - nTop;
          const k = 0.5 - 0.5 * smoothstep(dTop / b.softTop + 0.5);
          const na = colOf(n, u, nTop, Math.max(nTh, EMPTY), nx, ny, xr, yr, tmp);
          r = lerp(r, tmp[0], k); g = lerp(g, tmp[1], k); bl = lerp(bl, tmp[2], k);
          a = lerp(a, na, k);
        }
      } else if (dBot < b.softBot * 0.5 && i + 1 < NB) {
        let j = i + 1;
        while (j + 1 < NB && (colB[o + j + 1] - colB[o + j]) < EMPTY) j++;
        if (j < NB && j !== i) {
          const n = bands[j];
          const nTop = colB[o + j];
          const nTh = (j + 1 < NB ? colB[o + j + 1] : U_HI + 1) - nTop;
          const k = 0.5 - 0.5 * smoothstep(dBot / b.softBot + 0.5);
          const na = colOf(n, u, nTop, Math.max(nTh, EMPTY), nx, ny, xr, yr, tmp);
          r = lerp(r, tmp[0], k); g = lerp(g, tmp[1], k); bl = lerp(bl, tmp[2], k);
          a = lerp(a, na, k);
        }
      }

      // A bed bleeding downward past its own boundary, in fingers, with the
      // pigment piled up at the front of the run.
      if (i > 0) {
        const above = bands[i - 1];
        if (above.bleed > 0) {
          const reach = above.bleed * clamp(0.15 + 1.15
            * (0.5 + 0.6 * noise.noise2(nx * above.bleedF + above.bleedO, above.bleedO * 0.4 + 1.7)
              + 0.25 * noise.noise2(nx * above.bleedF * 3.1 + above.bleedO, 8.4)), 0, 1.6);
          if (dTop < reach && reach > 1e-6) {
            const q = dTop / reach;
            const kk = (1 - smoothstep((q - 0.62) / 0.42)) * 0.86;
            const front = Math.exp(-((q - 0.80) * (q - 0.80)) / 0.020) * 0.28;
            const bc = above.bleedCol;
            r = lerp(r, bc.r, kk) * (1 - front);
            g = lerp(g, bc.g, kk) * (1 - front);
            bl = lerp(bl, bc.b, kk) * (1 - front);
          }
        }
      }

      // The stain, which does not care where the beds are.
      const stain = bleedF.at(nx, ny);
      if (stain > 0.004) {
        const k = stain * 0.30;
        r = lerp(r, stainCol.r * 0.85, k);
        g = lerp(g, stainCol.g * 0.85, k);
        bl = lerp(bl, stainCol.b * 0.85, k);
      }

      // The backrun: light coming up through the pigment, with a hard dried rim.
      if (bloomF) {
        const bv = bloomF.at(nx, ny);
        if (bv > 0.02) {
          // Light coming up THROUGH the pigment: the tone lifts and warms a
          // little; the local colour is not replaced by a different one. It
          // shows in a deep bed and is nearly invisible in a pale one, which
          // is both true and the only way it avoids reading as a puff of smoke.
          const lum = 0.30 * r + 0.60 * g + 0.10 * bl;
          const w = bv * clamp(1.20 - 6.0 * lum, 0.08, 1);
          const k = 0.22 * w;
          const gain = 1 + 0.50 * w;
          r = lerp(r * gain, bloomCol.r * (0.35 + 1.9 * lum), k);
          g = lerp(g * gain, bloomCol.g * (0.35 + 1.9 * lum), k);
          bl = lerp(bl * gain, bloomCol.b * (0.35 + 1.9 * lum), k);
        } else if (bv < -0.02) {
          const k = -bv * 0.28;
          r = lerp(r, bloomRim.r, k); g = lerp(g, bloomRim.g, k); bl = lerp(bl, bloomRim.b, k);
        }
      }

      // Paper tooth. Stronger where the surface has been worked; in the barest
      // places the paper is very nearly untouched.
      const wk = workF.at(nx, ny);
      const tooth = 1 + (0.008 + 0.110 * wk)
        * noise.noise2(xr * 0.55 + 99.1, yr * 0.72 + 4.7);
      r *= tooth; g *= tooth; bl *= tooth;

      const i3 = (y * W + x) * 3;
      const ia = 1 - a;
      data[i3] = data[i3] * ia + r * a;
      data[i3 + 1] = data[i3 + 1] * ia + g * a;
      data[i3 + 2] = data[i3 + 2] * ia + bl * a;
    }
    if ((y & 255) === 0) progress(0.15 + 0.50 * (y / H), 'beds');
  }

  progress(0.66, 'incident');

  // =========================================================== 3. incident
  // Bedding lines, drawn on a handful of chosen planes only - the horizon, the
  // unconformities, and two or three others - and stopping dead where the bed
  // beneath has been cut out.
  {
    const cand = [];
    for (let i = 1; i < NB; i++) {
      const b = bands[i];
      if (b.u0 < -0.02 || b.u0 > 1.02) continue;
      if (b.line > 0) { cand.push({ i, w: 100 }); continue; }
      if (b.softTop < 5 * RU && !b.accent) cand.push({ i, w: 1 });
    }
    const picked = [];
    for (const c of cand) if (c.w > 50) picked.push(c.i);
    const rest = rng.shuffle(cand.filter((c) => c.w <= 50).map((c) => c.i));
    for (const i of rest) {
      if (picked.length >= mood.lines) break;
      if (picked.some((p) => Math.abs(bands[p].u0 - bands[i].u0) < 0.035)) continue;
      picked.push(i);
    }
    for (const i of picked) {
      const b = bands[i];
      const above = bands[i - 1];
      const dark = above.tone > b.tone ? b : above;
      const col = earth.at(clamp(dark.tone - 0.22, 0, 1));
      const step = 2.2 * S;
      const emph = b.line > 0 ? 1 : rng.range(0.35, 0.75);
      const rad = (b.line > 0 ? rng.range(1.1, 2.1) : rng.range(0.7, 1.3)) * S;
      const base = (b.line > 0 ? 0.36 : 0.20) * emph;
      const ph = rng.range(0, 50);
      for (let px = -2 * S; px < W + 2 * S; px += step) {
        const nx = clamp(px / W, 0, 1);
        if (thAt(i, nx) < EMPTY * 4) continue;                  // bed cut out
        if (i > 0 && bU(i, nx) - bU(i - 1, nx) < EMPTY * 4) continue;
        const n = noise.noise2(px / S * 0.008 + ph, b.u0 * 30 + ph);
        const a = base * clamp(0.45 + 1.25 * n, 0, 1.35);
        if (a < 0.02) continue;
        surface.dab(px, yOfB(i, nx) + rng.gaussian(0, 0.35) * S,
          rad * (0.65 + 0.55 * (n + 1)), col, a, 0.2);
      }
    }
  }

  // The stringer: one thin dark thread of sediment lying in a long silence.
  if (stringerU != null) {
    const col = earth.at(clamp(mood.quietTone - rng.range(0.30, 0.46), 0, 1));
    const ph = rng.range(0, 50);
    const step = 1.8 * S;
    const wob = rng.range(0.006, 0.016);
    const base = rng.range(0.30, 0.46);
    for (let px = -2 * S; px < W + 2 * S; px += step) {
      const nx = clamp(px / W, 0, 1);
      const off = wob * (noise.noise2(nx * 2.2 + ph, 3.3)
        + 0.45 * noise.noise2(nx * 6.4 + ph, 8.1));
      const n = noise.noise2(nx * 1.9 + ph, 1.7) + 0.35 * noise.noise2(nx * 5.2 + ph, 6.2);
      const a = base * clamp(0.55 + 0.80 * n, 0, 1.25);
      if (a < 0.03) continue;
      surface.dab(px, yForU(stringerU + off, nx) + rng.gaussian(0, 0.3) * S,
        (0.9 + 1.5 * clamp(0.4 + n, 0, 1.2)) * S, col, a, 0.25);
    }
  }

  progress(0.71, 'grit');

  // Grit, on blue noise, kept only inside the two or three beds that carry it,
  // and thinning out laterally so it is dense in one place and gone elsewhere.
  {
    const pts = poissonDisc(W, H, 6.4 * S, rng, { k: 12 });
    for (let p = 0; p < pts.length; p++) {
      const pt = pts[p];
      const nx = pt.x / W, ny = pt.y / H;
      const u = uAt(nx, ny);
      const i = bandIndexAt(u, nx);
      const b = bands[i];
      if (b.grit <= 0) continue;
      const top = bU(i, nx);
      const th = thAt(i, nx);
      if (th < 0.004) continue;
      const t = (u - top) / th;
      const inside = smoothstep(t / 0.24) * (1 - smoothstep((t - 0.68) / 0.30));
      if (inside <= 0.02) continue;
      const lat = 1 - smoothstep((Math.abs(nx - b.gCx) / b.gW - 0.30) / 0.85);
      if (lat <= 0.02) continue;
      const patch = clamp(1.55 * noise.fbm2(nx * 3.4 + b.gO, ny * 2.9 + b.gO, { octaves: 3 }) + 0.42, 0, 1.2);
      if (rng() > b.grit * inside * lat * patch) continue;
      const r = (0.5 + rng() * rng() * 2.1) * b.gritScale * S;
      surface.dab(pt.x, pt.y, r, b.gritCol, b.gritAlpha * rng.range(0.35, 1.0), 0.25);
    }
  }

  // The scour surface itself, and the coarse lag that settled in the bottom of
  // the cut when the water first slowed.
  if (channel) {
    const step = 2.0 * S;
    const ph = rng.range(0, 40);
    for (let px = channel.x0 * W - 2 * S; px < channel.x1 * W + 2 * S; px += step) {
      const nx = clamp(px / W, 0, 1);
      const d = channel.cut(nx);
      if (d <= 0.0015) continue;
      const yy = yForU(bU(channel.idx, nx) + d, nx);
      const n = noise.noise2(px / S * 0.012 + ph, 5.1);
      const a = 0.40 * clamp(0.35 + 1.1 * n, 0, 1.25) * smoothstep(d / (channel.depth * 0.3));
      surface.dab(px, yy, rng.range(0.9, 2.2) * S, channel.lagCol, a, 0.25);
    }
    const lag = 90 + rng.int(0, 120);
    for (let i = 0; i < lag; i++) {
      const nx = clamp(channel.cx + rng.gaussian(0, channel.hw * 0.5), 0, 1);
      const d = channel.cut(nx);
      if (d <= 0.004) continue;
      const yy = yForU(bU(channel.idx, nx) + d - Math.abs(rng.gaussian(0, 0.006)), nx);
      surface.dab(nx * W, yy, rng.range(0.7, 3.0) * S, channel.lagCol,
        rng.range(0.10, 0.34), 0.3);
    }
  }

  // Clasts: lumps carried in and dropped, at the one scale the picture had
  // nothing at - bigger than grit, smaller than a bed.
  for (let i = 0; i < NB; i++) {
    const b = bands[i];
    if (b.grit < 0.5 || b.th < 0.022 || b.quiet) continue;
    if (b.u1 < 0.02 || b.u0 > 0.98) continue;
    const n = 5 + rng.int(0, 22);
    const lighter = rng.bool(0.5);
    const col = earth.at(clamp(b.tone + (lighter ? rng.range(0.16, 0.34) : -rng.range(0.16, 0.34)), 0, 1));
    for (let k = 0; k < n; k++) {
      const nx = clamp(b.gCx + rng.gaussian(0, b.gW * 0.7), 0.005, 0.995);
      const th = thAt(i, nx);
      if (th < 0.010) continue;
      const yy = yForU(bU(i, nx) + th * rng.range(0.15, 0.85), nx);
      const xx = nx * W;
      const rr = (1.6 + rng() * rng() * 7) * S;
      const wide = rng.range(1.2, 2.6);
      const lobes = 2 + rng.int(0, 3);
      for (let l = 0; l < lobes; l++) {
        surface.dab(xx + rng.gaussian(0, rr * wide * 0.4), yy + rng.gaussian(0, rr * 0.3),
          rr * rng.range(0.6, 1.0), col, rng.range(0.10, 0.32), rng.range(0.1, 0.5));
      }
    }
  }

  progress(0.78, 'seams and seepage');

  // The mineral seam, gone over by hand: a broken thread that leaves its own
  // boundary, swells into nodules and starves away to nothing.
  for (const seam of seams) {
    const si = bands.indexOf(seam);
    if (si < 0) continue;
    const lensAt = (nx) => {
      const q = noise.noise2(nx * seam.lensF + seam.lensO, seam.mid * 9 + seam.lensO)
        + 0.45 * noise.noise2(nx * seam.lensF * 2.7 + seam.lensO, 3.3);
      return 1 - seam.lens * (1 - smoothstep(q * seam.lensK + seam.lensB));
    };
    const bright = mixLinear(seam.c0, mixLinear(accent, pale, 0.22), 0.75);
    const step = 1.6 * S;
    const ph = rng.range(0, 60);
    const drift = rng.range(0.010, 0.030);
    for (let px = 0; px < W; px += step) {
      const nx = px / W;
      const pres = lensAt(nx);
      // The thread runs where the mineral is, and for a little way beyond. It
      // must be genuinely absent for long stretches: a thread that reaches
      // both edges of the picture is a stroked path, not a deposit.
      const macro = smoothstep((noise.noise2(nx * 1.55 + ph + 31.0, 12.3)
        + 0.35 * noise.noise2(nx * 3.9 + ph, 21.6) + 0.10) / 0.34);
      const gate = clamp((pres - 0.42) / 0.42, 0, 1) * macro;
      const dash = clamp(0.30 + 1.1 * noise.noise2(nx * 3.6 + ph, 2.7)
        + 0.55 * noise.noise2(nx * 13.0 + ph, 8.1), 0, 1.25);
      // Dull in places, bright in others - a seam is not a highlighter line.
      const flick = clamp(0.25 + 1.35 * noise.noise2(nx * 7.3 + ph + 5.0, 4.4), 0, 1.3);
      const a = 0.52 * gate * dash * dash * flick;
      if (a < 0.035) continue;
      // It wanders off the plane it belongs to.
      const off = drift * (noise.noise2(nx * 2.4 + ph, 11.4) + 0.4 * noise.noise2(nx * 6.1 + ph, 3.9));
      const yy = yForU(seam.mid + off * seam.th * 6, nx);
      const rad = (0.4 + 1.9 * dash * dash * flick) * S;
      surface.dab(px, yy, rad, bright, a, 0.35);
    }
    // Nodules where it is thickest.
    const nod = 3 + rng.int(0, 5);
    for (let i = 0; i < nod; i++) {
      const nx = rng();
      if (lensAt(nx) < 0.78) continue;
      const yy = yForU(seam.mid + rng.gaussian(0, seam.th * 0.4), nx);
      const rr = rng.range(1.0, 3.0) * S;
      surface.dab(nx * W, yy, rr * 3.4, mixLinear(seam.c0, deep, 0.45), 0.10, 0.0);
      surface.dab(nx * W, yy, rr, bright, rng.range(0.22, 0.46), 0.4);
    }
    // Where it pinches out, a faint bruise of the same mineral in the host bed.
    for (let i = 0; i < 12; i++) {
      const nx = rng();
      if (lensAt(nx) > 0.42) continue;
      const yy = yForU(seam.mid + rng.gaussian(0, 0.012), nx);
      surface.dab(nx * W, yy, rng.range(4, 13) * S, seam.c0, rng.range(0.04, 0.11), 0.0);
    }
  }

  // Seepage: broad stains running down from a plane, following gravity rather
  // than the beds. Few, and wide enough to read as water rather than as roots.
  {
    const planes = [];
    for (let i = 1; i < NB; i++) {
      const b = bands[i];
      if (b.u0 > 0.05 && b.u0 < 0.90 && !b.hair && b.th > 0.02) planes.push(i);
    }
    if (planes.length) {
      const chosen = rng.shuffle(planes.slice()).slice(0, 1 + (rng.bool(0.5) ? 1 : 0));
      for (const pi of chosen) {
        const plane = bands[pi];
        const cx = rng.range(0.10, 0.90);
        const spread = rng.range(0.03, 0.09);
        const n = 2 + rng.int(0, 1);
        const col = earth.at(clamp(plane.tone - rng.range(0.07, 0.15), 0, 1));
        for (let i = 0; i < n; i++) {
          const nx = clamp(cx + rng.gaussian(0, spread), 0.01, 0.99);
          const y0 = yOfB(pi, nx);
          const len = rng.range(70, 200) * S;
          const pts = [];
          let px = nx * W, py = y0;
          const steps = Math.max(4, Math.round(len / (5 * S)));
          for (let s = 0; s <= steps; s++) {
            pts.push({ x: px, y: py });
            px += rng.gaussian(0, 1.2) * S;
            py += len / steps;
          }
          // The pool at the head of a run, where the wash gathered before it
          // went. Without it a stain reads as a root rather than as water.
          surface.dab(nx * W, y0 + rng.range(6, 22) * S, rng.range(26, 56) * S, col,
            rng.range(0.024, 0.052), 0.0);
          surface.dab(nx * W + rng.gaussian(0, 8) * S, y0 + rng.range(2, 12) * S,
            rng.range(10, 24) * S, col, rng.range(0.020, 0.044), 0.15);
          surface.stroke(pts, {
            radius: rng.range(30.0, 58.0) * S,
            color: col,
            alpha: rng.range(0.008, 0.018),
            spacing: 0.25,
            hardness: 0.0,
            taper: 0.35,
          });
        }
      }
    }
  }

  // Fault zones: not a drawn hairline - that reads as a scratch on the print -
  // but a soft band of broken, slightly darker ground along the slip.
  for (const f of faults) {
    if (Math.abs(f.throw) < 0.011) continue;
    const col = earth.at(clamp(mood.keyTone + 0.06, 0, 1));
    const ph = rng.range(0, 30);
    const step = 3.2 * S;
    for (let py = 0; py < H; py += step) {
      const ny = py / H;
      const n = noise.noise2(3.1 + ph, py / S * 0.006 + ph);
      const a = 0.045 * faultW(f, ny) * clamp(0.20 + 1.2 * n, 0, 1.1);
      if (a < 0.008) continue;
      surface.dab(faultX(f, ny) * W + rng.gaussian(0, 2.5) * S, py,
        rng.range(4.0, 11.0) * S, col, a, 0.0);
    }
  }

  progress(0.86, 'the hand');

  // ============================================================ 4. gestures
  // One broad mark per picture made in a single movement, across the grain of
  // everything else: a loaded brush dragged down and away, carrying the colour
  // it passes over forward with it and leaving the paper showing where the
  // bristles ran dry. This is the only thing in the picture that is not geology.
  {
    const d = mood.drag;
    const x0 = d.x * W, y0 = d.y * H;
    const L = d.len * H;
    const dx = Math.sin(d.ang), dy = Math.cos(d.ang);
    const px = -dy, py = dx;                       // unit perpendicular
    const halfW = d.w * H;
    const lift = d.mode === 'wipe'
      ? mixLinear(mixLinear(pale, groundBase, 0.55), accent, 0.10)
      : mixLinear(deep, accent, 0.32);
    const mixK = d.mode === 'wipe' ? 0.40 : 0.46;
    const gain = d.mode === 'wipe' ? 1.10 : 0.95;
    const ph = rng.range(0, 60);
    const nfil = 15;                                // fixed: bristles, not pixels
    const spacing = 2 * halfW / (nfil - 1);
    const sBuf = [0, 0, 0];
    const sm = [0, 0, 0];
    const col = { r: 0, g: 0, b: 0 };
    /**
     * What the brush is carrying at this point: the surface averaged over a
     * RANGE of distances back along the stroke. Sampling one fixed distance
     * reproduces every boundary the brush crossed as a clean copy of itself
     * further down - a ghost horizon, which is worse than no mark at all.
     */
    const smear = (xx, yy, back) => {
      sm[0] = 0; sm[1] = 0; sm[2] = 0;
      let wsum = 0;
      for (let n = 0; n < 5; n++) {
        const t = 0.12 + 0.88 * (n / 4);
        const wt = 1 - 0.55 * t;
        surface.sample(xx - dx * back * t, yy - dy * back * t, sBuf);
        sm[0] += sBuf[0] * wt; sm[1] += sBuf[1] * wt; sm[2] += sBuf[2] * wt;
        wsum += wt;
      }
      sm[0] /= wsum; sm[1] /= wsum; sm[2] /= wsum;
    };
    // The whole brush wobbles as one - that is what makes it one gesture and
    // not twenty independent lines.
    const wobble = (s) => (7.0 * noise.noise2(s * 2.0 + ph, 1.3)
      + 2.6 * noise.noise2(s * 5.8 + ph, 8.8)) * S;
    {
      const steps = Math.max(30, Math.round(L / (3.0 * S)));
      const bx = [], by = [], ba = [], bc = [];
      for (let st = 0; st <= steps; st++) {
        const sN = st / steps;
        let pr = smoothstep(sN / 0.07) * (1 - smoothstep((sN - 0.62) / 0.40));
        pr *= clamp(0.35 + 1.15 * noise.noise2(sN * 2.6 + ph, 14.2), 0, 1.4);
        if (pr < 0.05) continue;
        const w = wobble(sN);
        const xx = x0 + dx * sN * L + px * w;
        const yy = y0 + dy * sN * L + py * w;
        smear(xx, yy, (5 + 13 * sN) * S);
        const lum = 0.30 * sm[0] + 0.60 * sm[1] + 0.10 * sm[2];
        const m = mixK * 0.6 * clamp(0.24 + 3.0 * lum, 0.24, 1);
        let cr = sm[0] * gain + (lift.r - sm[0] * gain) * m;
        let cg = sm[1] * gain + (lift.g - sm[1] * gain) * m;
        let cb = sm[2] * gain + (lift.b - sm[2] * gain) * m;
        const kr = sm[0] * 1.18 + 0.0010, kg = sm[1] * 1.18 + 0.0010, kb = sm[2] * 1.18 + 0.0010;
        if (cr > kr) cr = kr;
        if (cg > kg) cg = kg;
        if (cb > kb) cb = kb;
        bx.push(xx); by.push(yy); ba.push(d.alpha * 0.30 * pr); bc.push(cr, cg, cb);
      }
      for (let i = 0; i < bx.length; i++) {
        col.r = bc[i * 3]; col.g = bc[i * 3 + 1]; col.b = bc[i * 3 + 2];
        surface.dab(bx[i], by[i], halfW * 0.92, col, ba[i], 0.30);
      }
    }
    for (let k = 0; k < nfil; k++) {
      const q = k / (nfil - 1);
      const off = (q - 0.5) * 2 * halfW + rng.gaussian(0, 1) * halfW * 0.045;
      // The load across a brush is never even: some bristles carry, some skate.
      const load = clamp(0.05 + 1.35 * (0.5 + 0.75 * noise.noise2(q * 6.5 + ph, 21.7))
        - 0.55 * Math.abs(q - 0.40) * 2, 0, 1.3);
      if (load < 0.10) continue;
      const runOut = rng.range(0.42, 1.10);        // where this bristle dries up
      // Each bristle carries a different distance. One shared distance would
      // reproduce every boundary it crossed as a ghost edge below itself.
      // A brush drags pigment a short way. Carrying it a quarter of the
      // canvas imports the horizon it crossed and hangs a copy of it below.
      const back = rng.range(4, 15) * S;
      const rad = spacing * rng.range(0.42, 1.05);
      const steps = Math.max(24, Math.round(L / Math.max(1.8 * S, rad * 0.85)));
      // Two passes. The brush must read the surface as it was BEFORE it was
      // put down: sampling its own deposit compounds, and a mark that brightens
      // what it already brightened turns into a scratch.
      const px1 = [], py1 = [], pa = [], pc = [];
      for (let st = 0; st <= steps; st++) {
        const sN = st / steps;
        // Pressure: put down hard, hold, lift away. One movement.
        let pr = smoothstep(sN / 0.05) * (1 - smoothstep((sN - 0.70) / 0.32));
        pr *= clamp(0.20 + 1.45 * noise.noise2(sN * 3.4 + ph + q * 1.9, q * 5.1 + 3.1), 0, 1.5);
        pr *= clamp((runOut - sN) / 0.20, 0, 1);
        if (pr < 0.04) continue;
        const w = wobble(sN);
        const xx = x0 + dx * sN * L + px * (off + w);
        const yy = y0 + dy * sN * L + py * (off + w);
        if (xx < -20 * S || xx > W + 20 * S || yy < -20 * S || yy > H + 20 * S) continue;
        smear(xx, yy, back * (0.5 + 1.0 * sN));
        const s0 = sm[0], s1 = sm[1], s2 = sm[2];
        // The brush carries forward what it passed over. A wipe lifts toward
        // the paper only to the extent there is light there to lift toward;
        // scraping a deep bed does not reveal cream.
        const lum = 0.30 * s0 + 0.60 * s1 + 0.10 * s2;
        const m = mixK * clamp(0.24 + 3.0 * lum, 0.24, 1);
        let cr = s0 * gain + (lift.r - s0 * gain) * m;
        let cg = s1 * gain + (lift.g - s1 * gain) * m;
        let cb = s2 * gain + (lift.b - s2 * gain) * m;
        const kr = s0 * 1.30 + 0.0012, kg = s1 * 1.30 + 0.0012, kb = s2 * 1.30 + 0.0012;
        if (cr > kr) cr = kr;
        if (cg > kg) cg = kg;
        if (cb > kb) cb = kb;
        px1.push(xx); py1.push(yy); pa.push(d.alpha * pr * load);
        pc.push(cr, cg, cb);
      }
      for (let i = 0; i < px1.length; i++) {
        col.r = pc[i * 3]; col.g = pc[i * 3 + 1]; col.b = pc[i * 3 + 2];
        surface.dab(px1[i], py1[i], rad, col, pa[i], 0.35);
      }
    }
  }

  progress(0.94, 'atmosphere');

  // ========================================================== 5. atmosphere
  const hazeCol = mixLinear(pale, groundBase, 0.45);
  const warmDir = rng.bool(0.7);
  const warmTint = mixLinear(pale, accent, warmDir ? 0.30 : 0.10);
  const coolTint = mixLinear(deep, mixLinear(pale, accent, 0.05), 0.22);
  const splitHi = 0.055, splitLo = 0.045;
  const hazeTop = mood.haze != null ? mood.haze : (mood.quietSide === 'above' ? 0.9 : 0.55);
  for (let y = 0, i = 0; y < H; y++) {
    const ny = y / H;
    const haze = clamp((1 - ny) * hazeTop - 0.18, 0, 1);
    for (let x = 0; x < W; x++, i += 3) {
      const nx = x / W;
      const lf = lightF.at(nx, ny);
      const li = 0.72 + 0.42 * lf;
      const k = haze * (0.10 + 0.16 * lf);
      let r = data[i] * li, g = data[i + 1] * li, b = data[i + 2] * li;
      r = r * (1 - k) + hazeCol.r * k;
      g = g * (1 - k) + hazeCol.g * k;
      b = b * (1 - k) + hazeCol.b * k;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const hi = splitHi * smoothstep((lum - 0.16) / 0.5);
      const lo = splitLo * (1 - smoothstep(lum / 0.10));
      data[i] = r + (warmTint.r * lum * 1.6 - r) * hi + (coolTint.r - r) * lo;
      data[i + 1] = g + (warmTint.g * lum * 1.6 - g) * hi + (coolTint.g - g) * lo;
      data[i + 2] = b + (warmTint.b * lum * 1.6 - b) * hi + (coolTint.b - b) * lo;
    }
  }

  // Air in the shadows. Paper scatters a little light back out of even the
  // deepest bed, and it is what keeps a dark from being a hole in the picture.
  {
    const amb = mixLinear(deep, mixLinear(pale, accent, 0.13), 0.30);
    const k = 0.016;
    for (let i = 0; i < data.length; i += 3) {
      data[i] += amb.r * k; data[i + 1] += amb.g * k; data[i + 2] += amb.b * k;
    }
  }

  surface.exposure(mood.expose);
  surface.toneMap(0.62);
  surface.contrast(1.04, 0.22);
  surface.vignette(mood.vig, 2.5);
  surface.grain(rng, { amount: 0.010, mono: false });
  surface.clamp();
  progress(1, 'done');
}
