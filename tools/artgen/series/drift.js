/**
 * DRIFT - water, current, monsoon wind.
 *
 * The picture is built the way a wash drawing is built: a stained ground, a
 * blurred underpainting of broad currents, then successively sharper and fewer
 * strokes laid into it, and finally a decisive handful of dark marks that fix
 * the composition. Every stroke is advected through the same divergence-free
 * field, so the whole surface travels in one direction and folds back on itself,
 * but each layer reads that field at a different scale - broad and soft behind,
 * tight and incised in front.
 *
 * Everything is measured in REFERENCE units: a notional canvas whose short edge
 * is 1000. Pixel positions are ref * ctx.S. Nothing in here knows the output
 * resolution except at the moment a mark is deposited.
 */

import { Surface } from '../lib/surface.js';
import { makeRamp, hexToOklch, oklchToHex, hexToLinear } from '../lib/color.js';
import { clamp, lerp, smoothstep, poissonDisc } from '../lib/geom.js';

export const meta = {
  id: 'drift',
  name: 'Drift',
  statement:
    'A river remembers its own weather. These are the long marks water makes when it is carrying something - silt, monsoon light, the whole afternoon - and the quieter places where the current lets go and nothing is carried at all.',
  medium: 'Generative pigment and ink wash, archival cotton rag',
  defaultAspect: 0.75,
  palettes: [
    { name: 'Monsoon Nightfall', colors: ['#0d1620', '#1b2c3a', '#3d5460', '#a8672b', '#8d9a99', '#dcd6c6'] },
    { name: 'Silt at Low Tide', colors: ['#15120f', '#2e2820', '#584d3b', '#2f6f6a', '#9b8f77', '#e3ddcc'] },
    { name: 'Bitumen Green', colors: ['#0f1512', '#1d2b23', '#3d5145', '#7a3f2a', '#7f8f81', '#d4d7c9'] },
    { name: 'Dust Wind, Ochre', colors: ['#241a12', '#4a3524', '#8a6a45', '#2b3f5c', '#c4af8d', '#f0e8d5'] },
  ],
};

// ---------------------------------------------------------------------------
// Four works, four weathers. These differ structurally, not only chromatically.
// ---------------------------------------------------------------------------

const D = Math.PI / 180;

const VARIANTS = [
  {
    // Rain driven up and across a dark window; the calm sits high and left.
    angle: -58 * D, bias: 2.4, curl: 1.6, flowFreq: 1 / 460, turbFreq: 1 / 330, turbBias: 0.02,
    ground: [0.03, 0.36], gx: 0.55, gy: 0.45, gBias: -0.05,
    calm: { x: 0.30, y: 0.24, rx: 0.44, ry: 0.30 },
    light: { x: 0.56, y: 0.60, r: 0.62, ar: 0.85 },
    shade: { x: 0.16, y: 0.90, r: 0.60 },
    accentAt: { x: 0.66, y: 0.72, r: 0.34 },
    bandFreq: 1 / 260, bandAniso: 0.55,
    ink: { haze: [0.17, 0.40], back: [0.30, 0.56], wash: [0.34, 0.62], shade: [0.00, 0.16], mid: [0.42, 0.74], fine: [0.52, 0.86], deep: [0.00, 0.09] },
    len: 1.0, density: 1.0, hazeA: 1.0, washA: 1.0, deepCount: 30,
    accWashL: 0.78, accWashA: 1.0, siltA: 1.0, inkA: 1.0, darkFrac: 0.34, strayCount: 3, accStrokeA: 1.0, gestCount: 13, counterCount: 3, shadeA: 1.0,
    markZone: { x: 0.56, y: 0.60, along: 0.52, across: 0.28 }, clotCount: 13, loadA: 1.0, accLoad: 2, siltTint: 0.10,
  },
  {
    // Silt settling out of a slack diagonal. Two thirds of the sheet is quiet;
    // everything that happens, happens in the lower left third.
    angle: -33 * D, bias: 3.0, curl: 1.3, flowFreq: 1 / 520, turbFreq: 1 / 300, turbBias: -0.14,
    ground: [0.05, 0.50], gx: 0.58, gy: 0.66, gBias: -0.02,
    calm: { x: 0.74, y: 0.26, rx: 0.66, ry: 0.56 },
    light: { x: 0.31, y: 0.71, r: 0.50, ar: 0.82 },
    shade: { x: 0.10, y: 0.14, r: 0.50 },
    accentAt: { x: 0.30, y: 0.62, r: 0.20 },
    bandFreq: 1 / 230, bandAniso: 0.28,
    ink: { haze: [0.20, 0.46], back: [0.34, 0.62], wash: [0.38, 0.68], shade: [0.00, 0.18], mid: [0.46, 0.80], fine: [0.58, 0.92], deep: [0.00, 0.10] },
    len: 1.25, density: 0.80, hazeA: 1.10, washA: 1.05, deepCount: 28,
    accWashL: 0.72, accWashA: 0.9, siltA: 0.9, inkA: 1.0, darkFrac: 0.30, strayCount: 4, accStrokeA: 1.0, gestCount: 13, counterCount: 4, shadeA: 1.15,
    markZone: { x: 0.31, y: 0.69, along: 0.52, across: 0.28 }, clotCount: 13, loadA: 1.0, accLoad: 3, siltTint: 0.14,
  },
  {
    // The whole current runs out of the sheet at one corner. Two thirds of the
    // paper - the entire upper left - is standing water with nothing in it, and
    // there is no band across the middle anywhere.
    angle: 41 * D, bias: 2.4, curl: 2.0, flowFreq: 1 / 400, turbFreq: 1 / 260, turbBias: 0.00,
    ground: [0.05, 0.56], gx: 0.60, gy: 0.64, gBias: 0.00,
    calm: { x: 0.26, y: 0.28, rx: 0.74, ry: 0.64 },
    light: { x: 0.80, y: 0.82, r: 0.54, ar: 0.92 },
    shade: { x: 0.88, y: 0.14, r: 0.40 },
    accentAt: { x: 0.72, y: 0.74, r: 0.19 },
    bandFreq: 1 / 300, bandAniso: 1.5,
    ink: { haze: [0.18, 0.42], back: [0.30, 0.58], wash: [0.34, 0.64], shade: [0.00, 0.14], mid: [0.42, 0.76], fine: [0.54, 0.88], deep: [0.00, 0.08] },
    len: 1.05, density: 1.05, hazeA: 1.05, washA: 1.15, deepCount: 32,
    accWashL: 0.68, accWashA: 0.75, siltA: 1.1, inkA: 1.05, darkFrac: 0.38, strayCount: 5, accStrokeA: 0.9, gestCount: 12, counterCount: 3, shadeA: 0.82,
    markZone: { x: 0.72, y: 0.75, along: 0.54, across: 0.34 }, clotCount: 12, loadA: 1.0, accLoad: 3, siltTint: 0.10,
  },
  {
    // Dust wind: pale paper, dark ink. Fewer marks, far more air.
    angle: -18 * D, bias: 3.2, curl: 1.1, flowFreq: 1 / 600, turbFreq: 1 / 380, turbBias: -0.10,
    ground: [0.70, 0.99], gx: 0.45, gy: 0.55, gBias: 0.04,
    calm: { x: 0.66, y: 0.22, rx: 0.52, ry: 0.40 },
    light: { x: 0.34, y: 0.74, r: 0.66, ar: 0.75 },
    shade: { x: 0.24, y: 0.94, r: 0.46 },
    accentAt: { x: 0.28, y: 0.66, r: 0.25 },
    bandFreq: 1 / 320, bandAniso: 0.6,
    ink: { haze: [0.50, 0.74], back: [0.30, 0.56], wash: [0.26, 0.52], shade: [0.42, 0.68], mid: [0.14, 0.42], fine: [0.03, 0.30], deep: [0.00, 0.04] },
    len: 1.5, density: 0.78, hazeA: 1.6, washA: 1.9, deepCount: 30,
    accWashL: 0.60, accWashA: 0.55, siltA: 1.3, inkA: 1.45, darkFrac: 0.10, strayCount: 5, accStrokeA: 0.55, gestCount: 12, counterCount: 5, shadeA: 0.42,
    markZone: { x: 0.48, y: 0.73, along: 0.60, across: 0.26 }, clotCount: 13, loadA: 0.95, accLoad: 0, siltTint: 0.30,
  },
];

// ---------------------------------------------------------------------------
// Palette analysis: find the one saturated colour and keep the rest as tone.
// ---------------------------------------------------------------------------

function analysePalette(colors) {
  const items = colors.map((hex) => {
    const c = hexToOklch(hex);
    return { hex, L: c.L, C: c.C, h: c.h };
  });

  /**
   * The accent is the ODD ONE OUT, not merely the most saturated.
   *
   * Picking by chroma alone is wrong, and wrong in a way that quietly ruins a
   * picture. In a palette of five browns and one indigo, the most chromatic
   * colour is a brown - so the indigo stays in the tonal ramp, sorted into the
   * middle by lightness, and every mid-tone mark drawn from that ramp crosses
   * two hundred degrees of hue between its neighbours. The result is a violet
   * bruise laid through the picture that belongs to no pigment in the palette.
   * Ranking by chromatic distance from the rest of the set finds the colour that
   * was chosen to be different, which is what an accent actually is.
   */
  const dist = items.map((c, i) => {
    let acc = 0, wsum = 0;
    items.forEach((o, j) => {
      if (i === j) return;
      let dh = Math.abs(c.h - o.h) % 360;
      if (dh > 180) dh = 360 - dh;
      const w = 0.04 + o.C;
      acc += (dh / 180) * w; wsum += w;
    });
    return wsum > 0 ? acc / wsum : 0;
  });
  let accentIdx = 0, best = -Infinity;
  items.forEach((c, i) => {
    const score = c.C * (0.25 + dist[i]) * (1 - Math.abs(c.L - 0.55) * 0.45);
    if (score > best) { best = score; accentIdx = i; }
  });

  const accent = items[accentIdx];
  const rest = items.filter((_, i) => i !== accentIdx).sort((a, b) => a.L - b.L);
  return { accent, rest };
}

// ---------------------------------------------------------------------------
// Mark deposition that conserves ink across resolutions.
//
// A soft dab of radius r integrates to about 0.94 * alpha * r^2 of coverage.
// Below about three quarters of a pixel a dab cannot be drawn honestly, so the
// same quantity of ink is deposited as an antialiased point instead. Without
// this a hair-fine stroke is a solid line on the master and invisible on the
// thumbnail, which is exactly the failure the resolution check exists to catch.
// ---------------------------------------------------------------------------

function deposit(target, xpx, ypx, rpx, col, alpha, hardness) {
  if (alpha <= 0) return;
  if (rpx >= 0.75) {
    target.dab(xpx, ypx, rpx, col, alpha > 1 ? 1 : alpha, hardness);
  } else {
    const a = alpha * rpx;               // ink per unit length held constant
    target.splat(xpx, ypx, col.r, col.g, col.b, a > 0.9 ? 0.9 : a);
  }
}

/**
 * The chisel: an oriented, ASYMMETRIC footprint - the mark a loaded flat brush
 * leaves, not the mark an airbrush leaves.
 *
 * A round dab is the single most legible piece of machinery in generative
 * painting. Wherever a wide stroke breaks early or is laid down thinly, its own
 * circular stamp shows through as a soft disc, and nothing in a painting is a
 * perfect circle. This footprint is an ellipse short along the direction of
 * travel and long across it, and - the part that matters - the two sides of it
 * are different: one carries a near-hard edge where the ferrule held the pigment
 * against the paper, the other is soft and its extent wanders, so the mark has a
 * clean side and a broken side exactly as a dragged brush does.
 *
 * Coordinates are pixels. `ux,uy` is the unit travel direction.
 */
function chisel(target, cx, cy, ux, uy, halfL, wL, wR, col, alpha, hL, hR) {
  if (alpha <= 0 || halfL <= 0) return;
  const ax = -uy, ay = ux;
  const wMax = wL > wR ? wL : wR;
  const rx = Math.abs(ux) * halfL + Math.abs(ax) * wMax + 1;
  const ry = Math.abs(uy) * halfL + Math.abs(ay) * wMax + 1;
  const x0 = Math.max(0, Math.floor(cx - rx));
  const x1 = Math.min(target.width - 1, Math.ceil(cx + rx));
  const y0 = Math.max(0, Math.floor(cy - ry));
  const y1 = Math.min(target.height - 1, Math.ceil(cy + ry));
  const a = alpha > 1 ? 1 : alpha;
  const spanL = 1 - hL, spanR = 1 - hR;
  const ilL = 1 / halfL, iwL = 1 / wL, iwR = 1 / wR;
  for (let y = y0; y <= y1; y++) {
    const dy = y + 0.5 - cy;
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx;
      const al = (dx * ux + dy * uy) * ilL;
      const aal = al < 0 ? -al : al;
      if (aal >= 1) continue;
      // The footprint is a LENS, not a rectangle and not a disc: the width
      // closes elliptically toward the two ends along the direction of travel,
      // so consecutive stamps merge into one continuous edge and a stamp that
      // ends up isolated still does not look like a stamp.
      const shp = Math.sqrt(1 - aal * aal);
      if (shp < 0.02) continue;
      const ac = dx * ax + dy * ay;
      let b, span;
      if (ac < 0) { b = -ac * iwL / shp; span = spanL; } else { b = ac * iwR / shp; span = spanR; }
      if (b >= 1) continue;
      let t = span <= 1e-4 ? 1 : (1 - b) / span;
      if (t > 1) t = 1;
      const cov = t * t * (3 - 2 * t);
      if (cov <= 0.001) continue;
      target.blend(x, y, col.r, col.g, col.b, a * cov);
    }
  }
}

export function paint(surface, ctx) {
  const { rng, noise, width, height, S, palette, progress } = ctx;
  const W = width / S, H = height / S;          // canvas in reference units
  const cfg = VARIANTS[(((ctx.variant | 0) % VARIANTS.length) + VARIANTS.length) % VARIANTS.length];
  const pal = analysePalette(palette.colors);
  const tone = makeRamp(pal.rest.map((c) => c.hex));

  // ---------------------------------------------------------------- fields

  const bx = Math.cos(cfg.angle), by = Math.sin(cfg.angle);
  const fo = { x: rng.range(-40, 40), y: rng.range(-40, 40) };

  /**
   * A steady drift with vortices set into it: velocity = uniform bias + curl of
   * an fBm potential, which stays divergence-free, so advected strokes hold
   * their width instead of bunching.
   *
   * Two things matter here and both were learned the hard way. First, only two
   * octaves: the gradient of an fBm is dominated by its highest octave, because
   * amplitude * frequency is constant across octaves, so a five-octave curl
   * field curls at the finest scale present and ties every stroke into knots.
   * Second, the vortex strength is itself a slow field. A uniformly turbulent
   * canvas is a plate of noodles; water is mostly laminar with a few places
   * where it turns over, and those few places are what the eye reads as
   * current.
   */
  const dirBuf = { x: 0, y: 0 };
  function turbulence(rx, ry) {
    const t = 0.5 + 0.5 * noise.fbm2(rx * cfg.turbFreq + 17.3, ry * cfg.turbFreq - 9.1, { octaves: 3, gain: 0.55 });
    const s = clamp(t + cfg.turbBias, 0, 1);
    return s * s * s;
  }
  function flow(rx, ry, freqMul, curlMul) {
    const f = cfg.flowFreq * freqMul;
    const c = noise.curl2(rx * f + fo.x, ry * f + fo.y, { octaves: 2, frequency: 1, epsilon: 0.02 });
    const amp = cfg.curl * curlMul * (0.18 + 1.45 * turbulence(rx, ry));
    const vx = bx * cfg.bias + c.x * amp;
    const vy = by * cfg.bias + c.y * amp;
    const l = Math.hypot(vx, vy);
    if (l < 1e-6) { dirBuf.x = bx; dirBuf.y = by; } else { dirBuf.x = vx / l; dirBuf.y = vy / l; }
    return dirBuf;
  }

  const calm = { x: cfg.calm.x * W, y: cfg.calm.y * H, rx: cfg.calm.rx * W, ry: cfg.calm.ry * H };
  const acc = { x: cfg.accentAt.x * W, y: cfg.accentAt.y * H, r: cfg.accentAt.r * Math.min(W, H) };

  /**
   * Where the loaded brushwork is allowed to happen. It is an ellipse laid ALONG
   * the current rather than along the pixel grid, so the big marks gather into a
   * band that runs with the water instead of into a level slab.
   */
  const mzone = {
    x: cfg.markZone.x * W, y: cfg.markZone.y * H,
    al: cfg.markZone.along * Math.min(W, H), ac: cfg.markZone.across * Math.min(W, H),
  };
  function zoneDist(rx, ry, grow) {
    const dx = rx - mzone.x, dy = ry - mzone.y;
    const al = (dx * bx + dy * by) / (mzone.al * grow);
    const ac = (-dx * by + dy * bx) / (mzone.ac * grow);
    const wob = 0.14 * noise.fbm2(rx / 230 - 12, ry / 230 + 66, { octaves: 2 });
    return Math.hypot(al, ac) + wob;
  }

  const focus = {
    x: cfg.light.x * W, y: cfg.light.y * H,
    rx: cfg.light.r * Math.min(W, H), ry: cfg.light.r * Math.min(W, H) * cfg.light.ar,
  };

  /**
   * The luminous passage - the place where whatever the water is carrying
   * catches the light. Every layer answers to it, so light gathers into one
   * mass instead of accumulating evenly wherever strokes happen to overlap.
   */
  function lumen(rx, ry) {
    const wob = 0.26 * noise.fbm2(rx / 210 + 55, ry / 210 - 31, { octaves: 3 });
    const d = Math.hypot((rx - focus.x) / focus.rx, (ry - focus.y) / focus.ry) + wob;
    return 1 - smoothstep((d - 0.30) / 0.95);
  }

  /** Where the current is carrying anything at all. 0 = empty water. */
  function density(rx, ry) {
    // Sampled in the frame of the current: stretched thirty-fold along the
    // direction of travel and compressed across it. Silt in moving water does
    // not gather in blobs, it gathers in lanes, and the empty lanes between are
    // as much of the picture as the full ones.
    const al = (rx * bx + ry * by) * cfg.bandFreq * 0.30;
    const ac = (-rx * by + ry * bx) * cfg.bandFreq * (0.9 + 1.7 * cfg.bandAniso);
    let band = 0.5 + 0.5 * noise.fbm2(al + 3.1, ac - 7.7, { octaves: 3, gain: 0.55 });
    band = band * band * (3 - 2 * band);
    const wob = 0.30 * noise.fbm2(rx / 260 + 21, ry / 260 + 5, { octaves: 3 });
    const d = Math.hypot((rx - calm.x) / calm.rx, (ry - calm.y) / calm.ry) + wob;
    const open = smoothstep((d - 0.46) / 0.80);
    return (0.06 + 0.94 * band) * open * cfg.density;
  }

  // ------------------------------------------------------------ the stroke

  const colBuf = [0, 0, 0];
  const colObj = { r: 0, g: 0, b: 0 };

  /**
   * One advected mark. Length, width, opacity and pigment load all vary along
   * the stroke; alpha is additionally scaled by the local density so strokes
   * thin out as they enter the calm rather than stopping at a hard edge.
   */
  function strokeInto(target, Sx, o) {
    let x = o.x, y = o.y;
    const phase = o.phase;
    let travelled = 0;
    const L = o.len;
    let guard = 0;
    // A stroke that falls into the eye of a vortex circles there forever and
    // burns a bright bead into the canvas. Watch net displacement over a window
    // of arc length and let the stroke go when it stops getting anywhere.
    let markX = x, markY = y, markAt = 0;
    let envDens = 0, envLum = 0, envAt = -1;
    let turn = 0, lastAng = null;   // cumulative turning, to stop closed loops
    // A wide mark that is stopped after a step or two leaves its own footprint
    // sitting on the canvas as a lone soft disc - the loudest piece of machinery
    // there is. Below a minimum run, a stalled stroke straightens out and keeps
    // going instead of stopping, so no mark is ever shorter than it is wide.
    const minRun = o.width * 2.4 + 30;
    let straight = false;
    while (travelled < L && guard++ < 6000) {
      if (travelled - markAt > 22) {
        if (Math.hypot(x - markX, y - markY) < 17) {
          if (travelled > minRun) break;
          straight = true;
        }
        markX = x; markY = y; markAt = travelled;
      }
      const u = travelled / L;
      // Asymmetric front-to-back. A mark that fades in and out symmetrically is
      // an extruded tube; a drawn one arrives quickly where the brush was set
      // down and leaves slowly as the pigment runs out.
      const inE = smoothstep(Math.min(1, u / (o.taper * 0.14 + 0.004)));
      const outE = smoothstep(Math.min(1, (1 - u) / (o.taper * 1.5 + 0.02)));
      const eased = inE * outE;
      const sw0 = o.swell === undefined ? 0.38 : o.swell;
      const swell = 1 + sw0 * noise.noise2(travelled / 70 + phase, phase * 0.7)
        + sw0 * 0.5 * noise.noise2(travelled / 23 - phase, phase * 2.9);
      const wRef = o.width * (0.28 + 0.72 * eased) * swell;
      // (wRef is the full stroke width in reference units)
      const rpx = Math.max(0.06, wRef * 0.5 * Sx);

      // The rim dabs are far smaller than the core, so a step chosen for the
      // core leaves them as a dotted chain of beads. Step for whichever is
      // finer.
      const rimPx = o.rim > 0 ? Math.max(0.4, wRef * 0.11 * Sx) : Infinity;
      const stepPx = Math.max(0.5, Math.min(rpx * (o.edge ? 0.30 : 0.45), rimPx * 1.05));
      const ds = stepPx / Sx;

      let load = 0.35 + 0.9 * Math.max(0, 0.5 + 0.5 * noise.fbm2(travelled / 46 + phase * 3.3, phase, { octaves: 3 }));
      if (o.dry > 0) {
        // Dry brush: the mark starves where the tooth of the paper wins. The
        // wavelength has to be long and irregular - a short regular one turns
        // every stroke into a dashed line, which is a machine mark, not a brush.
        const skip = 0.5 + 0.5 * noise.fbm2(travelled / 95 + phase * 7, phase * 1.7, { octaves: 2, gain: 0.45 });
        load *= 0.30 + 0.70 * smoothstep((skip - o.dry) / 0.55);
      }
      // The environment fields are smooth over tens of reference units; sampling
      // them at every deposit is pure cost. Refresh every few units instead.
      if (travelled - envAt > 5 || envAt < 0) {
        envDens = clamp(density(x, y) * 1.25, 0, 1);
        envLum = lumen(x, y);
        envAt = travelled;
      }
      const d = flow(x, y, o.freqMul, straight ? o.curlMul * 0.12 : o.curlMul);
      let dx = o.rev ? -d.x : d.x, dy = o.rev ? -d.y : d.y;
      if (o.wob > 0) {
        const wang = o.wob * noise.noise2(x / 105 + phase * 9, y / 105 - phase * 4);
        const wca = Math.cos(wang), wsa = Math.sin(wang);
        const wnx = dx * wca - dy * wsa; dy = dx * wsa + dy * wca; dx = wnx;
      }

      let a = o.alpha * eased * load
        * (o.dens0 + (1 - o.dens0) * envDens)
        * (1 - o.lum + o.lum * (0.30 + 1.25 * envLum));
      if (o.zone) {
        a *= 1 - smoothstep(Math.hypot(x - o.zone.x, y - o.zone.y) / o.zone.r - 0.25);
      }

      if (a > 0.0015) {
        let cr, cg, cb;
        if (o.col) { cr = o.col.r; cg = o.col.g; cb = o.col.b; }
        else {
          const t = clamp(o.t0 + o.lift * envLum + o.tSpan * (0.5 + 0.5 * noise.noise2(travelled / 130 + phase * 5, phase * 2)), 0, 1);
          tone.into(t, colBuf);
          cr = colBuf[0] * o.gain; cg = colBuf[1] * o.gain; cb = colBuf[2] * o.gain;
        }
        colObj.r = cr; colObj.g = cg; colObj.b = cb;
        if (o.edge && rpx >= 0.8) {
          // Drawn with the chisel rather than stamped with a round dab: the
          // filament gets a side. Even at hair width this is the difference
          // between a line that was made by a brush and one that was sprayed.
          const halfL = rpx * 0.66;
          const nOv = Math.max(1, (2 * halfL / stepPx) * 0.62);
          const aS = 1 - Math.pow(1 - Math.min(0.985, a), 1 / nOv);
          const sgn = o.side || 1;
          const rag = 1 + o.edge * 0.55 * noise.noise2(travelled / 7.5 + phase * 13, phase * 3.1);
          const wc = rpx * (0.95 + 0.08 * noise.noise2(travelled / 40 + phase, phase * 5));
          const wb = rpx * Math.max(0.3, rag);
          chisel(target, x * Sx, y * Sx, dx, dy, halfL,
            sgn < 0 ? wc : wb, sgn < 0 ? wb : wc, colObj, aS,
            sgn < 0 ? o.edge : 0.12, sgn < 0 ? 0.12 : o.edge);
        } else {
          deposit(target, x * Sx, y * Sx, rpx, colObj, a, o.hardness);
        }

        // Pigment pools at the edge of a wash as it dries: the rim is darker
        // and more concentrated than the middle. This one detail is most of the
        // difference between a mark that looks painted and a mark that looks
        // sprayed - a soft blob with no rim reads as airbrush every time.
        if (o.rim > 0 && rpx > 0.9) {
          const px = -dy, py = dx;
          const off = wRef * 0.46;
          const rr = Math.max(0.4, wRef * 0.11 * Sx);
          for (let side = -1; side <= 1; side += 2) {
            const jitter = 1 + 0.25 * noise.noise2(travelled / 21 + phase * 11 + side * 3, phase);
            const ox = (x + px * off * side * jitter) * Sx;
            const oy = (y + py * off * side * jitter) * Sx;
            const ra = a * o.rim * (0.55 + 0.75 * (0.5 + 0.5 * noise.noise2(travelled / 63 + side * 7, phase * 3)));
            deposit(target, ox, oy, rr, colObj, ra, 0.55);
          }
        }
      }

      // A mark that turns through most of a full circle closes into a ring, and
      // a canvas dotted with little rings looks like clip art. Cumulative
      // turning catches that where a displacement test cannot: a wide loop
      // travels a long way while getting nowhere.
      const ang2 = Math.atan2(dy, dx);
      if (lastAng !== null) {
        let dA = ang2 - lastAng;
        while (dA > Math.PI) dA -= 2 * Math.PI;
        while (dA < -Math.PI) dA += 2 * Math.PI;
        turn += dA;
        if (turn > 5.0 || turn < -5.0) {
          if (travelled > minRun) break;
          straight = true; turn = 0;
        }
      }
      lastAng = ang2;

      x += dx * ds; y += dy * ds;
      travelled += ds;

      if (x < -160 || y < -160 || x > W + 160 || y > H + 160) break;
    }
  }

  /**
   * A LOADED mark - the thing the rest of the picture is hung on.
   *
   * Everything above deposits a soft round dab and fades in and out, which is
   * how you draw a filament. This does not. The brush lands at full width and
   * full pigment, so the beginning is the widest and darkest part of the mark;
   * the width then swells and collapses several times over its own length as the
   * hand changes pressure; one side keeps a clean edge and the other breaks up;
   * and the mark does not taper away to a point but starves, the ink running out
   * in fragments until there is nothing left. Ten or fifteen of these carry more
   * of a painting than a thousand threads do.
   */
  function loadedMark(target, Sx, o) {
    let x = o.x, y = o.y;
    const phase = o.phase;
    const L = o.len;
    const clean = o.side;                // +1 or -1: which flank keeps the edge
    let travelled = 0, guard = 0;
    let markX = x, markY = y, markAt = 0;
    let turn = 0, lastAng = null;
    let straight = false;
    let envLum = 0, envDens = 0, envAt = -1;
    const minRun = o.width * 3.0 + 40;
    const swellLen = o.swellLen || 90;

    // The landing. Before anything travels, the brush is pressed down: a short,
    // wide, dark blot that nothing downstream matches. This is the single
    // clearest signal that a hand made the mark.
    const env0 = (o.dens0 + (1 - o.dens0) * clamp(density(x, y) * 1.3, 0, 1))
      * (1 - o.lum + o.lum * (0.45 + 1.05 * lumen(x, y)));
    {
      const d0 = flow(x, y, o.freqMul, o.curlMul);
      const hw = Math.max(0.7, o.width * 0.50 * Sx);
      for (let k = 0; k < 10; k++) {
        const jx = (x + d0.x * o.width * 0.17 * k) * Sx;
        const jy = (y + d0.y * o.width * 0.17 * k) * Sx;
        chisel(target, jx, jy, d0.x, d0.y, Math.max(0.8, hw * 0.34),
          hw * (1 - 0.035 * k), hw * (0.95 - 0.035 * k), o.head,
          o.alpha * env0 * (0.62 - 0.056 * k), 0.74, 0.26);
      }
    }

    while (travelled < L && guard++ < 5000) {
      if (travelled - markAt > 26) {
        if (Math.hypot(x - markX, y - markY) < 20) {
          if (travelled > minRun) break;
          straight = true;
        }
        markX = x; markY = y; markAt = travelled;
      }
      const u = travelled / L;
      const inE = smoothstep(Math.min(1, u / 0.03));
      const tail = u < o.tail ? 1 : 1 - smoothstep((u - o.tail) / (1 - o.tail));

      // Pressure. Two scales of it, so the mark swells and collapses three to
      // five times over its length instead of holding one machine width.
      const sw = 1
        + o.swell * noise.noise2(travelled / swellLen + phase, phase * 0.7)
        + o.swell * 0.34 * noise.noise2(travelled / (swellLen * 0.38) - phase, phase * 2.7);
      const wRef = o.width * inE * (0.26 + 0.74 * tail) * Math.max(0.32, sw);
      const halfW = Math.max(0.55, wRef * 0.5 * Sx);
      const halfL = Math.max(0.85, halfW * 0.62);
      const stepPx = Math.max(0.5, halfL * 0.30);
      const ds = stepPx / Sx;

      if (travelled - envAt > 6 || envAt < 0) {
        envLum = lumen(x, y);
        envDens = clamp(density(x, y) * 1.3, 0, 1);
        envAt = travelled;
      }

      // Ink runs out. In the tail the starving is severe enough to break the
      // mark into fragments - a dry edge, not a fade.
      const grit = 0.5 + 0.5 * noise.fbm2(travelled / 62 + phase * 7, phase * 1.7, { octaves: 2, gain: 0.45 });
      const dryness = o.dry + (u < o.tail ? 0 : 0.62 * ((u - o.tail) / (1 - o.tail)));
      const load = 0.44 + 0.56 * smoothstep((grit - dryness) / 0.42);

      let a = o.alpha * load * (0.72 + 0.28 * inE)
        * (o.dens0 + (1 - o.dens0) * envDens)
        * (1 - o.lum + o.lum * (0.45 + 1.05 * envLum));
      if (o.zone) {
        a *= 1 - smoothstep(Math.hypot(x - o.zone.x, y - o.zone.y) / o.zone.r - 0.25);
      }

      const d = flow(x, y, o.freqMul, straight ? o.curlMul * 0.12 : o.curlMul);
      let dx = d.x, dy = d.y;
      if (o.wob > 0) {
        const ang = o.wob * noise.noise2(x / 130 + phase * 9, y / 130 - phase * 4);
        const ca = Math.cos(ang), sa = Math.sin(ang);
        const nx = dx * ca - dy * sa; dy = dx * sa + dy * ca; dx = nx;
      }

      if (a > 0.004) {
        // Source-over stamps overlap, so the alpha asked for is not the alpha
        // deposited. Solve for the per-stamp value that accumulates to it.
        const nOv = Math.max(1, (2 * halfL / stepPx) * 0.62);
        const aStamp = 1 - Math.pow(1 - Math.min(0.985, a), 1 / nOv);

        // The broken flank wanders; the clean one does not.
        const rag = 1 + o.rag * noise.noise2(travelled / 9.5 + phase * 13, phase * 3.1);
        const wClean = halfW * (0.94 + 0.10 * noise.noise2(travelled / 47 + phase, phase * 5));
        const wBroke = halfW * Math.max(0.25, rag);
        const wLft = clean < 0 ? wClean : wBroke;
        const wRgt = clean < 0 ? wBroke : wClean;
        const hLft = clean < 0 ? o.hard : 0.34;
        const hRgt = clean < 0 ? 0.34 : o.hard;

        const t = clamp(o.t0 + o.lift * envLum
          + o.tSpan * (0.5 + 0.5 * noise.noise2(travelled / 110 + phase * 5, phase * 2)), 0, 1);
        tone.into(t, colBuf);
        colObj.r = colBuf[0]; colObj.g = colBuf[1]; colObj.b = colBuf[2];
        if (o.col) { colObj.r = o.col.r; colObj.g = o.col.g; colObj.b = o.col.b; }

        // A wide brush is not one edge-to-edge slab of pigment, it is a row of
        // bristle bundles, and each bundle carries its own amount of ink. Laying
        // a broad mark as a single footprint gives a smooth tube - which is
        // exactly what it looked like. Splitting it into bands, each starved or
        // loaded independently and drifting along the length, is what puts the
        // grain of the brush inside the mark.
        const nB = Math.max(1, Math.min(4, Math.round(wRef / 15)));
        if (nB === 1) {
          chisel(target, x * Sx, y * Sx, dx, dy, halfL, wLft, wRgt, colObj, aStamp, hLft, hRgt);
        } else {
          const perX = -dy, perY = dx;
          const spanL = -wLft, spanR = wRgt;
          const hIn = 0.42;
          for (let k = 0; k < nB; k++) {
            // Bundles of unequal width, or the mark comes out combed.
            const j0 = k === 0 ? 0 : 0.62 * noise.noise2(k * 7.1 + phase * 5, phase * 2.3) / nB;
            const j1 = k === nB - 1 ? 0 : 0.62 * noise.noise2((k + 1) * 7.1 + phase * 5, phase * 2.3) / nB;
            const c0 = spanL + (spanR - spanL) * (k / nB + j0);
            const c1 = spanL + (spanR - spanL) * ((k + 1) / nB + j1);
            if (c1 <= c0) continue;
            const mid = (c0 + c1) * 0.5, hb = (c1 - c0) * 0.60;
            // and the ink each bundle holds wanders along the mark, so a groove
            // opens for a while and then closes rather than running end to end
            const g = 0.08 + 1.10 * (0.5 + 0.5 * noise.noise2(
              travelled / 16 + k * 13.7 + phase * 3,
              k * 3.3 + phase * 2 + travelled / 190));
            if (g < 0.26) continue;
            chisel(target, x * Sx + perX * mid, y * Sx + perY * mid, dx, dy, halfL,
              hb, hb, colObj, Math.min(0.97, aStamp * Math.min(1.25, g)),
              k === 0 ? hLft : hIn, k === nB - 1 ? hRgt : hIn);
          }
        }

        // Pigment shoulders up against the clean edge as it dries.
        if (halfW > 2.4 && o.rim > 0) {
          const px = -dy * clean, py = dx * clean;
          const off = halfW * 0.86;
          chisel(target, x * Sx + px * off, y * Sx + py * off, dx, dy, halfL,
            halfW * 0.14, halfW * 0.14, colObj,
            aStamp * o.rim * 0.42 * smoothstep((0.5 + 0.5 * noise.noise2(travelled / 33 + phase * 2, phase) - 0.42) / 0.4),
            0.5, 0.5);
        }
      }

      const ang2 = Math.atan2(dy, dx);
      if (lastAng !== null) {
        let dA = ang2 - lastAng;
        while (dA > Math.PI) dA -= 2 * Math.PI;
        while (dA < -Math.PI) dA += 2 * Math.PI;
        turn += dA;
        if (turn > 3.6 || turn < -3.6) {
          if (travelled > minRun) break;
          straight = true; turn = 0;
        }
      }
      lastAng = ang2;

      x += dx * ds; y += dy * ds;
      travelled += ds;
      if (x < -140 || y < -140 || x > W + 140 || y > H + 140) break;
    }
  }

  // ------------------------------------------------------------ seed points

  const MARGIN = 130;
  function seeds(spacing, tag) {
    const pts = poissonDisc(W + MARGIN * 2, H + MARGIN * 2, spacing, rng.fork(tag));
    for (const p of pts) { p.x -= MARGIN; p.y -= MARGIN; }
    return rng.shuffle(pts);
  }

  const pickInk = (win, r) => lerp(win[0], win[1], r);

  /**
   * A painter does not choose a colour from a chart, they choose it against what
   * is already on the sheet. These two turn the canvas itself into the reference:
   * lumToT inverts the tonal ramp, canvasT reads the paint actually lying under a
   * point, and the loaded marks are then mixed to sit a fixed distance away from
   * it - dark if there is room below, light if there is not. Without this, black
   * ink lands on a black ground and simply disappears, which is exactly what was
   * happening to two of the four works.
   */
  const LUT_N = 48;
  const lumLUT = new Float32Array(LUT_N);
  for (let i = 0; i < LUT_N; i++) {
    const c = tone.at(i / (LUT_N - 1));
    lumLUT[i] = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  }
  function lumToT(L) {
    if (L <= lumLUT[0]) return 0;
    for (let i = 1; i < LUT_N; i++) {
      if (L <= lumLUT[i]) {
        const span = lumLUT[i] - lumLUT[i - 1];
        return (i - 1 + (span > 1e-9 ? (L - lumLUT[i - 1]) / span : 0)) / (LUT_N - 1);
      }
    }
    return 1;
  }
  const smpBuf = [0, 0, 0];
  function canvasT(rx, ry) {
    let acc = 0;
    for (let k = 0; k < 5; k++) {
      const ox = k === 0 ? 0 : Math.cos(k * 1.257) * 24;
      const oy = k === 0 ? 0 : Math.sin(k * 1.257) * 24;
      surface.sample((rx + ox) * S, (ry + oy) * S, smpBuf);
      acc += 0.2126 * smpBuf[0] + 0.7152 * smpBuf[1] + 0.0722 * smpBuf[2];
    }
    return lumToT(acc / 5);
  }

  // The blot where the brush landed carries more pigment than the mark that
  // follows. "More pigment" means further from the ground, which on a pale sheet
  // is darker and on a dark one is lighter - not darker in both cases.
  const headT = (t0, ct) => clamp(t0 + (t0 >= ct ? 0.06 : -0.06), 0, 1);

  // =========================================================== 1. the ground

  const gDen = W * Math.abs(cfg.gx) + H * Math.abs(cfg.gy);
  const groundT = (rx, ry) => {
    const axis = (rx * cfg.gx + ry * cfg.gy) / gDen;
    const g1 = noise.warp2(rx / 430 + 4.2, ry / 470 - 2.6, { strength: 1.2, octaves: 4, frequency: 1, warpFrequency: 0.7 });
    const g2 = noise.fbm2(rx / 145 + 12, ry / 160 + 3, { octaves: 4 });
    // Tide-lines: the faint high-water marks a wash leaves as it dries. Ridged
    // noise gives creases rather than clouds, which is exactly the difference.
    const g3 = noise.ridged2(rx / 240 - 30, ry / 260 + 44, { octaves: 3, gain: 0.5 });
    const t = 0.40 * axis + 0.33 * (0.5 + 0.5 * g1) + 0.17 * (0.5 + 0.5 * g2)
      + 0.10 * (0.5 + 0.5 * g3) + cfg.gBias;
    return clamp(t, 0, 1);
  };

  // The ground and the two softest stroke layers are painted on a reduced
  // surface and blurred there. Blurring 25 megapixels with a large sigma is the
  // one thing that would blow the time budget; blurring a tenth of that is free,
  // and the result is lifted back with bilinear sampling, which is exactly the
  // softness the underpainting wants anyway.
  const K = 0.5;
  const sw = Math.max(48, Math.round(width * K));
  const sh = Math.max(48, Math.round(height * K));
  const under = new Surface(sw, sh);
  const Su = (sw / width) * S;            // reference-to-pixel scale on the small surface

  under.fillFn((px, py, out) => {
    const rx = px / Su, ry = py / Su;
    tone.into(lerp(cfg.ground[0], cfg.ground[1], groundT(rx, ry)), out);
  });

  if (progress) progress(0.1, 'ground');

  // ====================================================== 2. haze and current

  {
    const pts = seeds(118, 'haze');
    const r = rng.fork('haze-p');
    for (const p of pts) {
      if (r() > clamp(density(p.x, p.y) * 1.6, 0.05, 1)) continue;
      strokeInto(under, Su, {
        x: p.x, y: p.y,
        len: r.range(420, 1050) * cfg.len,
        width: r.range(45, 150),
        alpha: r.range(0.10, 0.26) * cfg.hazeA,
        t0: pickInk(cfg.ink.haze, r()), tSpan: 0.12,
        freqMul: 0.45, curlMul: 0.55, wob: 0.04, taper: 0.6,
        hardness: 0, gain: 1, dens0: 0.30, phase: r() * 100,
        lum: 0.95, lift: 0.20, rim: 0.45,
      });
    }
  }

  {
    const pts = seeds(48, 'back');
    const r = rng.fork('back-p');
    for (const p of pts) {
      if (r() > clamp(density(p.x, p.y) * 1.25, 0.02, 1)) continue;
      strokeInto(under, Su, {
        x: p.x, y: p.y,
        len: r.range(260, 760) * cfg.len,
        width: 4 + 26 * Math.pow(r(), 2.0),
        alpha: r.range(0.07, 0.20) * cfg.hazeA,
        t0: pickInk(cfg.ink.back, r()), tSpan: 0.14,
        freqMul: 0.8, curlMul: 1.0, wob: 0.10, taper: 0.42,
        hardness: 0, gain: 1, dens0: 0.15, phase: r() * 100,
        lum: 0.8, lift: 0.16, rim: 0.55,
      });
    }
  }

  // A picture needs somewhere dark to stand. This is a soft mass of the deepest
  // ink laid opposite the light, brushed rather than blended so it keeps an
  // irregular edge, and blurred into the ground with everything else.
  {
    const r = rng.fork('shade');
    const shade = { x: cfg.shade.x * W, y: cfg.shade.y * H, r: Math.min(W, H) * cfg.shade.r };
    const pts = seeds(78, 'shade-pts');
    for (const p2 of pts) {
      const d = Math.hypot(p2.x - shade.x, p2.y - shade.y) / shade.r;
      if (r() > (1 - smoothstep(d - 0.1)) * 0.9) continue;
      strokeInto(under, Su, {
        x: p2.x, y: p2.y,
        len: r.range(280, 780) * cfg.len,
        width: r.range(50, 170),
        alpha: r.range(0.10, 0.30) * cfg.shadeA,
        t0: pickInk(cfg.ink.shade, r()), tSpan: 0.06,
        zone: shade,
        freqMul: 0.4, curlMul: 0.5, wob: 0.04, taper: 0.6,
        hardness: 0, gain: 1, dens0: 1, phase: r() * 100,
        lum: 0, lift: 0, dry: 0, rim: 0.2,
      });
    }
  }

  // The colour has to be IN the water, not on it. A broad wash of the accent
  // hue goes into the underpainting and gets blurred with everything else, so
  // the later accent strokes read as the same pigment surfacing rather than as
  // something dropped on top at the end.
  {
    const r = rng.fork('accent-wash');
    const pts = seeds(64, 'accent-wash-pts');
    const base = pal.accent;
    const wl = hexToLinear(oklchToHex({
      L: clamp(base.L * cfg.accWashL, 0.05, 0.85),
      C: base.C * 0.85, h: base.h,
    }));
    const wash = { r: wl.r, g: wl.g, b: wl.b };
    for (const p of pts) {
      const d = Math.hypot(p.x - acc.x, p.y - acc.y) / acc.r;
      if (r() > (1 - smoothstep(d - 0.1)) * 0.85) continue;
      strokeInto(under, Su, {
        x: p.x, y: p.y,
        len: r.range(220, 620) * cfg.len,
        width: r.range(28, 96),
        alpha: r.range(0.10, 0.30) * cfg.accWashA,
        col: wash, zone: acc,
        freqMul: 0.5, curlMul: 0.7, wob: 0.05, taper: 0.55,
        hardness: 0, gain: 1, dens0: 0.6, phase: r() * 100,
        lum: 0.3, lift: 0, dry: 0, rim: 0.5,
      });
    }
  }

  under.blur(7 * Su);
  if (progress) progress(0.35, 'underpainting');

  /**
   * Where a wash dried, and what it dried on.
   *
   * A pool of pigment does not dry evenly: it retreats and leaves its own
   * high-water line, a thin band noticeably darker than the film inside it. That
   * line is the single most convincing piece of evidence that a picture is paint
   * on paper rather than light on a screen, and there was none of it here.
   *
   * Three level-sets of a slow field give the contours; a second, slower field
   * masks them down to two or three places, because a wash edge that ran the full
   * width of the sheet in three parallel lines would be a contour map. The field
   * is built at half resolution and sampled up: a real drying edge is a few
   * millimetres on a half-metre sheet - several reference units - so it does not
   * need to be resolved any finer than that, and building it here costs a second
   * instead of ten.
   */
  const pool = new Float32Array(sw * sh);
  {
    const lv = [0.335, 0.512, 0.706];
    for (let py = 0, i = 0; py < sh; py++) {
      for (let px = 0; px < sw; px++, i++) {
        const rx = px / Su, ry = py / Su;
        const f = 0.5 + 0.5 * noise.fbm2(rx / 235 + 61, ry / 250 - 18, { octaves: 3, gain: 0.55 });
        const m = 0.5 + 0.5 * noise.fbm2(rx / 190 - 44, ry / 205 + 77, { octaves: 2 });
        const gate = smoothstep((m - 0.56) / 0.26);
        if (gate <= 0.002) continue;
        let acc = 0;
        for (let k = 0; k < 3; k++) {
          const d = Math.abs(f - lv[k]) / (0.0075 + 0.0045 * k);
          if (d < 1) { const t = 1 - d; acc += t * t * (3 - 2 * t) * (1 - 0.18 * k); }
        }
        pool[i] = acc * gate;
      }
    }
  }
  function poolAt(fx, fy) {
    let x = fx < 0 ? 0 : fx > sw - 1 ? sw - 1 : fx;
    let y = fy < 0 ? 0 : fy > sh - 1 ? sh - 1 : fy;
    const x0 = x | 0, y0 = y | 0;
    const x1 = x0 + 1 < sw ? x0 + 1 : x0, y1 = y0 + 1 < sh ? y0 + 1 : y0;
    const tx = x - x0, ty = y - y0;
    return pool[y0 * sw + x0] * (1 - tx) * (1 - ty) + pool[y0 * sw + x1] * tx * (1 - ty)
      + pool[y1 * sw + x0] * (1 - tx) * ty + pool[y1 * sw + x1] * tx * ty;
  }

  const ub = [0, 0, 0];
  const poolDark = cfg.ground[1] > 0.6 ? 0.32 : 0.27;
  surface.fillFn((px, py, out) => {
    under.sample(px * K, py * K, ub);
    const rx = px / S, ry = py / S;
    // The tooth of the sheet: a coarse random grain, a medium cloud of it, and
    // the long fine ribs of laid paper running one way only.
    const tooth = 1 + 0.130 * noise.noise2(rx / 4.2 + 40, ry / 4.2 - 12)
      + 0.070 * noise.fbm2(rx / 22 - 8, ry / 26 + 17, { octaves: 3 })
      + 0.048 * noise.noise2(rx / 110 + 3, ry / 2.0 - 61);
    const k = 1 - poolDark * Math.min(1.15, poolAt(px * K, py * K));
    out[0] = ub[0] * tooth * k; out[1] = ub[1] * tooth * k; out[2] = ub[2] * tooth * k;
  });

  // ====================================================== 3. broad wash marks

  // The missing middle: marks wide enough to read as a shape rather than a line,
  // soft enough to stay behind the drawing. Without these the picture is nothing
  // but hair at one scale.
  {
    const pts = seeds(60, 'wash');
    const r = rng.fork('wash-p');
    for (const p of pts) {
      if (r() > clamp(density(p.x, p.y) * 1.3, 0.02, 1)) continue;
      strokeInto(surface, S, {
        x: p.x, y: p.y,
        len: r.range(230, 700) * cfg.len,
        width: r.range(14, 46),
        alpha: r.range(0.045, 0.13) * cfg.washA,
        t0: pickInk(cfg.ink.wash, r()), tSpan: 0.14,
        freqMul: 0.7, curlMul: 0.8, wob: 0.06, taper: 0.5,
        hardness: 0, gain: 1, dens0: 0.16, phase: r() * 100,
        lum: 0.75, lift: 0.14, dry: 0.12, rim: 0.85,
      });
    }
  }

  // ============================================================ 4. gestures

  // ============================================================ 5. main body

  {
    const pts = seeds(48, 'mid');
    const r = rng.fork('mid-p');
    for (const p of pts) {
      if (r() > clamp(density(p.x, p.y) * 1.15, 0.02, 1)) continue;
      strokeInto(surface, S, {
        x: p.x, y: p.y,
        len: r.range(120, 420) * cfg.len,
        width: 1.5 + 13 * Math.pow(r(), 1.55),
        alpha: r.range(0.07, 0.26) * cfg.inkA,
        t0: r() < cfg.darkFrac ? pickInk(cfg.ink.deep, r()) : pickInk(cfg.ink.mid, r()), tSpan: 0.16,
        freqMul: 1.0, curlMul: r.range(0.6, 1.35), wob: 0.13, taper: 0.34,
        hardness: 0.44, edge: 0, side: r.bool(0.5) ? 1 : -1,
        gain: 1, dens0: 0.08, phase: r() * 100,
        lum: 0.55, lift: 0.10, dry: 0.22, rim: 0.6,
      });
    }
  }
  // Counter-current: a handful of marks travelling back against the drift.
  // Water does this at the edge of an eddy, and without it every mark on the
  // canvas is parallel to every other, which is the tell of a flow field.
  {
    const pts = seeds(102, 'counter');
    const r = rng.fork('counter-p');
    for (const p of pts) {
      if (r() > clamp(density(p.x, p.y) * 0.75, 0.02, 1)) continue;
      strokeInto(surface, S, {
        x: p.x, y: p.y, rev: true,
        len: r.range(90, 330) * cfg.len,
        width: 1.6 + 9 * Math.pow(r(), 1.7),
        alpha: r.range(0.06, 0.22) * cfg.inkA,
        t0: r() < cfg.darkFrac * 0.9 ? pickInk(cfg.ink.deep, r()) : pickInk(cfg.ink.mid, r()), tSpan: 0.14,
        freqMul: 1.15, curlMul: 1.0, wob: 0.16, taper: 0.5,
        hardness: 0.45, gain: 1, dens0: 0.10, phase: r() * 100,
        lum: 0.5, lift: 0.08, dry: 0.28, rim: 0.55, swell: 0.55,
      });
    }
  }

  if (progress) progress(0.6, 'current');

  // ====================================================== 6. incident, fine

  {
    const pts = seeds(46, 'fine');
    const r = rng.fork('fine-p');
    for (const p of pts) {
      const dn = density(p.x, p.y);
      if (r() > clamp(dn * dn * 1.5, 0.01, 1)) continue;
      strokeInto(surface, S, {
        x: p.x, y: p.y,
        len: r.range(50, 260) * cfg.len,
        width: 0.7 + 5.5 * Math.pow(r(), 2.0),
        alpha: r.range(0.14, 0.44) * cfg.inkA,
        t0: r() < cfg.darkFrac * 1.15 ? pickInk(cfg.ink.deep, r()) : pickInk(cfg.ink.fine, r()), tSpan: 0.10,
        freqMul: 1.3, curlMul: r.range(0.5, 1.3), wob: 0.20, taper: 0.26,
        hardness: 0.52, edge: r() < 0.30 ? r.range(0.5, 0.85) : 0, side: r.bool(0.5) ? 1 : -1,
        gain: 1.0, dens0: 0.02, phase: r() * 100,
        lum: 0.45, lift: 0.06, dry: 0.34, swell: 0.5,
      });
    }
  }

  // ======================================================== 7. the dark few

  {
    const pts = seeds(95, 'deep');
    const r = rng.fork('deep-p');
    let drawn = 0;
    for (const p of pts) {
      if (drawn >= cfg.deepCount) break;
      if (density(p.x, p.y) < 0.52) continue;
      drawn++;
      strokeInto(surface, S, {
        x: p.x, y: p.y,
        len: r.range(260, 760) * cfg.len,
        width: 2.5 + 20 * Math.pow(r(), 1.9),
        alpha: r.range(0.44, 0.92) * cfg.inkA,
        t0: pickInk(cfg.ink.deep, r()), tSpan: 0.05,
        freqMul: 0.85, curlMul: r.range(0.55, 1.45), wob: 0.07, taper: 0.40,
        hardness: 0.55, edge: r.range(0.55, 0.88), side: r.bool(0.5) ? 1 : -1,
        gain: 1, dens0: 0.30, phase: r() * 100,
        lum: 0.70, lift: 0, dry: 0.40, swell: 0.62, rim: 0.9,
      });
    }
  }

  // Ten to fourteen marks made with a loaded brush, and they are meant to run
  // the picture. They are placed rather than scattered - inside a zone chosen for
  // each work, ranked by how much light is on them and thinned so no two land on
  // top of each other - and each one begins with the blot where the brush was set
  // down. Against the light they are cut in the deepest ink; against the dark
  // they are laid in something that carries.
  const gestPlaces = [];
  {
    const r = rng.fork('gesture-p');
    const cand = poissonDisc(W + 160, H + 160, 62, rng.fork('gesture-pts'))
      .map((q) => ({ x: q.x - 80, y: q.y - 80 }))
      .map((q) => {
        const dz = zoneDist(q.x, q.y, 1);
        return { x: q.x, y: q.y, dz, lm: lumen(q.x, q.y), dn: density(q.x, q.y) };
      })
      .filter((q) => q.dz < 1.02 && q.dn > 0.24)
      .map((q) => {
        const ct = canvasT(q.x, q.y);
        return {
          ...q, ct,
          // Dark marks want light under them. Ranking candidates by the paint
          // already on the sheet is what puts the decisive marks in the lit
          // passage instead of losing them in the dark side of the picture.
          s: (1 - q.dz) * (0.35 + 1.5 * ct) + 0.25 * q.dn
            + 0.40 * noise.fbm2(q.x / 175 + 8, q.y / 175 - 3, { octaves: 2 }),
        };
      })
      .sort((a, b) => b.s - a.s);

    const sep = 132;
    for (const q of cand) {
      if (gestPlaces.length >= cfg.gestCount) break;
      let ok = true;
      for (const t of gestPlaces) if (Math.hypot(t.x - q.x, t.y - q.y) < sep) { ok = false; break; }
      if (ok) gestPlaces.push(q);
    }

    for (let i = 0; i < gestPlaces.length; i++) {
      const q = gestPlaces[i];
      const ct = q.ct;
      const goDark = ct > 0.22;
      const t0 = goDark
        ? clamp(ct - r.range(0.30, 0.78), 0, 1)
        : clamp(ct + r.range(0.18, 0.32), 0, 0.80);
      tone.into(headT(t0, ct), colBuf);
      const head = { r: colBuf[0], g: colBuf[1], b: colBuf[2] };
      const big = i < Math.ceil(cfg.gestCount * 0.45);
      // A light mark on a dark ground is a highlight, not a stroke of ink: it is
      // narrower, quieter, and there are fewer of them. Letting them be as broad
      // and as opaque as the dark ones turns the picture into chalk ribbons.
      const q2 = goDark ? 1 : 0.55;
      loadedMark(surface, S, {
        x: q.x, y: q.y,
        len: (big ? r.range(430, 1150) : r.range(190, 700)) * cfg.len,
        width: (big ? r.range(34, 82) : r.range(17, 44)) * (goDark ? 1 : 0.55),
        alpha: r.range(0.50, 0.90) * cfg.loadA * q2,
        t0, tSpan: 0.07, head,
        side: r.bool(0.5) ? 1 : -1,
        freqMul: 0.55, curlMul: r.range(0.30, 0.85), wob: 0.05,
        tail: r.range(0.68, 0.88), swell: r.range(0.30, 0.46), swellLen: r.range(130, 300),
        dry: r.range(0.08, 0.26), hard: r.range(0.62, 0.86), rag: r.range(0.16, 0.40),
        dens0: 0.62, lum: 0.30, lift: 0.05, rim: 0.5, phase: r() * 100,
      });
    }
  }

  // The clots: short, near-black, decisive. These are the marks a viewer at
  // arm's length reads as pigment rather than as atmosphere, so there are a lot
  // of them and they are allowed to be blunt.
  {
    const r = rng.fork('clot-p');
    const pts = poissonDisc(W, H, 54, rng.fork('clot-pts'));
    let drawn = 0;
    for (const p of rng.fork('clot-sh').shuffle(pts)) {
      if (drawn >= cfg.clotCount) break;
      const dz = zoneDist(p.x, p.y, 1.3);
      if (r() > (1 - smoothstep(dz - 0.15)) * clamp(density(p.x, p.y) * 1.5, 0, 1)) continue;
      drawn++;
      const ct = canvasT(p.x, p.y);
      const goDark = ct > 0.20;
      if (!goDark && r() < 0.7) { drawn--; continue; }
      const t0 = goDark
        ? clamp(ct - r.range(0.38, 0.95), 0, 1)
        : clamp(ct + r.range(0.22, 0.36), 0, 0.78);
      tone.into(headT(t0, ct), colBuf);
      const head = { r: colBuf[0], g: colBuf[1], b: colBuf[2] };
      loadedMark(surface, S, {
        x: p.x, y: p.y,
        len: r.range(150, 640) * cfg.len,
        width: 6 + 21 * Math.pow(r(), 1.8),
        alpha: r.range(0.55, 0.92) * cfg.loadA,
        t0, tSpan: 0.04, head,
        side: r.bool(0.5) ? 1 : -1,
        freqMul: r.range(0.7, 1.5), curlMul: r.range(0.5, 1.9), wob: 0.10,
        tail: r.range(0.62, 0.84), swell: r.range(0.34, 0.52), swellLen: r.range(60, 150),
        dry: r.range(0.06, 0.24), hard: r.range(0.66, 0.90), rag: r.range(0.20, 0.48),
        dens0: 0.70, lum: 0.22, lift: 0.03, rim: 0.35, phase: r() * 100,
      });
    }
  }

  // =========================================================== 8. the accent

  {
    const r = rng.fork('accent-p');
    const pts = seeds(38, 'accent');
    const base = pal.accent;
    for (const p of pts) {
      const d = Math.hypot(p.x - acc.x, p.y - acc.y) / acc.r;
      if (r() > (1 - smoothstep(d - 0.15)) * 0.45) continue;
      const lin = hexToLinear(oklchToHex({
        L: clamp(base.L + r.gaussian(0, 0.08), 0.12, 0.9),
        C: Math.max(0.012, base.C * r.range(0.42, 1.02)),
        h: base.h + r.gaussian(0, 7),
      }));
      strokeInto(surface, S, {
        x: p.x, y: p.y,
        len: r.range(200, 640) * cfg.len,
        width: r.range(2.5, 22),
        alpha: r.range(0.06, 0.30) * cfg.accStrokeA,
        col: { r: lin.r, g: lin.g, b: lin.b }, zone: acc,
        freqMul: 0.9, curlMul: 0.9, wob: 0.10, taper: 0.42,
        hardness: 0.2, gain: 1, dens0: 0.55, phase: r() * 100,
        lum: 0.4, lift: 0, dry: 0.30, swell: 0.55, rim: 0.8,
      });
    }
  }

  // The colour has to be a pigment, not a fringe. Two or three marks of the
  // accent laid with the chisel: one flank pooled against a hard boundary, the
  // other bled soft. Three parallel soft lozenges of a hue read as chromatic
  // aberration; one passage with an edge reads as something someone chose.
  {
    const r = rng.fork('accent-load');
    const base = pal.accent;
    const hd = hexToLinear(oklchToHex({
      L: clamp(base.L * 0.74, 0.08, 0.8), C: base.C * 1.02, h: base.h,
    }));
    for (let i = 0; i < cfg.accLoad; i++) {
      const lin = hexToLinear(oklchToHex({
        L: clamp(base.L + r.gaussian(0, 0.055), 0.14, 0.88),
        C: base.C * r.range(0.82, 1.12),
        h: base.h + r.gaussian(0, 5),
      }));
      loadedMark(surface, S, {
        x: acc.x + r.gaussian(0, acc.r * 0.36), y: acc.y + r.gaussian(0, acc.r * 0.36),
        len: r.range(180, 400) * cfg.len,
        width: r.range(10, 28),
        alpha: r.range(0.26, 0.50) * cfg.accStrokeA,
        col: { r: lin.r, g: lin.g, b: lin.b }, head: hd, zone: acc,
        t0: 0.5, tSpan: 0,
        side: r.bool(0.5) ? 1 : -1,
        freqMul: 0.7, curlMul: r.range(0.30, 0.85), wob: 0.05,
        tail: r.range(0.60, 0.84), swell: r.range(0.30, 0.46), swellLen: r.range(90, 210),
        dry: r.range(0.18, 0.38), hard: r.range(0.58, 0.84), rag: r.range(0.22, 0.46),
        dens0: 0.82, lum: 0.18, lift: 0, rim: 0.55, phase: r() * 100,
      });
    }
  }

  if (progress) progress(0.85, 'accent');

  // ====================================================== 9. into the calm

  // Two or three quiet marks that drift out into the empty water. A void with
  // nothing at all in it is not negative space, it is an unpainted corner; one
  // stray thread crossing it is what makes the emptiness deliberate.
  {
    const r = rng.fork('strays');
    const cand = poissonDisc(W, H, 130, rng.fork('stray-pts'))
      .map((q) => ({ x: q.x, y: q.y, d: density(q.x, q.y) }))
      .filter((q) => q.d < 0.30)
      .sort((a, b) => a.d - b.d);
    for (let i = 0; i < Math.min(cfg.strayCount, cand.length); i++) {
      const q = cand[i * 2 % Math.max(1, cand.length)];
      strokeInto(surface, S, {
        x: q.x, y: q.y,
        len: r.range(300, 780) * cfg.len,
        width: 1.6 + 7 * Math.pow(r(), 1.8),
        alpha: r.range(0.10, 0.30) * cfg.inkA,
        t0: r() < 0.5 ? pickInk(cfg.ink.deep, r()) : pickInk(cfg.ink.mid, r()), tSpan: 0.10,
        freqMul: 0.75, curlMul: 0.7, wob: 0.10, taper: 0.75,
        hardness: 0.45, gain: 1, dens0: 1, phase: r() * 100,
        lum: 0, lift: 0, dry: 0.34, rim: 0.7, swell: 0.5,
      });
    }
  }

  // ============================================================= 9. the silt

  // Everything above is a long stroke, and a picture made only of long strokes
  // has no grit in it. But grit is not sprinkled: it is dropped where the water
  // slows down and gives up what it was carrying, and there is none at all in
  // the places still moving. So the drifts are found first - two or three slack
  // pockets where the current is weakest and the load is heaviest - and the silt
  // is laid only in those, at three very different lengths, with genuinely empty
  // paper in between. Even scatter at even density is the whole giveaway.
  {
    const r = rng.fork('silt-p');

    const drifts = [];
    {
      const cs = poissonDisc(W, H, 150, rng.fork('silt-drift'))
        .map((q) => ({
          x: q.x, y: q.y,
          s: density(q.x, q.y) * (1 - 0.75 * turbulence(q.x, q.y))
            * (0.35 + 0.9 * lumen(q.x, q.y))
            * (0.6 + 0.6 * (0.5 + 0.5 * noise.fbm2(q.x / 200 + 91, q.y / 200 - 13, { octaves: 2 }))),
        }))
        .sort((a, b) => b.s - a.s);
      for (const q of cs) {
        if (drifts.length >= 3) break;
        let ok = true;
        for (const d of drifts) if (Math.hypot(d.x - q.x, d.y - q.y) < 210) { ok = false; break; }
        if (ok) drifts.push({ x: q.x, y: q.y, r: r.range(115, 240), a: r.range(0.55, 1.0) });
      }
    }
    if (drifts.length === 0) drifts.push({ x: W * 0.5, y: H * 0.6, r: 180, a: 0.8 });

    const base = pal.accent;
    const siltAcc = hexToLinear(oklchToHex({
      L: clamp(base.L * 0.62, 0.06, 0.7), C: base.C * 0.7, h: base.h,
    }));

    const pts = poissonDisc(W + 60, H + 60, 9, rng.fork('silt-pts'));
    for (const p of pts) {
      const x0 = p.x - 30 + r.gaussian(0, 2.6), y0 = p.y - 30 + r.gaussian(0, 2.6);
      let near = 0;
      for (const d of drifts) {
        const u = Math.hypot(x0 - d.x, y0 - d.y) / d.r
          + 0.30 * noise.fbm2(x0 / 90 + 7, y0 / 90 - 3, { octaves: 2 });
        if (u < 1.35) { const v = d.a * (1 - smoothstep(u * 0.78)); if (v > near) near = v; }
      }
      if (near <= 0.004) continue;
      const dn = density(x0, y0);
      if (r() > near * dn * (0.55 + 0.6 * lumen(x0, y0)) * cfg.siltA) continue;

      // Three populations, not one: dust, grain, and the occasional splinter
      // three times the length of anything around it.
      const kind = r();
      const len = kind < 0.62 ? r.range(2.5, 8) : kind < 0.93 ? r.range(8, 20) : r.range(20, 46);
      const rad = kind < 0.62 ? r.range(0.3, 0.9) : kind < 0.93 ? r.range(0.7, 1.8) : r.range(1.2, 3.2);
      const tinted = cfg.siltTint > 0 && r() < cfg.siltTint;
      if (tinted) {
        colObj.r = siltAcc.r; colObj.g = siltAcc.g; colObj.b = siltAcc.b;
      } else {
        const dark = r() < 0.80;
        const t = dark ? pickInk(cfg.ink.deep, r()) * 1.6 : pickInk(cfg.ink.fine, r());
        tone.into(clamp(t, 0, 1), colBuf);
        colObj.r = colBuf[0]; colObj.g = colBuf[1]; colObj.b = colBuf[2];
      }
      const alpha = (tinted ? r.range(0.10, 0.30) : r.range(0.16, 0.55)) * near;
      const d = flow(x0, y0, 1.6, 1.1);
      // Grit lies roughly along the current but not obediently so. Without this
      // wobble a drift of silt is a patch of parallel dashes at one spacing,
      // which reads as hatching or as scanner dirt, never as sediment.
      const jt = r.gaussian(0, 0.42) + 0.30 * noise.noise2(x0 / 55 + 3, y0 / 55 - 9);
      const jc = Math.cos(jt), js = Math.sin(jt);
      const ddx = d.x * jc - d.y * js, ddy = d.x * js + d.y * jc;
      const steps = Math.max(2, Math.ceil((len * S) / Math.max(0.5, rad * S * 0.45)));
      for (let k = 0; k <= steps; k++) {
        const u = k / steps;
        const e = smoothstep(Math.min(1, Math.min(u, 1 - u) * 3));
        const px = (x0 + ddx * len * (u - 0.5)) * S;
        const py = (y0 + ddy * len * (u - 0.5)) * S;
        deposit(surface, px, py, Math.max(0.08, rad * e * S), colObj, alpha * e, 0.5);
      }
    }
  }

  // ======================================================= 10. atmosphere

  {
    const bk = 0.22;
    const bw = Math.max(32, Math.round(width * bk));
    const bh = Math.max(32, Math.round(height * bk));
    const small = new Surface(bw, bh);
    const inv = 1 / bk;
    const sb = [0, 0, 0];
    small.fillFn((px, py, out) => {
      surface.sample(px * inv, py * inv, sb);
      out[0] = sb[0]; out[1] = sb[1]; out[2] = sb[2];
    });
    small.blur(Math.max(1, 5 * (bw / width) * S));
    const gb = [0, 0, 0];
    const d = surface.data;
    for (let y = 0, i = 0; y < height; y++) {
      for (let x = 0; x < width; x++, i += 3) {
        small.sample(x * bk, y * bk, gb);
        d[i] += gb[0] * 0.038; d[i + 1] += gb[1] * 0.038; d[i + 2] += gb[2] * 0.038;
        // The sheet is not underneath the paint, it is in it: the same grain
        // that stains the ground also breaks the highlights of every mark laid
        // on top, which is what stops a light passage reading as an airbrush.
        const g = 1 + 0.055 * noise.noise2(x / S / 4.2 + 40, y / S / 4.2 - 12)
          + 0.030 * noise.noise2(x / S / 110 + 3, y / S / 2.0 - 61);
        d[i] *= g; d[i + 1] *= g; d[i + 2] *= g;
      }
    }
  }

  surface.contrast(1.10, 0.15);
  surface.toneMap(1.0);
  surface.vignette(0.11, 2.5);

  // The darks must never bottom out. A channel driven to zero is a dead black
  // hole in what should be a deep, coloured shadow, so the floor is a whisper of
  // the darkest pigment in the palette rather than nothing at all - added, not
  // mixed, so it lifts the shadows without touching anything above them.
  {
    const floor = tone.at(0.05);
    const k = 0.9;
    const d = surface.data;
    for (let i = 0; i < d.length; i += 3) {
      d[i] += floor.r * k; d[i + 1] += floor.g * k; d[i + 2] += floor.b * k;
    }
  }

  surface.grain(rng.fork('grain'), { amount: 0.011, mono: false });
  surface.clamp();
  if (progress) progress(1, 'done');
}
