/**
 * JALI - the pierced screen, and the light that comes through it.
 *
 * Built the way the thing is built: a wall of stone, cut into panels, each panel
 * pierced with one repeated motif, then everything softened by weather. The grid
 * is doubled - the screen itself and the pattern it throws onto the surface
 * beyond, offset and out of focus.
 *
 * Everything spatial is expressed in REFERENCE pixels (a notional 1000px short
 * edge) and multiplied by ctx.S on the way to the canvas, so the same painting
 * arrives at 560px and at 5400px.
 */

import { hexToLinear } from '../lib/color.js';
import { subdivide, clamp, lerp, poissonDisc, catmullRom } from '../lib/geom.js';

// ---------------------------------------------------------------------------
// meta
// ---------------------------------------------------------------------------

export const meta = {
  id: 'jali',
  name: 'Jali',
  statement:
    'A wall cut until it is more absence than stone, and the light that survives the crossing. '
    + 'I am painting the second pattern rather than the first: not the screen but the shape it '
    + 'lays down on the floor an hour later, slack, out of true, already leaving.',
  medium: 'Generative pigment and ground marble dust on archival cotton rag',
  defaultAspect: 0.75,
  palettes: [
    {
      // Red sandstone at noon. Bleached gold coming through hot stone.
      name: 'Sandstone Noon',
      colors: ['#15100d', '#3a2018', '#6d3a26', '#b8562c', '#e0a55e', '#f7e8c8'],
    },
    {
      // Rain light. Indigo-green stone, a single passage of standing teal.
      name: 'Monsoon Lattice',
      colors: ['#0b1013', '#1a292b', '#33484a', '#128d7e', '#93aca4', '#e1e6da'],
    },
    {
      // Night. One lamp somewhere behind, everything else withheld.
      name: 'Lamp Behind Stone',
      colors: ['#05070d', '#0f1424', '#241f31', '#4a2e1c', '#c8761d', '#f4d295'],
    },
    {
      // Seen from the bright side: pale eroded limestone, dark interior beyond.
      name: 'Ash Screen, Verdigris',
      colors: ['#0e1417', '#1d2729', '#2f6b4e', '#6f7d71', '#a9ab9e', '#dbd5c4'],
    },
  ],
};

// ---------------------------------------------------------------------------
// small helpers
// ---------------------------------------------------------------------------

const sstep = (t) => { const x = t < 0 ? 0 : t > 1 ? 1 : t; return x * x * (3 - 2 * x); };
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Cheap integer hash -> [0,1). Used for per-cell irregularity without touching the rng stream. */
function ihash(a, b, salt) {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(salt | 0, 0x9e3779b1);
  h ^= h >>> 15; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Bilinear read from a scalar field laid out lw x lh. Grid coordinates, clamped. */
function bilerp(f, lw, lh, gx, gy) {
  let x = gx, y = gy;
  if (x < 0) x = 0; else if (x > lw - 1) x = lw - 1;
  if (y < 0) y = 0; else if (y > lh - 1) y = lh - 1;
  const x0 = x | 0, y0 = y | 0;
  const x1 = x0 + 1 < lw ? x0 + 1 : x0;
  const y1 = y0 + 1 < lh ? y0 + 1 : y0;
  const tx = x - x0, ty = y - y0;
  const a = f[y0 * lw + x0], b = f[y0 * lw + x1];
  const c = f[y1 * lw + x0], d = f[y1 * lw + x1];
  return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
}

/** Separable gaussian on a scalar field, in place. Cheap because these fields are small. */
function blurScalar(src, lw, lh, sigma) {
  if (!(sigma > 0)) return src;
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const size = radius * 2 + 1;
  const k = new Float32Array(size);
  const denom = 2 * sigma * sigma;
  let sum = 0;
  for (let i = 0; i < size; i++) { const d = i - radius; const v = Math.exp(-(d * d) / denom); k[i] = v; sum += v; }
  for (let i = 0; i < size; i++) k[i] /= sum;
  const tmp = new Float32Array(src.length);
  for (let y = 0; y < lh; y++) {
    const row = y * lw;
    for (let x = 0; x < lw; x++) {
      let acc = 0;
      for (let i = 0; i < size; i++) {
        let sx = x + i - radius;
        if (sx < 0) sx = 0; else if (sx >= lw) sx = lw - 1;
        acc += src[row + sx] * k[i];
      }
      tmp[row + x] = acc;
    }
  }
  for (let y = 0; y < lh; y++) {
    for (let x = 0; x < lw; x++) {
      let acc = 0;
      for (let i = 0; i < size; i++) {
        let sy = y + i - radius;
        if (sy < 0) sy = 0; else if (sy >= lh) sy = lh - 1;
        acc += tmp[sy * lw + x] * k[i];
      }
      src[y * lw + x] = acc;
    }
  }
  return src;
}

// ---------------------------------------------------------------------------
// the aperture motifs
//
// Each returns a signed distance in REFERENCE pixels: positive inside the hole,
// negative in the stone. Working in a real length unit (rather than a normalised
// 0..1 cell coordinate) is what lets a single evaluation drive both the crisp
// carved edge and the wider band where pigment pools against it.
// ---------------------------------------------------------------------------

const SOLID = -1e4;

// The value the cast pattern takes where the wall it was thrown from has run
// out. Every layer that reads the projection subtracts exactly this, so a region
// the pattern never reached is left alone rather than being quietly tinted.
const PROJ_NEUTRAL = 0.46;

// motifSD leaves what it learned about the cell it landed in here, so the painting
// can give every aperture its own light, its own edge and its own weather without
// a second lattice walk. [0] transmission hash, [1..2] outward direction from the
// cell centre, [3] a second hash for how the edge broke.
const CELL = [0.5, 0, 0, 0.5, 1];

// Pitch is quantised to a small related family. Free-running pitch per panel is
// what makes generated lattice work read as a swatch chart rather than a screen.
const PITCH_FAMILY = [
  { f: 1.0, w: 9 }, { f: 1.0, w: 9 }, { f: 1.52, w: 4.5 }, { f: 0.62, w: 2.6 }, { f: 2.3, w: 2.4 },
];

function motifSD(pan, ux, uy, noise, sizeMul) {
  const t = pan.type;

  CELL[0] = 0.5; CELL[1] = 0; CELL[2] = 0; CELL[3] = 0.5; CELL[4] = 1;
  if (t === 'solid') return SOLID;
  if (t === 'open') {
    // The one opening is an arch, not a rectangle. Nothing else in the painting
    // says architecture as directly, and it says it without drawing anything.
    const half = pan.archHalf;
    const ax = Math.abs(ux - pan.archCx);
    const spring = pan.archSpring;
    if (uy >= spring) return Math.min(half - ax, pan.archBot - uy);
    return half - Math.hypot(ax * pan.archSquash, spring - uy);
  }

  if (t === 'worley') {
    const s = pan.wscale;
    const w = noise.worley2(ux / s + pan.wox, uy / s + pan.woy);
    return (w.edge - pan.wt) * s * 0.85;
  }

  // Lattice motifs share a cell walk.
  const fx = (ux - pan.ox) / pan.pitchX;
  const fy = (uy - pan.oy) / pan.pitchY;
  const ix = Math.floor(fx), iy = Math.floor(fy);
  const dx = (fx - ix - 0.5) * pan.pitchX;
  const dy = (fy - iy - 0.5) * pan.pitchY;

  // A carver's hand: every hole a little different, and now and then one left uncut.
  const j = ihash(ix, iy, pan.salt);
  CELL[0] = ihash(ix, iy, pan.salt + 5501);
  CELL[3] = ihash(ix, iy, pan.salt + 8231);
  CELL[1] = dx; CELL[2] = dy;
  if (j < pan.blockP) return SOLID;
  // Two kinds of irregularity, and they are not the same kind. The per-cell hash
  // is the carver's arm tiring on this one hole; sizeMul is a slow field, so a
  // whole run of holes swells together the way a bad course of stone does.
  // Now and then the carver cut one hole for three. These are the only places
  // in the lattice where two scales meet, and without them a panel is a single
  // repeated size from edge to edge, which no hand-cut screen has ever been.
  const big = ihash(ix, iy, pan.salt + 6113) < pan.bigP ? 1.95 : 1;
  CELL[4] = big;
  const wobble = (0.91 + 0.19 * ihash(ix, iy, pan.salt + 977)) * sizeMul * big;
  const asym = big > 1 ? 0.34 : 0.13;
  const rx = pan.rx * wobble * (1 - asym * 0.5 + asym * ihash(ix, iy, pan.salt + 1741));
  const ry = pan.ry * wobble * (1 - asym * 0.5 + asym * ihash(ix, iy, pan.salt + 2593));

  const ax = dx < 0 ? -dx : dx;
  const ay = dy < 0 ? -dy : dy;

  let sd;
  if (t === 'rect') {
    // Anisotropic slot with softened corners.
    const q = Math.max(ax / rx, ay / ry);
    const corner = (ax / rx) * 0.62 + (ay / ry) * 0.62;
    sd = (1 - Math.max(q, corner)) * Math.min(rx, ry);
  } else if (t === 'lozenge') {
    const q = ax / rx + ay / ry;
    sd = (1 - q) * Math.min(rx, ry);
  } else if (t === 'octagon') {
    // A chiselled octagon is not a regular octagon. The diagonal facets are cut
    // last and they are always the ones that come out unequal, so give the four
    // of them their own reach per cell.
    const dg = 0.66 + 0.13 * ihash(ix, iy, pan.salt + 3313);
    const q = Math.max(ax, ay * (0.93 + 0.14 * ihash(ix, iy, pan.salt + 4127)), (ax + ay) * dg);
    sd = rx - q;
    // The small counter-hole at the cell corner - the star of an eight-point jali.
    const gx = fx - ix - (dx < 0 ? 0 : 1) + 0.5;
    const gy = fy - iy - (dy < 0 ? 0 : 1) + 0.5;
    const cx = Math.abs(gx * pan.pitchX), cy = Math.abs(gy * pan.pitchY);
    const sd2 = pan.rc - (cx + cy) * 0.78;
    if (sd2 > sd) sd = sd2;
  } else {
    // 'grid': superellipse, n = 4. Two square roots, no pow.
    const x2 = (ax / rx) * (ax / rx), y2 = (ay / ry) * (ay / ry);
    const q = Math.sqrt(Math.sqrt(x2 * x2 + y2 * y2));
    sd = (1 - q) * Math.min(rx, ry);
  }
  return sd;
}

// ---------------------------------------------------------------------------
// per-palette structure
// ---------------------------------------------------------------------------

function configFor(idx) {
  const base = {
    // colour roles, as indices into the palette (dark -> light)
    stone: [0, 1, 2],      // deepest stone, stone mid, stone where light rakes it
    ground: [0, 4, 5],     // what lies beyond: shadow, body, core
    accent: 3,
    halo: 5,
    inverted: false,
    primary: 'grid',
    secondary: 'lozenge',
    depth: 4,
    minPanel: 150,
    pitchTarget: 74,
    open: 0.60,
    voidSide: 1,         // +1 right/bottom, -1 left/top
    voidAxis: 'x',
    voidFrac: 0.24,
    lightX: 0.68, lightY: 0.30, lightR: 0.44,
    focX: 0.55, focY: 0.45,
    lightFloor: 0.10,
    lightGain: 1.0,
    glare: 0.10,
    projDX: 0, projDY: 40, projBlur: 5.5, projScale: 1.55, projShear: 0.10, projGain: 0.85, projGroundK: 0.62, projSign: 1,
    warpAmp: 7,
    solidP: 0.11, secondP: 0.12, growBias: 0, decayT: 0.34, stainK: 0.30, rake: 0.72,
    frame: 9,
    haze: 0.055,
    bloom: 0.42,
    vignette: 0.20,
    inkFloor: 0.0030,
    exposure: 1.0,
    tintCount: 1,
    grainK: 0.085,
    chipK: 1.5,
    // The cast pattern is not everywhere. Light arrives as a shaft with a
    // direction and an edge; where the shaft does not fall, there is no second
    // grid. Without this the projection reads as a double exposure.
    shaftAng: 1.15, shaftX: 0.55, shaftY: 0.45, shaftHalf: 0.30, shaftSoft: 0.26,
    runoffN: 14, runoffK: 0.10, runoffMul: 0.62,
    tintBoost: 1.0,
    lightTilt: 0,
    // One place where the screen has simply gone. A wall of identical apertures
    // has no event in it; a wall with a hole torn in it has nothing else.
    breachK: 0, breachX: 0.5, breachY: 0.5, breachR: 0.16,
    // A mass, not a fog. Something out of frame stands between the light and the
    // near corner of the floor, and its shadow has an edge you could point at.
    nearK: 0, nsX: 0.02, nsY: 0.80, nsAng: 0.64,
    bigP: 0.024,
  };
  if (idx === 0) {
    return { ...base,
      primary: 'octagon', secondary: 'grid',
      depth: 4, minPanel: 150, pitchTarget: 62, open: 0.60,
      voidSide: 1, voidFrac: 0.23, voidAxis: 'y',
      lightX: 0.68, lightY: 0.64, lightR: 0.36, lightFloor: 0.06, lightGain: 1.02, glare: 0.09,
      focX: 0.60, focY: 0.52,
      projDX: 26, projDY: 60, projBlur: 2.2, projScale: 2.05, projShear: 0.14, projGain: 0.95, projGroundK: 1.15,
      warpAmp: 6, solidP: 0.13, secondP: 0.12, growBias: -1, decayT: 0.36, stainK: 0.20, rake: 0.80,
      frame: 10, haze: 0.030, bloom: 0.46, vignette: 0.24, inkFloor: 0.0052, exposure: 1.16, tintCount: 1, grainK: 0.090, chipK: 1.6,
      shaftAng: 1.02, shaftX: 0.62, shaftY: 0.52, shaftHalf: 0.55, shaftSoft: 0.32,
      runoffN: 12, runoffK: 0.085, runoffMul: 0.70, tintBoost: 1.0, lightTilt: 0.045, breachK: 0,
      nearK: 0.56, nsX: 0.06, nsY: 0.795, nsAng: 0.60, bigP: 0.020 };
  }
  if (idx === 1) {
    return { ...base,
      primary: 'lozenge', secondary: 'grid',
      depth: 5, minPanel: 120, pitchTarget: 58, open: 0.66,
      voidSide: -1, voidFrac: 0.105,
      lightX: 0.34, lightY: 0.60, lightR: 0.46, lightFloor: 0.11, lightGain: 0.92, glare: 0.11,
      focX: 0.60, focY: 0.56,
      projDX: -20, projDY: 90, projBlur: 4.6, projScale: 1.62, projShear: -0.16, projGain: 0.80, projGroundK: 0.40,
      warpAmp: 9, solidP: 0.13, secondP: 0.10, growBias: 1, decayT: 0.26, stainK: 0.34, rake: 0.70,
      frame: 8, haze: 0.060, bloom: 0.44, vignette: 0.22, inkFloor: 0.0042, exposure: 1.20, tintCount: 2, grainK: 0.105, chipK: 1.7,
      shaftAng: 0.72, shaftX: 0.40, shaftY: 0.62, shaftHalf: 0.17, shaftSoft: 0.15,
      runoffN: 14, runoffK: 0.13, runoffMul: 0.85, tintBoost: 1.5, lightTilt: 0.055,
      breachK: 21, breachX: 0.81, breachY: 0.66, breachR: 0.112, bigP: 0.028 };
  }
  if (idx === 2) {
    return { ...base,
      primary: 'grid', secondary: 'octagon',
      depth: 5, minPanel: 130, pitchTarget: 50, open: 0.52,
      voidSide: 1, voidFrac: 0.15,
      lightX: 0.66, lightY: 0.68, lightR: 0.36, lightFloor: 0.050, lightGain: 1.30, glare: 0.15,
      focX: 0.50, focY: 0.62,
      projDX: 18, projDY: -70, projBlur: 5.0, projScale: 1.75, projShear: 0.08, projGain: 1.05, projGroundK: 0.55,
      warpAmp: 5, solidP: 0.17, secondP: 0.10, growBias: -1, decayT: 0.42, stainK: 0.18, rake: 0.66,
      frame: 11, haze: 0.045, bloom: 0.44, vignette: 0.26, inkFloor: 0.0040, exposure: 1.10, tintCount: 1, grainK: 0.080, chipK: 1.4,
      shaftAng: 1.28, shaftX: 0.58, shaftY: 0.66, shaftHalf: 0.26, shaftSoft: 0.20,
      runoffN: 10, runoffK: 0.07, runoffMul: 0.60, tintBoost: 1.0, lightTilt: 0.085,
      breachK: 46, breachX: 0.31, breachY: 0.26, breachR: 0.19, bigP: 0.022 };
  }
  return { ...base,
    inverted: true,
    stone: [3, 4, 5], ground: [0, 1, 3], accent: 2, halo: 4,
    primary: 'rect', secondary: 'lozenge',
    depth: 4, minPanel: 175, pitchTarget: 82, open: 0.50,
    voidSide: -1, voidFrac: 0.20,
    lightX: 0.36, lightY: 0.34, lightR: 0.44, lightFloor: 0.50, lightGain: 1.10, glare: 0.05,
    focX: 0.58, focY: 0.48,
    projDX: -16, projDY: 80, projBlur: 5.6, projScale: 1.72, projShear: -0.12, projGain: 0.70, projGroundK: 1.10, projSign: -1,
    warpAmp: 11, solidP: 0.09, secondP: 0.10, growBias: 4, decayT: 0.20, stainK: 0.46, rake: 0.28,
    frame: 13, haze: 0.075, bloom: 0.24, vignette: 0.20, inkFloor: 0.0034, exposure: 1.00, tintCount: 1, grainK: 0.115, chipK: 2.1,
    shaftAng: 0.90, shaftX: 0.36, shaftY: 0.34, shaftHalf: 0.30, shaftSoft: 0.24,
    runoffN: 16, runoffK: 0.30, runoffMul: 0.92, tintBoost: 1.45, lightTilt: -0.03, breachK: 0, bigP: 0.022 };
}

// ---------------------------------------------------------------------------
// paint
// ---------------------------------------------------------------------------

export function paint(surface, ctx) {
  const { rng, noise, palette, S, width: W, height: H, progress } = ctx;

  const pIdx = Math.max(0, meta.palettes.findIndex((p) => p.name === palette.name));
  const cfg = configFor(pIdx);

  // Reference space: identical numbers at every output resolution.
  const wRef = W / S, hRef = H / S;

  const cols = palette.colors;
  const lin = cols.map(hexToLinear);
  const inv = cfg.inverted;
  const stoneA = lin[cfg.stone[0]];    // deepest stone
  const stoneB = lin[cfg.stone[1]];    // stone mid
  const stoneLit = lin[cfg.stone[2]];  // stone where light rakes it
  const accent = lin[cfg.accent];      // the one saturated passage
  const lightDeep = lin[cfg.ground[0]];
  const lightMid = lin[cfg.ground[1]];
  const lightHot = lin[cfg.ground[2]];
  const haloC = lin[cfg.halo];

  // ------------------------------------------------------------------ fields
  // Every slowly-varying quantity lives on a small grid at a fixed cell count,
  // so it costs nothing per pixel and cannot change scale with resolution.
  const LP = 2.6; // reference px per low-res cell
  const lw = Math.max(12, Math.round(wRef / LP));
  const lh = Math.max(12, Math.round(hRef / LP));
  const N = lw * lh;

  const back = new Float32Array(N);   // luminous field beyond the screen
  const mot = new Float32Array(N);    // wash mottle
  const stoneT = new Float32Array(N); // stone value variation
  const warpX = new Float32Array(N);
  const warpY = new Float32Array(N);
  const jitX = new Float32Array(N);   // the lattice drifting off true, a run at a time
  const jitY = new Float32Array(N);
  const sizeF = new Float32Array(N);  // and swelling and shrinking, likewise
  const press = new Float32Array(N);  // pressure along a ruled edge
  const wob = new Float32Array(N);    // edge wobble for frames and jambs
  const foc = new Float32Array(N);    // 0 resolved, 1 dissolved
  const grow = new Float32Array(N);   // how far the cutting got, in reference px
  const decay = new Float32Array(N);  // where the geometry has eroded to cell walls
  const stain = new Float32Array(N);  // mineral bloom in the stone
  const shaft = new Float32Array(N);  // where the light actually falls
  const breach = new Float32Array(N); // where the stone has gone entirely

  const lx = cfg.lightX, ly = cfg.lightY, lr = cfg.lightR;
  const aspR = wRef / hRef;
  const shCos = Math.cos(cfg.shaftAng), shSin = Math.sin(cfg.shaftAng);

  for (let y = 0, i = 0; y < lh; y++) {
    for (let x = 0; x < lw; x++, i++) {
      const u = x / (lw - 1), v = y / (lh - 1);
      const nx = u * 3.0 * aspR, ny = v * 3.0;

      // The light beyond: a broad off-centre core, dragged about by a warp so it
      // never reads as a radial gradient.
      const dxl = (u - lx) * aspR, dyl = (v - ly);
      let d = Math.hypot(dxl, dyl) / lr;
      d += noise.fbm2(nx * 0.9 + 11.2, ny * 0.9 - 4.4, { octaves: 3 }) * 0.34;
      // A long shoulder rather than a disc: the light gathers somewhere and
      // thins outwards without ever quite going out.
      let b = 1 - sstep(d * 0.55);
      b = b * b * b;
      b = cfg.lightFloor + (1 - cfg.lightFloor) * b;
      b += (1 - v) * 0.055 - u * 0.02 * cfg.voidSide + (u - 0.5) * cfg.lightTilt;
      back[i] = clamp01(b);

      mot[i] = noise.warp2(nx * 1.15, ny * 1.15, { strength: 0.55, octaves: 4, warpFrequency: 0.5 });
      stoneT[i] = 0.5 + 0.5 * noise.warp2(nx * 2.1 + 30.5, ny * 2.1 - 12.0, { strength: 1.15, octaves: 4, warpFrequency: 0.7 });

        // How much of the screen is actually resolved. A painting looks at one
      // place; the rest of the wall dissolves. This drives the edge width of
      // every cut, which is far more convincing than blurring pixels afterwards.
      const fdx = (u - cfg.focX) * aspR, fdy = v - cfg.focY;
      let fo = sstep((Math.hypot(fdx, fdy) - 0.26) * 1.15);
      fo = clamp01(fo * 0.92 + noise.fbm2(nx * 1.5 - 3.3, ny * 1.5 + 19.0, { octaves: 3 }) * 0.18);
      foc[i] = fo;

      // How far the carving got. This is the field that stops the screen being a
      // punched sheet: the apertures swell, close and merge across the wall in
      // slow passages, and the stone thickens where the light never reaches.
      const g0 = 0.5 + 0.5 * noise.warp2(nx * 1.05 + 71.0, ny * 1.05 - 33.0, { strength: 1.3, octaves: 4, warpFrequency: 0.45 });
      const mass = sstep((Math.hypot(dxl, dyl) / lr - 0.70) * 1.15);
      grow[i] = lerp(-13, 8, g0) - 15 * mass + cfg.growBias;
      if (cfg.breachK > 0) {
        // The edge of the breach is not a circle. It is where the stone happened
        // to give, so the boundary is the same warped field that decides
        // everything else about the material - and it takes the mullions with
        // it, because a collapse does not respect the joints.
        const bdx = (u - cfg.breachX) * aspR, bdy = v - cfg.breachY;
        const br = Math.hypot(bdx, bdy) / cfg.breachR
          + noise.warp2(nx * 1.4 - 41.0, ny * 1.4 + 27.0, { strength: 1.2, octaves: 3 }) * 0.62 - 0.31;
        breach[i] = 1 - sstep((br - 0.62) * 1.35);
      }

      // Passages where the cut geometry has given way to something cellular.
      const d0 = noise.warp2(nx * 0.85 - 15.0, ny * 0.85 + 52.0, { strength: 1.0, octaves: 3, warpFrequency: 0.5 });
      decay[i] = sstep((d0 - cfg.decayT) * 3.2);

      const st = noise.warp2(nx * 1.9 + 8.0, ny * 1.9 + 66.0, { strength: 1.5, octaves: 4, warpFrequency: 0.8 });
      stain[i] = sstep((st - 0.52) * 4.2);

      // The shaft. A band of light with a direction, its edges eaten by whatever
      // it passed on the way in - so the cast lattice exists here and nowhere
      // else, and the second grid stops being a ghost laid over the whole sheet.
      {
        const across = (u - cfg.shaftX) * aspR * shSin - (v - cfg.shaftY) * shCos
          + noise.fbm2(nx * 0.7 + 101.0, ny * 0.7 - 55.0, { octaves: 3 }) * 0.10;
        shaft[i] = 1 - sstep((Math.abs(across) - cfg.shaftHalf) / cfg.shaftSoft);
      }

      // The whole slab very slightly out of true, and the wobble that keeps
      // every carved edge off the straight.
      warpX[i] = noise.fbm2(nx * 0.55 + 60.1, ny * 0.55 + 3.7, { octaves: 3 });
      warpY[i] = noise.fbm2(nx * 0.55 - 22.9, ny * 0.55 + 41.3, { octaves: 3 });
      wob[i] = noise.fbm2(nx * 4.2 + 8.8, ny * 4.2 - 17.1, { octaves: 4 });
      // Faster than the slab-warp and slower than a single cell: this is the
      // scale at which a course of holes wanders off the setting-out line
      // together. Per-cell jitter twitches; this drifts, which is what a hand does.
      jitX[i] = noise.fbm2(nx * 1.15 + 5.3, ny * 1.15 - 88.0, { octaves: 2 }) * 1.55
        + noise.fbm2(nx * 3.6 + 21.0, ny * 3.6 - 5.0, { octaves: 2 }) * 0.62;
      jitY[i] = noise.fbm2(nx * 1.15 - 71.4, ny * 1.15 + 12.9, { octaves: 2 }) * 1.55
        + noise.fbm2(nx * 3.6 - 44.0, ny * 3.6 + 31.0, { octaves: 2 }) * 0.62;
      sizeF[i] = noise.fbm2(nx * 1.8 + 44.0, ny * 1.8 + 5.0, { octaves: 3 });
      press[i] = noise.fbm2(nx * 3.3 - 26.0, ny * 3.3 + 74.5, { octaves: 3 });
    }
  }
  blurScalar(back, lw, lh, 2.2);
  blurScalar(foc, lw, lh, 3.0);
  blurScalar(grow, lw, lh, 1.6);
  blurScalar(decay, lw, lh, 1.8);
  blurScalar(stain, lw, lh, 2.4);
  blurScalar(shaft, lw, lh, 2.0);
  if (cfg.breachK > 0) blurScalar(breach, lw, lh, 1.2);
  progress(0.12, 'fields');

  // Paper tooth at reference resolution: fine, but the same fineness everywhere.
  const tw = Math.max(16, Math.round(wRef)), th = Math.max(16, Math.round(hRef));
  const tooth = new Float32Array(tw * th);
  const trng = rng.fork('tooth');
  for (let i = 0; i < tooth.length; i++) tooth[i] = trng() - 0.5;
  const dimple = tooth.slice();
  blurScalar(tooth, tw, th, 0.62);
  blurScalar(dimple, tw, th, 2.6);   // the cold-press dimple, a scale up from the fibre
  for (let i = 0; i < tooth.length; i++) tooth[i] = tooth[i] * 3.0 + dimple[i] * 5.4;

  // Granulation. A pigment that flocculates settles into the dips of the sheet and
  // leaves the peaks bare, so a wash of it is not a smooth tint but a scatter of
  // grains with quiet paper between them. This is the layer that has to survive
  // INTO the light: a lit passage of paper is more granular than a dark one, not
  // less, and getting that backwards is what makes light through a hole look like
  // a defocused photograph instead of pigment.
  const gran = new Float32Array(tw * th);
  {
    const grng = rng.fork('granulation');
    for (let i = 0; i < gran.length; i++) gran[i] = grng() - 0.5;
    const coarse = gran.slice();
    blurScalar(gran, tw, th, 1.05);
    blurScalar(coarse, tw, th, 3.4);
    // scale each band to unit-ish deviation, then push the tails so it clumps
    for (let i = 0; i < gran.length; i++) {
      const v = gran[i] * 5.6 + coarse[i] * 9.0;
      const c = v < -1.6 ? -1.6 : v > 1.6 ? 1.6 : v;
      gran[i] = c * c * c * 0.26 + c * 0.22;
    }
  }

  // ------------------------------------------------------------------ ground
  // The light first. Everything after this is stone laid over it.
  const gLo = lightDeep, gMid = lightMid, gHi = lightHot;
  surface.fillFn((x, y, out) => {
    const xr = (x + 0.5) / S, yr = (y + 0.5) / S;
    const gx = xr / LP, gy = yr / LP;
    const b = bilerp(back, lw, lh, gx, gy);
    const m = bilerp(mot, lw, lh, gx, gy);
    // The mottle is wash, not weather. It works hardest where the light is
    // weakest, so the dark half of the sheet is never a flat field.
    let t = clamp01(b + m * 0.24 * (1 - b * 0.28));
    const s1 = sstep(t * 1.18);
    const s2 = sstep((t - 0.60) * 2.5);
    let r = gLo.r + (gMid.r - gLo.r) * s1, g = gLo.g + (gMid.g - gLo.g) * s1, bb = gLo.b + (gMid.b - gLo.b) * s1;
    r += (gHi.r - r) * s2; g += (gHi.g - g) * s2; bb += (gHi.b - bb) * s2;
    const gain = cfg.lightGain * (0.62 + 0.52 * b);
    // The light is laid on the same sheet as everything else. Tooth and grain go
    // in here, before the stone, so that what comes through a hole is a washed
    // paper surface and not a lamp.
    const to = bilerp(tooth, tw, th, xr, yr) * 0.085;
    const gv = bilerp(gran, tw, th, xr, yr) * cfg.grainK * 0.85;
    const k = gain * (1 + to) * (1 - gv);
    r *= k; g *= k; bb *= k;
    out[0] = r; out[1] = g; out[2] = bb;
  });
  progress(0.24, 'ground');

  // ------------------------------------------------------------------ panels
  // The screen occupies everything except an open margin on one side, and bleeds
  // off the other three edges of the frame.
  const bleed = 90;
  const alongY = cfg.voidAxis === 'y';
  const voidD = cfg.voidFrac * (alongY ? hRef : wRef);
  // Where the wall stops. In one of these paintings it stops at the floor
  // rather than at a jamb, and the light lies down instead of standing up.
  const jambPos = cfg.voidSide > 0 ? (alongY ? hRef : wRef) - voidD : voidD;
  const rectX = alongY ? -bleed : (cfg.voidSide > 0 ? -bleed : voidD);
  const rectW = alongY ? wRef + bleed * 2 : wRef - voidD + bleed;
  const rectY = alongY ? (cfg.voidSide > 0 ? -bleed : voidD) : -bleed;
  const rectH = alongY ? hRef - voidD + bleed : hRef + bleed * 2;

  let panels = subdivide(rectX, rectY, rectW, rectH, cfg.depth, rng, { bias: 0.82, minSize: cfg.minPanel });
  // Second pass: break a few of the larger panels down again, so the work carries
  // more than one scale of structure.
  const refined = [];
  for (const p of panels) {
    const big = p.w * p.h > (cfg.minPanel * 3.4) ** 2;
    if (big && rng.bool(0.55)) {
      refined.push(...subdivide(p.x, p.y, p.w, p.h, rng.int(1, 2), rng, { bias: 0.78, minSize: cfg.minPanel * 0.66 }));
    } else refined.push(p);
  }
  panels = refined;

  // Assign a motif to each panel. One motif dominates - a real screen is one idea
  // repeated, not a sampler - with solid mass, an eroded passage and one opening.
  const basePitch = cfg.pitchTarget;
  const screenRot = rng.gaussian(0, 0.013);
  for (const p of panels) {
    p.cx = p.x + p.w * 0.5; p.cy = p.y + p.h * 0.5;
    // Erosion and the thickening of the stone are fields across the whole wall,
    // not panel-shaped. A panel chooses only its motif - or chooses to stay a
    // blank slab, which is the largest mass the composition has.
    const r = rng();
    p.type = r < cfg.solidP ? 'solid' : r < cfg.solidP + cfg.secondP ? cfg.secondary : cfg.primary;

    // ONE screen, not a wall of samples. Every panel walks the same lattice, in
    // the same phase, at a pitch from a small related family - so where two
    // panels meet, the cutting continues across the joint the way it does in a
    // slab that was carved as one piece.
    const f = rng.weighted(PITCH_FAMILY, (q) => q.w).f;
    p.pitchX = basePitch * f;
    p.pitchY = p.type === 'rect' ? p.pitchX * 2.35 : p.pitchX;
    p.ox = 0; p.oy = 0;

    const openF = cfg.open * rng.range(0.90, 1.10);
    p.rx = p.pitchX * 0.5 * openF;
    p.ry = p.pitchY * 0.5 * (p.type === 'rect' ? Math.min(1.0, openF * 1.25) : openF);
    p.rc = p.pitchX * 0.5 * openF * 0.62;
    p.blockP = rng.range(0.0, 0.055);
    p.bigP = cfg.bigP;
    p.salt = rng.int(1, 1 << 20);
    // The slab as a whole is off plumb; each field within it only barely.
    p.rot = screenRot + rng.gaussian(0, 0.0035);
    p.cos = Math.cos(p.rot); p.sin = Math.sin(p.rot);
    p.frame = cfg.frame * rng.range(0.7, 1.5);
    // Four edges, four separate setting-out errors. Adjacent panels therefore
    // disagree about where their shared mullion is, by a few millimetres.
    // Hashed rather than drawn from the stream: the composition of this series
    // is settled and must not be reshuffled by adding a source of variation.
    const eh = (k) => (ihash(p.x | 0, p.y | 0, k) - 0.5) * 6.4;
    p.eL = eh(11); p.eR = eh(29); p.eT = eh(47); p.eB = eh(83);
    // The edge where the whole screen stops is not a mullion, it is a broken
    // arris, and it must wander several times as far or the wall ends on a
    // ruled line and the picture falls into two pieces of paper.
    p.jL = Math.abs(p.x - rectX) < 1.5 ? 1 : 0;
    p.jR = Math.abs(p.x + p.w - (rectX + rectW)) < 1.5 ? 1 : 0;
    p.jT = Math.abs(p.y - rectY) < 1.5 ? 1 : 0;
    p.jB = Math.abs(p.y + p.h - (rectY + rectH)) < 1.5 ? 1 : 0;
    p.arr = (p.jL || p.jR || p.jT || p.jB) ? 1 : 0;
    p.wscale = cfg.pitchTarget * rng.range(0.5, 0.8);
    p.wox = rng.range(0, 90); p.woy = rng.range(0, 90);
    p.wt = rng.range(0.20, 0.30);
    p.tint = 0;
    // distance from the light, used to bias which panel becomes the opening
    p.lightD = Math.hypot((p.cx / wRef - lx) * aspR, p.cy / hRef - ly);
  }

  // The opening: one large panel near the light is left uncut. This is the breath.
  {
    // Near the light, taller than wide, large - and never in the middle of the
    // sheet, which is the one place it must not be.
    const score = (p) => p.lightD
      - 0.22 * clamp01(p.h / p.w - 0.85)
      - 0.10 * clamp01(p.w * p.h / (cfg.minPanel * 4) ** 2)
      + 1.30 * Math.abs(Math.abs(p.cx / wRef - 0.5) - 0.235)
      + (p.cy < hRef * 0.12 || p.cy > hRef * 0.9 ? 0.5 : 0);
    const cands = panels.filter((p) => p.w * p.h > (cfg.minPanel * 1.4) ** 2 && p.w > cfg.minPanel * 1.1);
    const pool = (cands.length ? cands : panels).slice().sort((a, b) => score(a) - score(b));
    const chosen = pool[Math.min(pool.length - 1, rng.int(0, Math.min(1, pool.length - 1)))];
    chosen.type = 'open';
    chosen.frame = 2;
    const inset = cfg.frame * 2.2;
    chosen.archCx = chosen.cx + rng.range(-0.06, 0.06) * chosen.w;
    chosen.archHalf = Math.min(chosen.w * 0.5 - inset, chosen.h * 0.42);
    chosen.archBot = Math.min(chosen.y + chosen.h - inset, hRef + 60);
    chosen.archSpring = Math.min(chosen.archBot - chosen.archHalf * 0.9,
      chosen.y + inset + chosen.archHalf * rng.range(0.9, 1.5));
    chosen.archSquash = rng.range(0.94, 1.12);
  }
  // One or two panels take colour: light arriving through them has been somewhere.
  {
    // Sorted into the light, not scattered: a colour nobody can see is not a
    // colour, and the one saturated passage has to sit where the eye already is.
    const pool = rng.shuffle(panels.filter((p) => p.type !== 'solid' && p.type !== 'open'))
      .sort((a, b) => a.lightD - b.lightD);
    for (let i = 0; i < Math.min(cfg.tintCount, pool.length); i++) {
      pool[i].tint = Math.min(1, rng.range(0.45, 0.80) * cfg.tintBoost);
    }
  }

  progress(0.32, 'structure');

  // --------------------------------------------------- projection (low-res)
  // The same lattice thrown onto whatever lies beyond, displaced and unfocused.
  const proj = new Float32Array(N);
  {
    // Not an offset copy - a projection. The screen's pattern is thrown, larger
    // and slewed, onto whatever stands beyond it, and it lands centred on the
    // open ground beside the wall rather than on the wall itself.
    const scx = rectX + rectW * 0.5, scy = rectY + rectH * 0.5;
    const tx = alongY ? wRef * 0.5 : jambPos + (cfg.voidSide > 0 ? voidD * 0.45 : -voidD * 0.45);
    const ty = alongY ? jambPos + (cfg.voidSide > 0 ? voidD * 0.5 : -voidD * 0.5) : hRef * 0.5 + cfg.projDY;
    const ps = cfg.projScale, sh = cfg.projShear;
    for (let y = 0, i = 0; y < lh; y++) {
      for (let x = 0; x < lw; x++, i++) {
        const xr = x * LP, yr = y * LP;
        let px, py;
        if (alongY) {
          // Onto a floor. A pattern lying down is not a pattern standing up: it
          // is crushed together where it meets the wall and opens out towards
          // the near edge of the sheet. Without the foreshortening the cast
          // grid reads as the wall gone out of focus.
          const tt = clamp01((yr - jambPos) * (cfg.voidSide > 0 ? 1 : -1) / Math.max(1, voidD));
          const near = Math.pow(1 - tt, 0.52);
          py = rectY + rectH * (0.06 + 0.94 * near);
          const mag = ps * (0.42 + 2.0 * tt);
          px = scx + (xr - tx) / mag + (0.5 - tt) * sh * wRef;
        } else {
          py = scy + (yr - ty) / ps;
          px = scx + (xr - tx) / ps + (py - scy) * sh;
        }
        // Feather where the source runs off the wall, or the projection acquires
        // a hard diagonal edge of its own - the most obviously fake thing a
        // cast pattern can do.
        const inX = Math.min(px - rectX, rectX + rectW - px);
        const inY = Math.min(py - rectY, rectY + rectH - py);
        // Where the floor begins is not a line. The pattern comes in over a
        // broad band that follows the same wandering foot the stone does -
        // switching it on over 30px produced a ruled horizon across the sheet,
        // which read as two renders composited rather than one surface.
        const foot = alongY
          ? noise.fbm2(xr / 210 + 3.9, 12.7, { octaves: 3 }) * 30
            + noise.fbm2(xr / 46 - 8.1, 4.2, { octaves: 2 }) * 11
          : noise.fbm2(6.1, yr / 210 - 2.4, { octaves: 3 }) * 30;
        const m = sstep(Math.min(inX, inY) / 100)
          * (alongY
            ? sstep(((yr - jambPos - foot) * (cfg.voidSide > 0 ? 1 : -1)) / 105)
            : 1);
        proj[i] = PROJ_NEUTRAL + (opennessAt(panels, px, py, noise) - PROJ_NEUTRAL) * m;
      }
    }
  }
  blurScalar(proj, lw, lh, cfg.projBlur / LP);
  progress(0.40, 'projection');

  // The cast pattern first, lying on whatever is behind the wall - so the void
  // beside the screen carries the shape of the screen, an hour out of register.
  {
    const data0 = surface.data;
    const pg = cfg.projGroundK;
    for (let y = 0, i = 0; y < H; y++) {
      const gy = ((y + 0.5) / S) / LP;
      for (let x = 0; x < W; x++, i += 3) {
        const gx = ((x + 0.5) / S) / LP;
        const pj = bilerp(proj, lw, lh, gx, gy);
        const b = bilerp(back, lw, lh, gx, gy);
        const to = bilerp(tooth, tw, th, (x + 0.5) / S, (y + 0.5) / S);
        const k = 1 + (pj - PROJ_NEUTRAL + to * 0.045) * pg * cfg.projSign * (0.35 + 0.8 * b);
        data0[i] *= k; data0[i + 1] *= k; data0[i + 2] *= k;
      }
    }
  }

  // ------------------------------------------------------------- the screen
  const data = surface.data;
  const warpAmp = cfg.warpAmp;
  const chipK = cfg.chipK;
  const breachK = cfg.breachK;
  const accentL = Math.max(1e-4, 0.2126 * accent.r + 0.7152 * accent.g + 0.0722 * accent.b);
  // unit vector pointing away from the light, in reference space
  let ldxN = 0.5 - lx, ldyN = 0.5 - ly;
  { const m = Math.hypot(ldxN, ldyN) || 1; ldxN /= m; ldyN /= m; }

  // The outer arris is allowed to run past its panel and into the open ground,
  // which is the only way the edge of the wall can be anything but a ruled line:
  // a wander that can bite inward but never bulge outward still leaves a
  // perfectly straight silhouette on the light side.
  const OVER = 76;
  for (const pan of panels) {
    const x0 = Math.max(0, Math.floor((pan.x - pan.jL * OVER) * S));
    const x1 = Math.min(W, Math.ceil((pan.x + pan.w + pan.jR * OVER) * S));
    const y0 = Math.max(0, Math.floor((pan.y - pan.jT * OVER) * S));
    const y1 = Math.min(H, Math.ceil((pan.y + pan.h + pan.jB * OVER) * S));
    const px1 = pan.x + pan.w, py1 = pan.y + pan.h;

    for (let y = y0; y < y1; y++) {
      const yr = (y + 0.5) / S;
      const gy = yr / LP;
      let i = (y * W + x0) * 3;
      for (let x = x0; x < x1; x++, i += 3) {
        const xr = (x + 0.5) / S;
        const gx = xr / LP;

        // out of true
        const wx = bilerp(warpX, lw, lh, gx, gy) * warpAmp;
        const wy = bilerp(warpY, lw, lh, gx, gy) * warpAmp;
        // and off the setting-out line: a course of holes leaning together
        const jx = bilerp(jitX, lw, lh, gx, gy) * 3.6;
        const jy = bilerp(jitY, lw, lh, gx, gy) * 3.6;
        let ux = xr + wx, uy = yr + wy;

        // the panel's own lattice is set very slightly off plumb
        const rdx = ux + jx - pan.cx, rdy = uy + jy - pan.cy;
        const lxp = pan.cx + rdx * pan.cos - rdy * pan.sin;
        const lyp = pan.cy + rdx * pan.sin + rdy * pan.cos;

        // frame: a mullion is a straightedge held by a person. It wanders along
        // its length, its width is not constant, and where two of them meet the
        // meeting is approximate. Each of the four gets its own wander and its
        // own setting-out error so the junctions do not close.
        const wgL = bilerp(wob, lw, lh, gx, gy);
        const wgR = bilerp(wob, lw, lh, gx + 37.0, gy - 21.0);
        const wgT = bilerp(wob, lw, lh, gx - 63.0, gy + 44.0);
        const wgB = bilerp(wob, lw, lh, gx + 91.0, gy + 12.0);
        // a long slow wander on top of the short one, for the outer arris
        // The outer arris of the whole screen is a different animal from a
        // mullion. It is a broken edge: it wanders tens of millimetres, it is
        // notched, and beyond it there is no stone at all. Handling it as a
        // frame - the obvious thing - leaves a band of stone ending on a ruled
        // line, which is exactly the seam that made the wall and the floor read
        // as two sheets of paper laid side by side.
        const slowX = bilerp(warpX, lw, lh, gx + 5.0, gy - 9.0) * 34;
        const slowY = bilerp(warpY, lw, lh, gx - 11.0, gy + 3.0) * 34;
        // A broken edge is not evenly broken. Long passages of it are nearly
        // sound and then it loses twenty millimetres at once; an even serration
        // along the whole run reads as a comb, which is worse than a ruled line.
        const notch = pan.arr
          ? (noise.noise2(ux / 26.0 - 12.0, uy / 26.0 + 66.0) * 13
            + noise.noise2(ux / 9.5 + 4.0, uy / 9.5 - 30.0) * 3.4)
            * (0.22 + 1.5 * clamp01(0.5 + bilerp(press, lw, lh, gx - 9.0, gy + 31.0) * 1.1))
          : 0;
        const w1 = wgL * 6.2 + pan.jL * (wgL * 15.0 + slowX + notch);
        const w2 = wgR * 6.2 + pan.jR * (wgR * 15.0 - slowX + notch);
        const w3 = wgT * 6.2 + pan.jT * (wgT * 15.0 + slowY + notch);
        const w4 = wgB * 6.2 + pan.jB * (wgB * 15.0 - slowY + notch);
        const dL = (ux - pan.x) + w1 + pan.eL, dR = (px1 - ux) + w2 + pan.eR;
        const dT = (uy - pan.y) + w3 + pan.eT, dB = (py1 - uy) + w4 + pan.eB;
        // how far inside the silhouette of the wall we are - only the jamb
        // sides bound it; the internal mullions do not stop the stone
        let dOut = 1e4;
        if (pan.jL && dL < dOut) dOut = dL;
        if (pan.jR && dR < dOut) dOut = dR;
        if (pan.jT && dT < dOut) dOut = dT;
        if (pan.jB && dB < dOut) dOut = dB;
        // the frame band itself thickens and thins along the run
        const bf = breachK > 0 ? bilerp(breach, lw, lh, gx, gy) : 0;
        const frameW = pan.frame * (0.72 + 0.56 * clamp01(0.5 + bilerp(press, lw, lh, gx, gy) * 0.8))
          * (1 - clamp01(bf * 1.5));
        const brc = bf * breachK;
        const dEdge = Math.min(dL, dR, dT, dB) - frameW + brc;

        const smul = 1 + bilerp(sizeF, lw, lh, gx, gy) * 0.115;
        let sd = motifSD(pan, lxp, lyp, noise, smul);
        const fo = bilerp(foc, lw, lh, gx, gy);
        if (pan.type === 'open') {
          // The reveal: an opening this size is cut through a thickness, and
          // the thickness shows as a band of shadow inside the jamb.
          sd -= bilerp(wob, lw, lh, gx, gy) * 5.0;
        } else {
          const dc = bilerp(decay, lw, lh, gx, gy);
          if (dc > 0.02) {
            const ws = pan.wscale;
            const wv = noise.worley2(lxp / ws + pan.wox, lyp / ws + pan.woy);
            sd += ((wv.edge - pan.wt) * ws * 0.85 - sd) * dc;
          }
          sd += bilerp(grow, lw, lh, gx, gy) + brc;
          // The cut edge is chipped. Stone comes away in flakes at two scales -
          // a bite the width of a chisel and a crumb the width of a grain - and
          // without this every aperture is a drawn primitive with a perfect
          // outline, which is the single most machine-like thing a screen can do.
          const chip = noise.noise2(ux / 5.4 + 91.0, uy / 5.4 - 47.0) * 0.62
            + noise.noise2(ux / 17.0 + 13.0, uy / 17.0 + 61.0) * 1.05;
          sd += chip * chipK * (1 - 0.45 * fo) * CELL[4] * (1 + 3.4 * bf * (1 - bf));
          if (bf > 0.28) {
            // Inside the breach there is no stone at all - not a lattice with
            // wider holes, and not an uncut slab that happened to survive. It
            // takes the blank panels with it, or the collapse ends on the
            // rectangle of whichever panel refused to fall.
            const bOpen = bf * 62 - 26 + chip * chipK * 2.6;
            if (sd < bOpen) sd = bOpen;
          }
        }
        if (dEdge < sd) sd = dEdge;

        // Edge width varies across the picture: crisp where the eye is, gone
        // soft everywhere else.
        // The opening is the one thing large enough for its edge to be seen as
        // a thickness rather than a line, so it is never as crisp as the cuts.
        const soften = pan.type === 'open' ? 1.9 : 1;
        // A real cut is crisp where the chisel entered and crumbling on the far
        // side of the hole, so edge hardness varies per aperture AND around each
        // aperture. Uniform feathering all round is what reads as laser-cut card.
        let hardMul = 1;
        if (pan.type !== 'open') {
          const ox = CELL[1], oy = CELL[2];
          const om = Math.sqrt(ox * ox + oy * oy) + 1e-6;
          const facing = (ox * ldxN + oy * ldyN) / om;   // +1 = away from the light
          hardMul = (0.48 + 1.65 * CELL[3]) * (1 + 1.25 * facing);
          if (hardMul < 0.34) hardMul = 0.34;
        }
        const eOpen = Math.max(0.85, (1.0 + fo * fo * 9.5) * soften * hardMul * S);
        const eRim = Math.max(1.6, (5.0 + fo * 11.0) * soften * S);
        const eBleed = Math.max(2.4, (12.0 + fo * 20.0) * soften * S);

        const cov = dOut > 70 ? 1 : sstep(dOut * S / Math.max(0.9, 1.6 * S) + 0.5);
        if (cov <= 0.002) continue;

        const sdPx = sd * S;
        const open = sstep(sdPx / eOpen + 0.5);
        if (open > 0.9985) {
          if (pan.type === 'open') {
            // Inside the opening. This is the biggest, brightest shape in the
            // picture and it must not be a blank slab: an opening is cut through
            // a thickness, so the reveal shades it at the jambs, the vault sits
            // in its own shadow, and the sill takes the bounce. Then the wash
            // over all of it, because it is still a passage of paint.
            const jamb = 1 - sstep(sd / 58);
            const vt = clamp01((pan.archSpring + pan.archHalf * 0.30 - uy) / (pan.archHalf * 1.6));
            const sill = clamp01((uy - pan.archSpring) / Math.max(1, pan.archBot - pan.archSpring));
            // Which way the reveal faces. One jamb is in the light and the
            // opposite one is not, so the opening is a lit form and not a slab.
            const across = (ux - pan.archCx) / Math.max(1, pan.archHalf);
            const m2 = bilerp(mot, lw, lh, gx, gy);
            const to2 = bilerp(tooth, tw, th, xr, yr);
            // and it looks into a space, not at a lit card: the far side of the
            // opening falls away, and the wash inside it moves.
            const deep = 1 - 0.20 * sstep((0.62 - sill) * 1.4) * (0.4 + 0.6 * jamb);
            const k = (1 - 0.46 * jamb - 0.30 * vt * vt + 0.13 * sill * sill)
              * (1 + across * (lx > 0.5 ? 0.24 : -0.24))
              * (1 + m2 * 0.40 + to2 * 0.06) * deep;
            // colour bounced off the reveal - a hole in a wall is never neutral
            const bk = 0.22 * jamb + 0.07 * vt;
            const kk = 1 + (k - 1) * cov, bkk = bk * cov;
            data[i] = data[i] * kk + stoneLit.r * bkk;
            data[i + 1] = data[i + 1] * kk + stoneLit.g * bkk;
            data[i + 2] = data[i + 2] * kk + stoneLit.b * bkk;
          } else {
            // The middle of an aperture is not the ground untouched. Whatever
            // arrives here has crossed a hole in a slab: the slab has a
            // thickness, this particular hole has its own dust and its own
            // depth, and if the panel is one of the two that took colour then
            // the light has been through something mineral on the way.
            // Skipping this - the obvious optimisation, since the stone is
            // absent - was why every aperture passed exactly the same light and
            // why the one saturated passage never appeared at all.
            const wide = sstep((sd - 30) / 44);
            const cj0 = 0.62 + 0.72 * CELL[0];
            const th0 = sstep(sdPx / (24 * S));
            const trans = (cj0 + (1 - cj0) * wide) * (0.46 + 0.60 * (th0 + (1 - th0) * wide));
            const kt = 1 + (trans - 1) * cov;
            let r = data[i] * kt, g = data[i + 1] * kt, bl = data[i + 2] * kt;
            if (pan.tint > 0) {
              const b2 = bilerp(back, lw, lh, gx, gy);
              // A third of the way to the pigment, not all of it. Light that has
              // been through something mineral is stained, not filtered: taken
              // the whole way it stops being a passage of colour in a restrained
              // painting and becomes a neon panel.
              const tk = 0.33 * pan.tint * (0.30 + 0.70 * b2) * cov * (1 - 0.55 * wide);
              const L = 0.2126 * r + 0.7152 * g + 0.0722 * bl;
              const sc = (L / accentL) * 1.06;
              r += (accent.r * sc - r) * tk;
              g += (accent.g * sc - g) * tk;
              bl += (accent.b * sc - bl) * tk;
            }
            data[i] = r; data[i + 1] = g; data[i + 2] = bl;
          }
          continue; // no stone here: only what the hole did to the light
        }

        const rimW = sstep(sdPx / eRim + 0.5);
        const bleedW = sstep(sdPx / eBleed + 0.5);
        const rim = rimW - open;              // >0 on the stone side of the cut
        const halo = bleedW - open;

        // ---- stone colour
        const tone = bilerp(stoneT, lw, lh, gx, gy);
        const to = bilerp(tooth, tw, th, xr, yr);
        let tv = clamp01(tone * 0.86 - 0.05 + to * 0.10);
        let sr = stoneA.r + (stoneB.r - stoneA.r) * tv;
        let sg = stoneA.g + (stoneB.g - stoneA.g) * tv;
        let sb = stoneA.b + (stoneB.b - stoneA.b) * tv;

        // craquelure and the granularity of cut stone
        const wl = noise.worley2(xr / 34.0 + 4.1, yr / 34.0 - 9.3);
        const crack = 1 - sstep(wl.edge * 6.0);
        const grit = 1 - crack * 0.14 * (0.4 + 0.6 * tv);
        sr *= grit; sg *= grit; sb *= grit;

        // Light raking the face of the stone - and, just as important, the
        // absence of it. Stone the light never reaches must actually recede,
        // or the far half of the wall floats forward and the picture goes flat.
        const b = bilerp(back, lw, lh, gx, gy);
        const amb = clamp01(b * 0.85 + 0.10);

        // Mineral bloom: where damp has carried colour through the stone. It is
        // scaled by the light, because a colour nobody can see is not a colour -
        // saturated staining in a dark passage is the surest way to turn a wall
        // of shadow into a sheet of rust.
        {
          const stv = bilerp(stain, lw, lh, gx, gy) * cfg.stainK
            * (0.55 + 0.6 * tv) * (0.16 + 1.5 * amb * amb);
          if (stv > 0.004) {
            sr += (accent.r * 0.85 - sr) * stv;
            sg += (accent.g * 0.85 - sg) * stv;
            sb += (accent.b * 0.85 - sb) * stv;
          }
        }

        const fall = 0.16 + 1.05 * amb;
        sr *= fall; sg *= fall; sb *= fall;
        const ai = amb * amb * cfg.rake;
        sr += (stoneLit.r - sr) * ai;
        sg += (stoneLit.g - sg) * ai;
        sb += (stoneLit.b - sb) * ai;
        // grit catching what light there is, so the darks are still a surface
        sr += stoneLit.r * (1 - crack) * 0.026 * (0.15 + amb);
        sg += stoneLit.g * (1 - crack) * 0.026 * (0.15 + amb);
        sb += stoneLit.b * (1 - crack) * 0.026 * (0.15 + amb);

        // the second grid: the cast pattern, faint, on the stone
        const pj = bilerp(proj, lw, lh, gx, gy);
        const sh1 = bilerp(shaft, lw, lh, gx, gy);
        const pk = (pj - PROJ_NEUTRAL) * cfg.projGain * cfg.projSign
          * (0.30 + 0.75 * amb) * (0.10 + 1.15 * sh1);
        sr += lightMid.r * pk; sg += lightMid.g * pk; sb += lightMid.b * pk;

        // pigment pooling into the carved edge, then the light eating back at it
        // The frame of the panel is a raised band with a shadow where it meets
        // the cut field. Without this the joinery disappears and the wall stops
        // being architecture.
        {
          // A tool held by an arm does not bear down evenly along a metre of
          // stone. The arris catches the light in passages and loses it in
          // others, and the shadow at the joint deepens and lifts with it.
          const pr1 = clamp01(0.5 + bilerp(press, lw, lh, gx + 17.0, gy + 5.0) * 0.95);
          const pr2 = clamp01(0.5 + bilerp(press, lw, lh, gx - 48.0, gy + 66.0) * 0.95);
          // no arris on a broken edge: the bevel is a worked face, and the
          // outer edge of the wall has not been worked, it has failed
          const arris = dOut > 60 ? 1 : sstep((dOut - 4) / 30);
          const face = sstep(-dEdge / (2.2 + 2.6 * pr1)) * arris;
          const seamD = dEdge / (3.2 + 3.0 * pr2);
          const seam = Math.exp(-seamD * seamD * 0.5);
          const fk = (1 + 0.44 * face * (0.35 + 0.9 * amb) * (0.14 + 1.7 * pr1))
            * (1 - 0.42 * seam * (0.30 + 1.35 * pr2));
          sr *= fk; sg *= fk; sb *= fk;
        }

        const rimK = 1 - rim * 1.35;
        sr *= rimK; sg *= rimK; sb *= rimK;
        const hk = halo * cfg.glare * 1.5 * (0.25 + 0.75 * b);
        sr += haloC.r * hk; sg += haloC.g * hk; sb += haloC.b * hk;

        if (sr < 0) sr = 0; if (sg < 0) sg = 0; if (sb < 0) sb = 0;

        // ---- lay the stone over the light
        // No two holes in a carved screen pass the same amount of light: depth,
        // dust and the thickness of the slab all differ. This is most of what
        // separates a screen from a perforated sheet.
        const wideO = sstep((sd - 30) / 44);
        const cj = (0.62 + 0.72 * CELL[0]) * (1 - wideO) + wideO;
        // The slab has a thickness. A narrow hole is a short tunnel and passes
        // less of what is behind it than a wide one does, and every hole is
        // darker at its rim than at its middle. This one term is most of the
        // difference between a carved screen and a sheet with holes in it.
        const th1 = sstep(sdPx / (24 * S));
        const thick = th1 + (1 - th1) * wideO;
        const a = 1 - open;
        const ia = open * cj * (0.46 + 0.60 * thick);
        const d0 = data[i], d1 = data[i + 1], d2 = data[i + 2];
        let r = d0 * ia + sr * a;
        let g = d1 * ia + sg * a;
        let bl = d2 * ia + sb * a;

        // glare in the opening itself, and colour where a panel has taken some
        if (open > 0.02) {
          const gl = open * b * b * cfg.glare;
          r += haloC.r * gl; g += haloC.g * gl; bl += haloC.b * gl;
          if (pan.tint > 0) {
            // Light that has passed through something mineral. It changes colour,
            // it does not go out: matching the luminance of what was already
            // there is the difference between a saturated passage and a dark
            // patch that reads as dirt.
            const tk = pan.tint * open * (0.30 + 0.70 * b);
            const L = 0.2126 * r + 0.7152 * g + 0.0722 * bl;
            const sc = (L / accentL) * 1.06;
            r += (accent.r * sc - r) * tk;
            g += (accent.g * sc - g) * tk;
            bl += (accent.b * sc - bl) * tk;
          }
        }
        data[i] = d0 + (r - d0) * cov;
        data[i + 1] = d1 + (g - d1) * cov;
        data[i + 2] = d2 + (bl - d2) * cov;
      }
    }
  }
  progress(0.66, 'screen');

  // ------------------------------------------------------------ the jamb
  // Where the screen stops there is a shaft of stone, and then nothing but light.
  {
    const dir = cfg.voidSide;
    const span = alongY ? wRef : hRef;
    const marks = 26;
    for (let m = 0; m < marks; m++) {
      const t0 = m / marks;
      const pts = [];
      for (let k = 0; k <= 7; k++) {
        const v = t0 + (k / 7) * (1.6 / marks);
        const along = v * span;
        const off = noise.fbm2(along / 260 + 4.0, m * 0.13, { octaves: 3 }) * 13;
        const across = jambPos + off - dir * rng.range(1, 9);
        pts.push(alongY ? { x: along * S, y: across * S } : { x: across * S, y: along * S });
      }
      surface.stroke(catmullRom(pts, 6), {
        radius: rng.range(4, 12) * S,
        color: { r: stoneA.r * 1.2, g: stoneA.g * 1.2, b: stoneA.b * 1.2 },
        alpha: rng.range(0.12, 0.34),
        spacing: 0.22, hardness: 0.15,
      });
    }

    // The foot of the wall. A wall meets a floor in a band of its own shadow,
    // not in a ruled line, and without this the two halves of the picture read
    // as two pieces of paper laid side by side.
    const sh = rng.fork('foot');
    const steps = Math.ceil(span / 9);
    for (let k = 0; k <= steps; k++) {
      const along = (k / steps) * span;
      const off = noise.fbm2(along / 300 + 19.0, 2.5, { octaves: 3 }) * 16;
      for (let d = 0; d < 5; d++) {
        const depth = (d + sh.range(0, 1)) * 11;
        const across = jambPos + off + dir * depth;
        const a = 0.30 * (1 - d / 5) * (1 - d / 5) * sh.range(0.6, 1.25);
        const rad = (13 + d * 7) * sh.range(0.7, 1.3);
        const cx2 = alongY ? along : across;
        const cy2 = alongY ? across : along;
        surface.dab(cx2 * S, cy2 * S, rad * S,
          { r: stoneA.r * 0.9, g: stoneA.g * 0.9, b: stoneA.b * 1.05 }, a, 0.0);
      }
    }
  }

  // ------------------------------------------------------------- runoff
  // Water leaves a hole in a wall and goes down the face of it, carrying whatever
  // the stone had dissolved in it. These are the only marks in the painting that
  // are pure colour, and they are here because a screen weathers from its own
  // apertures outward - the geometry makes the stain, which is why the stain is
  // allowed to be the loudest thing on the sheet.
  if (cfg.runoffK > 0.002) {
    const rf = rng.fork('runoff');
    const k0 = cfg.runoffK, rm = cfg.runoffMul;
    const cR = accent.r * rm, cG = accent.g * rm, cB = accent.b * rm;
    // Staining is not evenly distributed. It happens where one course of holes
    // has been taking the run-off for two hundred years, so it comes in
    // clusters: a wide slow bloom with two or three darker threads inside it.
    const sources = Math.max(2, Math.round(cfg.runoffN / 4));
    for (let q = 0; q < sources; q++) {
      const ox = rf.range(-40, wRef + 40);
      const oy = rf.range(hRef * 0.04, hRef * 0.66);
      const spread = rf.range(24, 90);
      const runs = rf.int(2, 5);
      for (let m = 0; m < runs; m++) {
        const sx0 = ox + rf.gaussian(0, spread);
        const sy0 = oy + rf.gaussian(0, 26);
        const len = rf.range(120, 430);
        // one broad veil per cluster, the rest threads inside it
        const broad = m === 0;
        const rad0 = broad ? rf.range(26, 54) : rf.range(6, 17);
        const swing = rf.gaussian(0, 0.05);
        const heat = (broad ? 0.55 : 1.15) * rf.range(0.6, 1.3);
        const steps = Math.ceil(len / (rad0 * 0.30));
        for (let t = 0; t <= steps; t++) {
          const f = t / steps;
          const cy = sy0 + len * f;
          const cx = sx0 + swing * len * f
            + noise.fbm2(sx0 / 70 + q * 9.1 + m * 2.3, cy / 70 - m * 4.3, { octaves: 3 }) * 15;
          const gx2 = cx / LP, gy2 = cy / LP;
          const amb2 = clamp01(bilerp(back, lw, lh, gx2, gy2) * 0.9 + 0.10);
          // heaviest just under the hole, thinning as it runs, and it only shows
          // where there is light to show it in
          const a = k0 * heat * (1 - f * 0.86) * (1 - f * f * 0.5)
            * (0.18 + 1.0 * amb2) * (0.40 + 1.05 * ihash(q * 31 + m, t, 77));
          if (a < 0.0015) continue;
          const rad = rad0 * (0.60 + 1.5 * f) * (0.80 + 0.36 * ihash(q * 17 + m, t, 311));
          surface.dab(cx * S, cy * S, rad * S, { r: cR, g: cG, b: cB }, a * 0.62, 0.0);
        }
      }
    }
  }

  // --------------------------------------------------- the hand on the stone
  // Long dragged marks that ignore the geometry, and a few blooms where the wash
  // pooled and dried. This is the layer that keeps it a painting.
  {
    const nStrokes = 20;
    for (let s = 0; s < nStrokes; s++) {
      const horizontal = rng.bool(0.62);
      const len = rng.range(260, 780);
      const sx = rng.range(-40, wRef + 40), sy = rng.range(-40, hRef + 40);
      const ang = (horizontal ? 0 : Math.PI / 2) + rng.gaussian(0, 0.16);
      const pts = [];
      for (let k = 0; k <= 6; k++) {
        const t = k / 6;
        const drift = noise.fbm2(s * 3.1, t * 2.2, { octaves: 3 }) * 26;
        pts.push({
          x: (sx + Math.cos(ang) * len * t - Math.sin(ang) * drift) * S,
          y: (sy + Math.sin(ang) * len * t + Math.cos(ang) * drift) * S,
        });
      }
      const dark = rng.bool(0.72);
      const c = dark
        ? { r: stoneA.r * 0.75, g: stoneA.g * 0.75, b: stoneA.b * 0.8 }
        : { r: lightMid.r * 0.14, g: lightMid.g * 0.14, b: lightMid.b * 0.14 };
      surface.stroke(catmullRom(pts, 8), {
        radius: rng.range(14, 46) * S,
        color: c,
        alpha: rng.range(0.020, 0.055),
        spacing: 0.34, hardness: 0.0, taper: 0.9,
      });
    }

    // Dry brush. A loaded brush dragged over a toothy sheet only touches the
    // high points, and the skipping is the single most legible sign that a hand
    // made the mark rather than a plotter.
    const dry = rng.fork('dry');
    for (let s2 = 0; s2 < 22; s2++) {
      const vertical = dry.bool(0.42);
      const len = dry.range(320, 900);
      const pale0 = dry.bool(0.38);
      const x0m = pale0 ? (cfg.lightX + dry.gaussian(0, 0.16)) * wRef : dry.range(-30, wRef + 30);
      const y0m = pale0 ? (cfg.lightY + dry.gaussian(0, 0.18)) * hRef : dry.range(-30, hRef + 30);
      const ang = (vertical ? Math.PI / 2 : 0) + dry.gaussian(0, 0.22);
      const rad = dry.range(9, 30);
      const pale = pale0;
      const load = pale ? dry.range(0.03, 0.085) : dry.range(0.055, 0.15);
      const col = pale
        ? { r: lightMid.r * 0.20, g: lightMid.g * 0.20, b: lightMid.b * 0.20 }
        : { r: stoneA.r * 0.55 + accent.r * 0.10, g: stoneA.g * 0.55 + accent.g * 0.10, b: stoneA.b * 0.55 + accent.b * 0.10 };
      const steps = Math.ceil(len / (rad * 0.42));
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        const drift = noise.fbm2(s2 * 5.7 + t * 1.4, s2 * 2.1, { octaves: 3 }) * 34;
        const px = x0m + Math.cos(ang) * len * t - Math.sin(ang) * drift;
        const py = y0m + Math.sin(ang) * len * t + Math.cos(ang) * drift;
        // coverage: the sheet decides where the brush touched
        const cov = noise.fbm2(px / 26 + s2 * 11.0, py / 26 - s2 * 7.0, { octaves: 3, gain: 0.62 });
        if (cov < dry.range(-0.05, 0.30)) continue;
        const ends = Math.min(1, Math.min(t, 1 - t) * 6);
        const rr = rad * (0.55 + 0.75 * (0.5 + 0.5 * cov));
        surface.dab(px * S, py * S, rr * S, col, load * ends * (0.35 + 0.9 * cov), 0.0);
      }
    }

    // Two or three broad glazes over the light, laid with the flat of the brush.
    {
      const gz = rng.fork('glaze');
      for (let k = 0; k < 3; k++) {
        const cx2 = (cfg.lightX + gz.gaussian(0, 0.10)) * wRef;
        const cy2 = (cfg.lightY + gz.gaussian(0, 0.12)) * hRef;
        const rad = gz.range(170, 340);
        const c2 = gz.bool(0.6)
          ? { r: lightMid.r * 0.30, g: lightMid.g * 0.30, b: lightMid.b * 0.30 }
          : { r: accent.r * 0.24, g: accent.g * 0.24, b: accent.b * 0.24 };
        surface.dab(cx2 * S, cy2 * S, rad * S, c2, gz.range(0.05, 0.11), 0.0);
      }
    }

    // Blooms: pigment that ran and stopped.
    const spots = poissonDisc(wRef, hRef, 210, rng.fork('blooms'), { maxPoints: 14 });
    for (const p of spots) {
      if (rng.bool(0.45)) continue;
      const rad = rng.range(30, 110);
      const c = rng.bool(0.5)
        ? { r: stoneA.r * 0.6, g: stoneA.g * 0.6, b: stoneA.b * 0.7 }
        : { r: accent.r * 0.55, g: accent.g * 0.55, b: accent.b * 0.55 };
      surface.dab(p.x * S, p.y * S, rad * S, c, rng.range(0.05, 0.14), 0.0);
    }
  }
  progress(0.78, 'hand');

  // -------------------------------------------------------- the near shadow
  // The near corner of the floor was doing nothing: a soft brown fog with no
  // structure and no edge. It is now under something. The lattice continues
  // through it - the shadow multiplies, it does not paint over - so the corner
  // holds a dark mass AND the cast pattern, at the contrast a shadow allows.
  if (cfg.nearK > 0) {
    const ex = cfg.nsX * wRef, ey = cfg.nsY * hRef;
    const nxs = Math.sin(cfg.nsAng), nys = -Math.cos(cfg.nsAng);
    const dir = cfg.voidSide;
    for (let y = 0, i = 0; y < H; y++) {
      const yr = (y + 0.5) / S;
      const gy = yr / LP;
      for (let x = 0; x < W; x++, i += 3) {
        const xr = (x + 0.5) / S;
        const gy2 = gy;
        // only on the open ground, and only past the broken foot of the wall
        const side = alongY ? (yr - jambPos) * dir : (xr - jambPos) * dir;
        const inVoid = sstep((side - 18) / 34);
        if (inVoid <= 0.002) continue;
        const gx = xr / LP;
        const wob1 = bilerp(wob, lw, lh, gx + 13.0, gy2 - 7.0);
        const mo1 = bilerp(mot, lw, lh, gx, gy2);
        const d = (xr - ex) * nxs + (yr - ey) * nys + wob1 * 26
          + (bilerp(warpY, lw, lh, gx - 31.0, gy2 + 17.0)) * 46;
        const cover = (1 - sstep(d / 17)) * inVoid;
        if (cover <= 0.003) continue;
        // not a flat mask: the shadow is deeper where it has further to fall
        const k = 1 - cfg.nearK * cover * (0.72 + 0.36 * clamp01(0.5 - d / 300));
        data[i] *= k; data[i + 1] *= k; data[i + 2] *= k;
        // and the cast lattice keeps going through it. A shadow is less light,
        // not less information: the corner has to hold structure or it is fog.
        const pj = bilerp(proj, lw, lh, gx, gy2);
        const lift = (pj - PROJ_NEUTRAL) * cover * 0.075;
        data[i] += lightMid.r * lift;
        data[i + 1] += lightMid.g * lift;
        data[i + 2] += lightMid.b * lift;
      }
    }
  }


  // ------------------------------------------------------------ atmosphere
  // Bloom computed on a small grid: the light through the apertures spreading into
  // the stone, which is most of what makes a screen read as backlit.
  {
    const bw = lw, bh = lh;
    const lum = new Float32Array(bw * bh);
    const rr = new Float32Array(bw * bh), gg = new Float32Array(bw * bh), bb2 = new Float32Array(bw * bh);
    const sxStep = W / bw, syStep = H / bh;
    for (let y = 0; y < bh; y++) {
      const py = Math.min(H - 1, (y * syStep) | 0);
      for (let x = 0; x < bw; x++) {
        const px = Math.min(W - 1, (x * sxStep) | 0);
        // 2x2 tap so the small grid is not a point sample of a lattice
        let r = 0, g = 0, b = 0;
        for (let k = 0; k < 4; k++) {
          const qx = Math.min(W - 1, px + (k & 1) * Math.max(1, (sxStep * 0.5) | 0));
          const qy = Math.min(H - 1, py + ((k >> 1) & 1) * Math.max(1, (syStep * 0.5) | 0));
          const j = (qy * W + qx) * 3;
          r += data[j]; g += data[j + 1]; b += data[j + 2];
        }
        r *= 0.25; g *= 0.25; b *= 0.25;
        const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const thr = 0.34;
        const k2 = L > thr ? (L - thr) / (1 + L) : 0;
        const idx = y * bw + x;
        lum[idx] = k2;
        rr[idx] = r * k2; gg[idx] = g * k2; bb2[idx] = b * k2;
      }
    }
    blurScalar(rr, bw, bh, 22 / LP);
    blurScalar(gg, bw, bh, 22 / LP);
    blurScalar(bb2, bw, bh, 22 / LP);
    const bloomK = cfg.bloom;
    for (let y = 0, i = 0; y < H; y++) {
      const gy = ((y + 0.5) / S) / LP;
      for (let x = 0; x < W; x++, i += 3) {
        const gx = ((x + 0.5) / S) / LP;
        data[i] += bilerp(rr, bw, bh, gx, gy) * bloomK;
        data[i + 1] += bilerp(gg, bw, bh, gx, gy) * bloomK;
        data[i + 2] += bilerp(bb2, bw, bh, gx, gy) * bloomK;
      }
    }
  }
  progress(0.9, 'bloom');

  // Highlights hold their colour instead of climbing to paper white. A bleached
  // rectangle at the edge of the sheet is the surest way to make pigment look
  // like a backlit screen.
  {
    const hi = { r: lightMid.r, g: lightMid.g, b: lightMid.b };
    const hm = Math.max(hi.r, hi.g, hi.b) || 1;
    for (let i = 0; i < data.length; i += 3) {
      const r0 = data[i], g0 = data[i + 1], b0 = data[i + 2];
      const L = 0.2126 * r0 + 0.7152 * g0 + 0.0722 * b0;
      if (L <= 0.42) continue;
      // Pulling every bright pixel toward the colour of the light stops the
      // highlights bleaching, but applied blindly it also quietly cancels the
      // one saturated passage the painting is built around. A pixel that is
      // already firmly a colour is left alone: it was put there on purpose.
      const mx = r0 > g0 ? (r0 > b0 ? r0 : b0) : (g0 > b0 ? g0 : b0);
      const mn = r0 < g0 ? (r0 < b0 ? r0 : b0) : (g0 < b0 ? g0 : b0);
      const chroma = mx > 1e-5 ? (mx - mn) / mx : 0;
      const k = sstep((L - 0.42) * 1.7) * 0.55 * (1 - clamp01((chroma - 0.18) * 3.0));
      if (k <= 0.002) continue;
      const tR = hi.r / hm * L, tG = hi.g / hm * L, tB = hi.b / hm * L;
      data[i] += (tR - data[i]) * k;
      data[i + 1] += (tG - data[i + 1]) * k;
      data[i + 2] += (tB - data[i + 2]) * k;
    }
  }

  // Air. A veil of the light's own colour lying over everything, thicker where
  // the light is. Nothing in this painting is allowed to reach zero.
  {
    const hz = cfg.haze;
    for (let y = 0, i = 0; y < H; y++) {
      const gy = ((y + 0.5) / S) / LP;
      for (let x = 0; x < W; x++, i += 3) {
        const gx = ((x + 0.5) / S) / LP;
        const b = bilerp(back, lw, lh, gx, gy);
        const m = bilerp(mot, lw, lh, gx, gy);
        const k = hz * (0.42 + 0.85 * b) * (1 + m * 0.35);
        data[i] += lightMid.r * k; data[i + 1] += lightMid.g * k; data[i + 2] += lightMid.b * k;
      }
    }
  }

  // The sheet itself, over everything. Applied at the end so that fibre and
  // dimple sit on top of the image the way they do on a real print, rather than
  // being blurred away by whatever was laid over them.
  {
    const grainK = cfg.grainK;
    for (let y = 0, i = 0; y < H; y++) {
      const yr = (y + 0.5) / S;
      const gy2 = yr / LP;
      for (let x = 0; x < W; x++, i += 3) {
        const xr2 = (x + 0.5) / S;
        const to = bilerp(tooth, tw, th, xr2, yr);
        const gv = bilerp(gran, tw, th, xr2, yr);
        const L = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
        // strongest in the middle values, and unevenly - a sheet is not sandpaper
        const gx = ((x + 0.5) / S) / LP;
        const uneven = 0.45 + 0.85 * clamp01(0.5 + bilerp(mot, lw, lh, gx, gy2) * 0.9);
        // Tooth never goes away. It is quieter in the deepest darks only because
        // there is less light to modulate, not because the paper stopped.
        const w = 0.80 + 1.35 * clamp01(L * 2.2) * (1 - 0.42 * clamp01(L));
        // Granulation is a subtractive event: the grain sits in the paper and
        // takes light out of the passage. Weighted TOWARD the light, which is the
        // whole point - the holes have to carry the sheet.
        const gk = grainK * (0.30 + 1.55 * clamp01(L * 1.5));
        const k = (1 + to * 0.155 * w * uneven) * (1 - gv * gk);
        data[i] *= k; data[i + 1] *= k; data[i + 2] *= k;
      }
    }
  }

  surface.exposure(Math.log2(cfg.exposure));
  surface.toneMap(1.0);
  surface.contrast(1.03, 0.16);
  surface.vignette(cfg.vignette, 2.6);

  // The densest black this sheet can hold. Pigment on rag never reaches zero -
  // there is always some light coming back off the fibre - and the deepest
  // passage of a painting is a colour, not an absence. Applied last, after the
  // vignette, so the corners keep it too.
  {
    const deepest = inv ? lightDeep : stoneA;
    const mx = Math.max(deepest.r, deepest.g, deepest.b, 1e-6);
    const k = cfg.inkFloor;
    // push a little chroma into it, away from neutral
    const fr = k * (0.40 + 0.60 * deepest.r / mx);
    const fg = k * (0.40 + 0.60 * deepest.g / mx);
    const fb = k * (0.40 + 0.60 * deepest.b / mx);
    // The contrast curve pivots about 0.16 and therefore pushes the very
    // darkest values below zero; lerping toward the floor from a negative
    // number lands under it again and the passage quantises to literal black.
    // Take the negatives out first, so the floor is genuinely a floor.
    for (let i = 0; i < data.length; i += 3) {
      const v0 = data[i] > 0 ? data[i] : 0;
      const v1 = data[i + 1] > 0 ? data[i + 1] : 0;
      const v2 = data[i + 2] > 0 ? data[i + 2] : 0;
      data[i] = fr + v0 * (1 - fr);
      data[i + 1] = fg + v1 * (1 - fg);
      data[i + 2] = fb + v2 * (1 - fb);
    }
  }

  surface.grain(rng.fork('grain'), { amount: 0.007, mono: false });
  surface.clamp();
  progress(1, 'done');
}

/** Openness of the whole screen at a reference-space point - used by the projection. */
function opennessAt(panels, ux, uy, noise) {
  for (const pan of panels) {
    if (ux < pan.x || ux >= pan.x + pan.w || uy < pan.y || uy >= pan.y + pan.h) continue;
    const rdx = ux - pan.cx, rdy = uy - pan.cy;
    const lxp = pan.cx + rdx * pan.cos - rdy * pan.sin;
    const lyp = pan.cy + rdx * pan.sin + rdy * pan.cos;
    const dEdge = Math.min(ux - pan.x, pan.x + pan.w - ux, uy - pan.y, pan.y + pan.h - uy) - pan.frame;
    let sd = motifSD(pan, lxp, lyp, noise, 1);
    if (dEdge < sd) sd = dEdge;
    return sstep(sd / 3 + 0.5);
  }
  return PROJ_NEUTRAL; // off the wall entirely: neither lit nor shadowed
}
