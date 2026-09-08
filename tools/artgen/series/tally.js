/**
 * TALLY - the hand counting.
 *
 * Rows of small repeated marks kept over a long time: the ledger of someone
 * recording something they no longer need to name. Everything here is built to
 * survive on mark quality and composition alone, so the machinery is arranged
 * the way a painter would arrange it:
 *
 *   1. ground        paper as ARCHITECTURE: broad tonal masses, a hard change of
 *                    tone along an edge, a fold that catches light, damp blooms
 *                    with tide lines that run off the sheet, tooth and fibre
 *   2. underpainting foxing, pulp fibre
 *   3. structure     ruled lines, broken by hand
 *   4. counting      the tallies themselves
 *   5. incident      scraped passages, runner rows that leave the sheet, strays
 *   6. atmosphere    edge fall-off, tone curve, grain
 *
 * Every measurement is in REFERENCE PIXELS - the canvas is treated as 1000 units
 * on its short edge - and multiplied by ctx.S on the way to the surface. Noise is
 * sampled in the same reference space, so the picture is identical at 560px and
 * at 5400px and only the resolution of the paper tooth changes.
 */

import { hexToLinear, mixLinear } from '../lib/color.js';
import { clamp, smoothstep, poissonDisc } from '../lib/geom.js';

export const meta = {
  id: 'tally',
  name: 'Tally',
  statement:
    'Someone kept count. Not of anything I can name now - days of rain, sacks carried up from the water, the number of times a door was opened - only the marks are left, made at the same hour by the same hand until the hand tired. The rows lose the ruled line and find it again, and in one place the counting thickens until it stops being counting at all. The rest of the sheet went on living without them: it was folded, it got wet, it dried in a shape.',
  medium: 'Generative pigment and iron-gall ink on archival cotton rag',
  defaultAspect: 0.75,
  palettes: [
    {
      name: 'Silt Ledger',
      colors: ['#141819', '#2f3a38', '#8c3d21', '#9b9c8d', '#bcb8a5', '#d3cebb'],
    },
    {
      name: 'Monsoon Count',
      colors: ['#121927', '#2b3a5c', '#a2620f', '#a09a84', '#c2bba2', '#dad2bd'],
    },
    {
      name: 'Salt Register',
      colors: ['#212429', '#4b525a', '#9c4b39', '#a9afaa', '#c4c9c3', '#dcdfd9'],
    },
    {
      name: 'Lamplight Vigil',
      colors: ['#080b0f', '#151c24', '#212b35', '#b0552b', '#a7aca2', '#d5d1c4'],
    },
  ],
};

// ---------------------------------------------------------------------------
// Composition plans
//
// One per palette, so the four works differ structurally and not only in hue.
// `roles` maps positions in the (dark -> light) palette array onto pigment jobs;
// the Lamplight plan inverts them, which is what turns chalk-on-slate into a
// different painting rather than a hue rotation.
//
// The ground is not wallpaper. `washes` are the large tonal masses the counting
// sits on, `step` is a hard change of paper tone along a wandering straight
// edge, `crease` is a fold with a shadow AND a lit ridge, and stains are
// elongated enough to run off the sheet. Between them they carry the two thirds
// of every canvas that has no marks in it.
// ---------------------------------------------------------------------------

const PLANS = {
  'Silt Ledger': {
    roles: { paperA: 4, paperB: 5, shade: 3, ink: 0, ink2: 1, accent: 2 },
    lightInk: false,
    exposure: 0.0,
    tooth: 0.30,
    pool: 0.3,
    bleed: 0.85,
    grad: { c: 1.24, ax: -1.42, ay: -0.92 },
    fbmAmp: 0.42,
    fbmFreq: 2.6,
    clots: [
      { x: 250, y: 350, r: 280, k: 0.55 },
      { x: 640, y: 560, r: 230, k: -0.55 },
      { x: 250, y: 900, r: 250, k: 0.52 },
    ],
    accentZone: { x: 330, y: 660, r: 215, ry: 150, k: 0.9 },
    washes: [
      { x: 790, y: 1120, rx: 600, ry: 500, rot: -0.34, k: 0.62, core: 0.40, toward: 'shade', warp: 0.28,
        cut: { a: -1.42, d: 300, soft: 5, wob: 52 } },
      { x: 1060, y: 1330, rx: 440, ry: 430, rot: 0, k: 0.44, core: 0.34, toward: 'ink2', warp: 0.28 },
      { x: 230, y: 330, rx: 400, ry: 330, rot: 0.22, k: 0.34, toward: 'shade', warp: 0.30 },
      { x: 1030, y: 110, rx: 400, ry: 420, rot: 0, k: 0.34, toward: 'ink2', warp: 0.28 },
      { x: 10, y: 980, rx: 290, ry: 430, rot: 0, k: 0.30, toward: 'ink2', warp: 0.28 },
    ],
    step: { vertical: true, at: 0.655, tone: 0.22, toward: 'shade', soft: 2.6, wander: 42, lean: 0.10, line: 0.13 },
    stains: [
      { x: 250, y: 1300, r: 300, ry: 560, rot: 0.12, k: 0.5, tide: 0.95, toward: 'shade' },
      { x: 880, y: 760, r: 300, ry: 240, rot: 0, k: 0.34, tide: 0.7, toward: 'shade' },
      { x: 560, y: 1140, r: 340, ry: 210, rot: -0.05, k: 0.32, tide: 0.60, toward: 'ink2' },
      { x: 830, y: 210, r: 200, ry: 170, rot: 0, k: 0.30, tide: 0.55, toward: 'accent' },
    ],
    crease: { horizontal: true, at: 0.618, strength: 0.9 },
    plate: null,
    marginRule: null,
    rules: [
      { y: 196, x0: -30, x1: 900, a: 0.11 },
      { y: 1096, x0: 180, x1: 640, a: 0.07 },
    ],
    bands: [
      {
        // the main ledger - starts off the left edge of the sheet
        theta: 0.014, ox: -80, oy: 150, spanU: 940, spanV: 1000,
        rowGap: 40, len: 28, weight: 2.93, tilt: -0.15, sizeVar: 0.34, tiltVar: 0.21,
        spacing: 11.5, groupGap: 22, drift: 4.4, dens: 1.0, alpha: 1.0, mask: 'soft',
        open: { u0: true },
      },
      {
        // the near-solid mass
        theta: -0.045, ox: 150, oy: 300, spanU: 290, spanV: 190,
        rowGap: 8.4, len: 9.6, weight: 2.93, tilt: -0.26, sizeVar: 0.40, tiltVar: 0.26,
        spacing: 3.1, groupGap: 4.8, drift: 1.5, dens: 1.55, alpha: 1.4, mask: 'clot',
      },
      {
        // a whole sitting kept in a different pigment - the colour has to occupy
        // an area to be worth anything at three metres
        theta: -0.09, ox: 516, oy: 268, spanU: 196, spanV: 214, coastF: 3.2,
        rowGap: 22, len: 17, weight: 2.36, tilt: -0.2, sizeVar: 0.40, tiltVar: 0.26,
        spacing: 7.2, groupGap: 14, drift: 2.6, dens: 1.2, alpha: 1.15, mask: 'soft',
        own: true, pigment: 'accent',
      },
      {
        // a lower session that runs off the right edge
        theta: 0.042, ox: 470, oy: 1000, spanU: 640, spanV: 130,
        rowGap: 34, len: 24, weight: 2.82, tilt: -0.1, sizeVar: 0.36, tiltVar: 0.22,
        spacing: 10.5, groupGap: 20, drift: 3.8, dens: 0.72, alpha: 0.9, mask: 'soft',
        open: { u1: true },
      },
      {
        // a washed-out earlier sitting: looser, larger, differently spaced
        theta: -0.03, ox: 140, oy: 880, spanU: 500, spanV: 130,
        rowGap: 60, len: 36, weight: 3.71, tilt: -0.2, sizeVar: 0.52, tiltVar: 0.34,
        spacing: 14, groupGap: 27, drift: 6.2, dens: 1.0, alpha: 0.36,
        mask: 'soft', ghost: true, soft: true,
      },
    ],
    smears: [
      { x: 430, y: 900, angle: 0.30, len: 470, w: 150, n: 62, a: 0.34, weight: 8.6, tooth: 1.06, bias: 0.40 },
      { x: 700, y: 250, angle: 1.72, len: 180, w: 58, n: 24, a: 0.07, weight: 5.12, tooth: 1.35, bias: 0.55 },
    ],
    runners: [
      { x: 300, y: 470, angle: 0.035, len: 860, spacing: 11.5, len0: 26, weight: 2.82, alpha: 0.95, fade: 0.42, tilt: -0.15 },
    ],
  },

  'Monsoon Count': {
    roles: { paperA: 4, paperB: 5, shade: 3, ink: 0, ink2: 1, accent: 2 },
    lightInk: false,
    exposure: 0.0,
    tooth: 0.24,
    pool: 0.38,
    bleed: 1.2,
    grad: { c: 0.96, ax: 0.72, ay: -0.62 },
    fbmAmp: 0.4,
    fbmFreq: 3.1,
    clots: [
      { x: 760, y: 380, r: 240, k: 0.5 },
      { x: 480, y: 900, r: 220, k: -0.45 },
    ],
    accentZone: { x: 780, y: 400, r: 150, ry: 200, k: 0.9 },
    washes: [
      { x: 90, y: 1000, rx: 540, ry: 560, rot: 0.2, k: 0.62, core: 0.38, toward: 'shade', warp: 0.30 },
      { x: -30, y: 1330, rx: 420, ry: 420, rot: 0, k: 0.42, core: 0.32, toward: 'ink2', warp: 0.48 },
      { x: 820, y: 380, rx: 340, ry: 400, rot: 0, k: 0.30, toward: 'shade', warp: 0.26 },
      { x: 620, y: 1370, rx: 620, ry: 300, rot: 0, k: 0.34, toward: 'ink2', warp: 0.30 },
      { x: 300, y: 60, rx: 420, ry: 300, rot: 0, k: 0.26, toward: 'shade', warp: 0.5 },
    ],
    step: { vertical: false, at: 0.255, tone: 0.24, toward: 'shade', soft: 2.4, wander: 34, lean: 0.085, line: 0.12, flip: true },
    stains: [
      { x: 300, y: 900, r: 380, ry: 300, rot: 0, k: 0.62, tide: 1.0, toward: 'shade' },
      { x: 640, y: 1180, r: 250, ry: 330, rot: 0, k: 0.44, tide: 0.8, toward: 'accent' },
      { x: -40, y: 400, r: 320, ry: 420, rot: 0, k: 0.34, tide: 0.5, toward: 'shade' },
    ],
    crease: { horizontal: false, at: 0.382, strength: 0.8 },
    plate: null,
    marginRule: null,
    rules: [{ y: 1052, x0: 60, x1: 600, a: 0.10 }],
    bands: [
      {
        // vertical columns of counting, running off the top of the sheet
        theta: Math.PI / 2 + 0.022, ox: 890, oy: 110, spanU: 900, spanV: 540,
        rowGap: 41, len: 27, weight: 3.00, tilt: 0.17, sizeVar: 0.35, tiltVar: 0.22,
        spacing: 11.8, groupGap: 23, drift: 4.8, dens: 1.0, alpha: 1.0, mask: 'soft',
        open: { u0: true },
      },
      {
        // the ochre-and-graphite block
        theta: Math.PI / 2 - 0.05, ox: 826, oy: 262, spanU: 250, spanV: 165,
        rowGap: 8.8, len: 10, weight: 2.93, tilt: 0.3, sizeVar: 0.42, tiltVar: 0.28,
        spacing: 3.2, groupGap: 5.0, drift: 1.6, dens: 1.55, alpha: 1.4, mask: 'clot',
      },
      {
        theta: 0.02, ox: 60, oy: 1062, spanU: 380, spanV: 96,
        rowGap: 32, len: 24, weight: 2.73, tilt: -0.12, sizeVar: 0.38, tiltVar: 0.24,
        spacing: 10.8, groupGap: 21, drift: 3.8, dens: 0.72, alpha: 0.9, mask: 'soft',
      },
    ],
    smears: [
      { x: 700, y: 660, angle: 1.60, len: 300, w: 88, n: 38, a: 0.22, weight: 6.40, tooth: 1.25, bias: 0.44 },
      { x: 330, y: 300, angle: 0.16, len: 210, w: 60, n: 22, a: 0.06, weight: 5.12, tooth: 1.4, bias: 0.5 },
    ],
    runners: [
      { x: 720, y: 760, angle: 3.10, len: 800, spacing: 11.8, len0: 25, weight: 2.82, alpha: 0.9, fade: 0.42, tilt: 0.16 },
    ],
  },

  // Rebuilt: two events, one dominant, connective tissue from the ground.
  'Salt Register': {
    roles: { paperA: 4, paperB: 5, shade: 3, ink: 0, ink2: 1, accent: 2 },
    lightInk: false,
    exposure: 0.0,
    tooth: 0.36,
    pool: 0.26,
    bleed: 0.75,
    grad: { c: 1.30, ax: -1.52, ay: 0.06 },
    fbmAmp: 0.34,
    fbmFreq: 2.4,
    clots: [
      { x: 330, y: 880, r: 310, k: 0.62 },
      { x: 640, y: 560, r: 300, k: -0.45 },
      { x: 250, y: 300, r: 260, k: 0.22 },
    ],
    accentZone: { x: 290, y: 690, r: 210, ry: 118, k: 0.9 },
    washes: [
      // the mass emerges from the top edge of this one, so it is lit against dark
      { x: 250, y: 1120, rx: 520, ry: 460, rot: 0.25, k: 0.54, core: 0.36, toward: 'ink2', warp: 0.32,
        cut: { a: -Math.PI / 2, d: 108, soft: 4, wob: 44 } },
      { x: 940, y: 1210, rx: 540, ry: 460, rot: -0.2, k: 0.56, core: 0.36, toward: 'shade', warp: 0.28 },
      { x: 70, y: 70, rx: 500, ry: 380, rot: 0, k: 0.46, core: 0.30, toward: 'shade', warp: 0.5 },
      { x: 1010, y: 430, rx: 320, ry: 470, rot: 0, k: 0.32, toward: 'ink2', warp: 0.28 },
      { x: 560, y: 620, rx: 420, ry: 230, rot: 0.1, k: 0.22, toward: 'shade', warp: 0.6 },
    ],
    step: { vertical: true, at: 0.715, tone: 0.26, toward: 'shade', soft: 2.4, wander: 38, lean: -0.12, line: 0.15 },
    stains: [
      { x: 830, y: 1330, r: 240, ry: 520, rot: -0.1, k: 0.44, tide: 0.9, toward: 'shade' },
      { x: 470, y: 1180, r: 300, ry: 190, rot: 0.06, k: 0.34, tide: 0.62, toward: 'ink2' },
      { x: 160, y: 560, r: 300, ry: 260, rot: 0, k: 0.30, tide: 0.6, toward: 'shade' },
      { x: 420, y: 1000, r: 220, ry: 180, rot: 0, k: 0.26, tide: 0.5, toward: 'accent' },
    ],
    crease: { horizontal: true, at: 0.44, strength: 1.0 },
    plate: null,
    marginRule: null,
    rules: [
      { y: 636, x0: -20, x1: 780, a: 0.10 },
      { y: 250, x0: 300, x1: 1030, a: 0.075 },
    ],
    bands: [
      {
        // DOMINANT: the mass, low and left of centre
        theta: 0.03, ox: 132, oy: 762, spanU: 430, spanV: 300,
        rowGap: 8.6, len: 10.5, weight: 3.05, tilt: -0.22, sizeVar: 0.44, tiltVar: 0.28,
        spacing: 3.2, groupGap: 5.0, drift: 1.7, dens: 1.6, alpha: 1.5, mask: 'clot',
      },
      {
        // the counting that thickens into it, running off the left edge
        theta: -0.02, ox: -90, oy: 300, spanU: 720, spanV: 820,
        rowGap: 38, len: 22, weight: 2.74, tilt: -0.14, sizeVar: 0.38, tiltVar: 0.23,
        spacing: 9.0, groupGap: 18, drift: 3.6, dens: 1.0, alpha: 1.25, mask: 'soft',
        open: { u0: true },
      },
      {
        theta: 0.03, ox: 156, oy: 566, spanU: 196, spanV: 150, coastF: 3.4,
        rowGap: 21, len: 16, weight: 2.30, tilt: -0.18, sizeVar: 0.40, tiltVar: 0.26,
        spacing: 6.8, groupGap: 13, drift: 2.4, dens: 1.2, alpha: 1.15, mask: 'soft',
        own: true, pigment: 'accent',
      },
      {
        // SECONDARY: a smaller sitting up top, cropped by the top edge
        theta: -0.03, ox: 596, oy: 20, spanU: 430, spanV: 156,
        rowGap: 42, len: 25, weight: 2.69, tilt: -0.16, sizeVar: 0.40, tiltVar: 0.25,
        spacing: 10.2, groupGap: 21, drift: 4.2, dens: 0.85, alpha: 1.0, mask: 'soft',
        own: true, open: { v0: true, u1: true },
      },
    ],
    smears: [
      { x: 470, y: 1085, angle: 0.12, len: 440, w: 126, n: 50, a: 0.22, weight: 7.68, tooth: 1.20, bias: 0.40 },
      { x: 250, y: 430, angle: 1.42, len: 260, w: 70, n: 26, a: 0.055, weight: 5.63, tooth: 1.4, bias: 0.5 },
    ],
    runners: [
      { x: 420, y: 790, angle: 0.035, len: 700, spacing: 9.4, len0: 22, weight: 2.69, alpha: 0.95, fade: 0.42, tilt: -0.14 },
    ],
  },

  'Lamplight Vigil': {
    roles: { paperA: 1, paperB: 2, shade: 0, ink: 5, ink2: 4, accent: 3 },
    lightInk: true,
    inkAlpha: 0.6,
    fibre: 0.16,
    exposure: 0.0,
    tooth: 0.52,
    pool: 0.12,
    bleed: 0.6,
    grad: { c: 1.26, ax: -0.86, ay: -0.80 },
    fbmAmp: 0.46,
    fbmFreq: 2.9,
    clots: [
      { x: 250, y: 430, r: 260, k: 0.42 },
      { x: 668, y: 906, r: 240, k: 0.55 },
      { x: 240, y: 1180, r: 300, k: -0.35 },
    ],
    accentZone: { x: 660, y: 880, r: 150, ry: 130, k: 0.9 },
    washes: [
      // the pool of lamplight - a real chromatic passage on slate
      { x: 430, y: 560, rx: 520, ry: 520, rot: 0, k: 0.62, toward: 'paperB', warp: 0.30 },
      { x: 520, y: 760, rx: 300, ry: 330, rot: 0, k: 0.085, core: 0.22, toward: 'accent', warp: 0.30 },
      { x: 980, y: 1250, rx: 460, ry: 420, rot: 0, k: 0.5, toward: 'shade', warp: 0.26 },
      { x: -20, y: 60, rx: 380, ry: 340, rot: 0, k: 0.55, toward: 'shade', warp: 0.5 },
    ],
    step: { vertical: false, at: 0.79, tone: 0.36, toward: 'shade', soft: 2.6, wander: 38, lean: 0.075, line: 0.10 },
    stains: [
      { x: 700, y: 240, r: 380, ry: 280, rot: 0, k: 0.34, tide: 0.5, toward: 'paperB' },
      { x: 180, y: 1150, r: 300, ry: 380, rot: 0, k: 0.32, tide: 0.35, toward: 'shade' },
    ],
    crease: { horizontal: false, at: 0.7, strength: 0.85 },
    plate: null,
    marginRule: null,
    rules: [
      { y: 1012, x0: 60, x1: 700, a: 0.18 },
      { y: 236, x0: 130, x1: 760, a: 0.11 },
    ],
    bands: [
      {
        theta: 0.058, ox: 40, oy: 210, spanU: 840, spanV: 800,
        rowGap: 44, len: 31, weight: 3.12, tilt: -0.19, sizeVar: 0.36, tiltVar: 0.22,
        spacing: 12.6, groupGap: 25, drift: 5.4, dens: 1.0, alpha: 1.0, mask: 'soft',
        open: { u0: true },
      },
      {
        theta: 0.1, ox: 560, oy: 820, spanU: 290, spanV: 180,
        rowGap: 8.8, len: 10, weight: 2.93, tilt: -0.3, sizeVar: 0.42, tiltVar: 0.28,
        spacing: 3.2, groupGap: 5.0, drift: 1.6, dens: 1.55, alpha: 1.35, mask: 'clot',
      },
      {
        theta: 0.05, ox: 430, oy: 1080, spanU: 560, spanV: 130,
        rowGap: 70, len: 46, weight: 3.84, tilt: -0.18, sizeVar: 0.5, tiltVar: 0.34,
        spacing: 18, groupGap: 36, drift: 7.2, dens: 1.0, alpha: 0.32,
        mask: 'soft', ghost: true, soft: true, open: { u1: true },
      },
    ],
    smears: [
      { x: 340, y: 700, angle: 0.26, len: 320, w: 96, n: 38, a: 0.17, weight: 6.40, tooth: 1.25, bias: 0.42 },
      { x: 700, y: 700, angle: 1.5, len: 210, w: 56, n: 22, a: 0.05, weight: 5.12, tooth: 1.35, bias: 0.5, accent: true },
    ],
    runners: [
      { x: 600, y: 960, angle: 0.06, len: 560, spacing: 12.0, len0: 28, weight: 2.94, alpha: 0.9, fade: 0.42, tilt: -0.2 },
    ],
  },
};

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/**
 * Sample a slow field onto a coarse lattice defined in REFERENCE units and read
 * it back bilinearly. The paper's tone, its stains and its washes are smooth at
 * a scale of several reference pixels, so evaluating them per output pixel at
 * 25 megapixels is thirty times the work for no visible gain - and doing it on a
 * lattice measured in reference units keeps the field identical at every render
 * size, which a lattice measured in output pixels would not.
 */
function makeField(width, height, S, stepRef, fn) {
  const step = Math.max(1, stepRef * S);
  const gw = Math.floor(width / step) + 3;
  const gh = Math.floor(height / step) + 3;
  const data = new Float32Array(gw * gh * 3);
  const out = [0, 0, 0];
  for (let j = 0; j < gh; j++) {
    for (let i = 0; i < gw; i++) {
      fn((i * step) / S, (j * step) / S, out);
      const o = (j * gw + i) * 3;
      data[o] = out[0]; data[o + 1] = out[1]; data[o + 2] = out[2];
    }
  }
  return function sample(x, y, o) {
    const fx = x / step, fy = y / step;
    let i0 = fx | 0, j0 = fy | 0;
    if (i0 > gw - 2) i0 = gw - 2;
    if (j0 > gh - 2) j0 = gh - 2;
    const tx = fx - i0, ty = fy - j0;
    const a = (j0 * gw + i0) * 3, b = a + 3, c = a + gw * 3, d = c + 3;
    const w0 = (1 - tx) * (1 - ty), w1 = tx * (1 - ty), w2 = (1 - tx) * ty, w3 = tx * ty;
    o[0] = data[a] * w0 + data[b] * w1 + data[c] * w2 + data[d] * w3;
    o[1] = data[a + 1] * w0 + data[b + 1] * w1 + data[c + 1] * w2 + data[d + 1] * w3;
    o[2] = data[a + 2] * w0 + data[b + 2] * w1 + data[c + 2] * w2 + data[d + 2] * w3;
  };
}

/** Nearest point on a polyline: writes distance and normalised arc position. */
const HIT = { d: 0, t: 0 };
function nearestOnPath(px, py, pts, cum) {
  let best = Infinity, bestT = 0;
  const total = cum[cum.length - 1];
  for (let i = 1; i < pts.length; i++) {
    const ax = pts[i - 1].x, ay = pts[i - 1].y;
    const bx = pts[i].x - ax, by = pts[i].y - ay;
    const L2 = bx * bx + by * by;
    let t = L2 > 0 ? ((px - ax) * bx + (py - ay) * by) / L2 : 0;
    if (t < 0) t = 0; else if (t > 1) t = 1;
    const dx = px - (ax + bx * t), dy = py - (ay + by * t);
    const d2 = dx * dx + dy * dy;
    if (d2 < best) {
      best = d2;
      bestT = total > 0 ? (cum[i - 1] + t * (cum[i] - cum[i - 1])) / total : 0;
    }
  }
  HIT.d = Math.sqrt(best);
  HIT.t = bestT;
}

// ---------------------------------------------------------------------------
// paint
// ---------------------------------------------------------------------------

export function paint(surface, ctx) {
  const { rng, noise, palette, S, width, height } = ctx;
  const RW = width / S;   // canvas width in reference units
  const RH = height / S;  // canvas height in reference units
  const invS = 1 / S;

  const names = Object.keys(PLANS);
  const plan = PLANS[palette.name] || PLANS[names[ctx.variant % names.length]];
  const cols = palette.colors;
  const pick = (i) => cols[Math.min(cols.length - 1, i)];
  const C = {
    paperA: hexToLinear(pick(plan.roles.paperA)),
    paperB: hexToLinear(pick(plan.roles.paperB)),
    shade: hexToLinear(pick(plan.roles.shade)),
    ink: hexToLinear(pick(plan.roles.ink)),
    ink2: hexToLinear(pick(plan.roles.ink2)),
    accent: hexToLinear(pick(plan.roles.accent)),
  };
  // The accent used as a MARK is not the accent used as a stain. Ground colour
  // can be the pure pigment; a drawn mark in the pure pigment reads as a marker
  // pen, so the drawing accent is knocked back into the ink it sits beside.
  C.accentInk = mixLinear(C.accent, C.ink, plan.lightInk ? 0.26 : 0.20);
  const roleColor = (which) => C[which] || C.shade;

  // ------------------------------------------------------------ 1. ground
  ctx.progress(0.02, 'ground');

  const groundField = makeField(width, height, S, 1.8, (rx, ry, out) => {
    // Slow tone drift across the sheet - a couple of cycles, no more.
    const t = noise.fbm2(rx * 0.0026 + 4.1, ry * 0.0026 - 2.3, { octaves: 4, gain: 0.55 })
            + 0.20 * noise.fbm2(rx * 0.013 - 8.2, ry * 0.013 + 5.6, { octaves: 3 })
            + (plan.fibre ?? 0.15) * (noise.ridged2(rx * 0.021 + 12.5, ry * 0.019 - 6.4, { octaves: 3 }) - 0.42);
    let c = mixLinear(C.paperA, C.paperB, clamp(0.46 + t * 0.62, 0, 1));

    // ---- the large tonal masses. This is the architecture of the sheet: the
    // reason the empty two-thirds has weight in it rather than being a cloud.
    for (const w of plan.washes) {
      const ddx = rx - w.x, ddy = ry - w.y;
      const ca = Math.cos(w.rot || 0), sa = Math.sin(w.rot || 0);
      const u = (ddx * ca + ddy * sa) / w.rx;
      const v = (-ddx * sa + ddy * ca) / w.ry;
      const q0 = Math.sqrt(u * u + v * v);
      if (q0 > 2.2) continue;
      // Warping the radius, not the position, keeps the mass a mass while
      // destroying any trace of the ellipse it started as.
      const wob = (w.warp ?? 0.35) * noise.fbm2(rx * 0.0034 + w.x * 0.011, ry * 0.0034 - w.y * 0.009, { octaves: 4, gain: 0.55 });
      const q = q0 * (1 + wob);
      if (q > 1.2) continue;
      const core = w.core ?? 0.42;
      let amt = w.k * (1 - smoothstep(clamp((q - core) / (1.12 - core), 0, 1)));
      if (w.cut) {
        const ct = w.cut;
        const cd = (rx - w.x) * Math.cos(ct.a) + (ry - w.y) * Math.sin(ct.a) - ct.d
                 + (ct.wob ?? 14) * noise.fbm2(rx * 0.0028 + 55, ry * 0.0028 - 19, { octaves: 4, gain: 0.58 })
                 + (ct.wob ?? 14) * 0.34 * noise.fbm2(rx * 0.0125 - 8, ry * 0.0125 + 4, { octaves: 3 });
        amt *= 1 - smoothstep(0.5 + cd / (ct.soft ?? 5));
      }
      c = mixLinear(c, roleColor(w.toward), clamp(amt, 0, 0.92));
    }

    // ---- the fold. A crease has a broad shadow to one side of it, a lit ridge
    // on the crown and a dark valley beside that. All three, or it reads as a
    // drawn line rather than as light falling across a bend in the paper.
    if (plan.crease) {
      const cr = plan.crease;
      const along = cr.horizontal ? rx : ry;
      const acrossPos = cr.horizontal ? ry : rx;
      const base = (cr.horizontal ? RH : RW) * cr.at;
      const cpos = base + 11 * noise.fbm2(along * 0.0022 + 60, 3.3, { octaves: 3 })
                        + 3.4 * noise.fbm2(along * 0.014 - 2.2, 8.1, { octaves: 2 });
      const dd = acrossPos - cpos;
      const broad = Math.exp(-(dd / 46) * (dd / 46));
      c = mixLinear(c, C.shade, cr.strength * 0.14 * broad * (dd > 0 ? 1 : 0.28));
      const ridge = Math.exp(-((dd + 3.2) / 3.4) * ((dd + 3.2) / 3.4));
      c = mixLinear(c, C.paperB, cr.strength * 0.34 * ridge);
      const valley = Math.exp(-((dd - 2.6) / 2.8) * ((dd - 2.6) / 2.8));
      c = mixLinear(c, C.shade, cr.strength * 0.26 * valley);
    }

    // ---- damp blooms. Elongated, so one of them can run off the sheet, and
    // with a tide line where the water stopped and left its load behind.
    for (const s of plan.stains) {
      const ddx = rx - s.x, ddy = ry - s.y;
      const ca = Math.cos(s.rot || 0), sa = Math.sin(s.rot || 0);
      const u = (ddx * ca + ddy * sa) / s.r;
      const v = (-ddx * sa + ddy * ca) / (s.ry ?? s.r);
      const wob = 1 + 0.19 * noise.fbm2(rx * 0.0075 + s.x * 0.01, ry * 0.0075 - s.y * 0.01, { octaves: 3 });
      const dd = Math.sqrt(u * u + v * v) / wob;
      if (dd > 1.25) continue;
      const body = 1 - smoothstep(dd);
      // The tide line is where the water stopped and dropped everything it was
      // carrying: a narrow, distinctly darker rim, not a soft halo.
      const ring = Math.max(0, 1 - Math.abs(dd - 0.94) / 0.085);
      const ring2 = Math.max(0, 1 - Math.abs(dd - 0.71) / 0.10);
      const amt = s.k * (body * 0.46 + ring * ring * s.tide * 0.62 + ring2 * ring2 * s.tide * 0.20);
      c = mixLinear(c, roleColor(s.toward), clamp(amt, 0, 0.85));
    }
    out[0] = c.r; out[1] = c.g; out[2] = c.b;
  });

  // The hard change of paper tone. Its boundary is precomputed as a 1D table so
  // the edge stays genuinely crisp - sampling it on the ground lattice would
  // soften it into another gradient, which is exactly what it exists not to be.
  let stepEdge = null;
  if (plan.step) {
    const st = plan.step;
    const n = st.vertical ? height : width;
    stepEdge = new Float32Array(n);
    const base = (st.vertical ? RW : RH) * st.at;
    const span = st.vertical ? RH : RW;
    for (let i = 0; i < n; i++) {
      const u = i * invS;
      const lean = (st.lean || 0) * (u - span * 0.5);
      const w1 = st.wander * noise.fbm2(u * 0.0021 + 88, 5.5, { octaves: 4, gain: 0.55 });
      const w2 = st.wander * 0.22 * noise.fbm2(u * 0.013 - 3.1, 1.2, { octaves: 3 });
      stepEdge[i] = (base + lean + w1 + w2) * S;
    }
  }

  {
    const g = [0, 0, 0];
    const st = plan.step;
    const stCol = st ? roleColor(st.toward) : null;
    const toothAdd = plan.lightInk ? 0.0022 : 0.0045;
    surface.fillFn((x, y, out) => {
      groundField(x, y, g);
      let r = g[0], gg = g[1], b = g[2];
      if (stepEdge) {
        const e = st.vertical ? stepEdge[y] : stepEdge[x];
        const d = ((st.vertical ? x : y) - e) * invS;   // reference px, signed
        let k = smoothstep(0.5 + d / (st.soft * 2));
        if (st.flip) k = 1 - k;
        // A hairline of shadow right on the join, where one sheet lies on another.
        const line = st.line * Math.exp(-(d / 2.6) * (d / 2.6));
        const amt = clamp(st.tone * k + line, 0, 0.95);
        r += (stCol.r - r) * amt; gg += (stCol.g - gg) * amt; b += (stCol.b - b) * amt;
      }
      const rx = x * invS, ry = y * invS;
      // Tooth: three scales, so the paper has a weave, a fibre and a grain.
      const n1 = noise.noise2(rx * 0.52 + 31.7, ry * 0.52 - 12.4);
      const n2 = noise.noise2(rx * 0.145 - 7.9, ry * 0.145 + 21.3);
      const n3 = noise.noise2(rx * 1.35 + 3.3, ry * 1.35 - 9.1);
      const f = 1 + 0.062 * n1 + 0.038 * n2 + 0.040 * n3;
      const g2 = toothAdd * (n1 + 0.55 * n3 + 0.35 * n2);
      out[0] = r * f + g2; out[1] = gg * f + g2 * 0.98; out[2] = b * f + g2 * 1.04;
    });
  }

  // --------------------------------------------------------- ink stamping
  //
  // A mark is a short bowed polyline, painted by walking its bounding box once
  // and measuring the distance to the centreline. Doing it this way - rather
  // than stamping N overlapping discs - is what allows the width to vary along
  // the stroke, pigment to pool at the edge where it dried, and the paper tooth
  // to break the mark up, all at a cost proportional to the mark's own area.

  // Paper tooth, in cycles per reference pixel. This has to be several times
  // finer than a stroke is wide: at a frequency comparable to the stroke width
  // the dry brush stops reading as grain and starts sawing each mark into
  // segments, which at full size looks like a barcode rather than pigment.
  const toothScale = 1.7;
  function stamp(pts, opt) {
    const n = pts.length;
    if (n < 2) return;
    const cum = new Float64Array(n);
    for (let i = 1; i < n; i++) {
      cum[i] = cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    }
    if (cum[n - 1] <= 0) return;

    const w = opt.width;                  // px, nominal half-width
    const bleed = opt.bleed * S;
    const aa = clamp(0.62 * S, 0.7, 2.6);
    const sw = opt.swell || 0, sf = opt.swellF || 3.1, sp = opt.swellP || 0;
    const pad = w * (1.15 + sw) + bleed + aa + 1;

    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < n; i++) {
      if (pts[i].x < x0) x0 = pts[i].x;
      if (pts[i].x > x1) x1 = pts[i].x;
      if (pts[i].y < y0) y0 = pts[i].y;
      if (pts[i].y > y1) y1 = pts[i].y;
    }
    x0 = Math.max(0, Math.floor(x0 - pad)); x1 = Math.min(width - 1, Math.ceil(x1 + pad));
    y0 = Math.max(0, Math.floor(y0 - pad)); y1 = Math.min(height - 1, Math.ceil(y1 + pad));
    if (x1 < x0 || y1 < y0) return;

    const cr = opt.color.r, cg = opt.color.g, cb = opt.color.b;
    const headP = opt.headP, tailP = opt.tailP;
    const inFrac = opt.inFrac, outFrac = opt.outFrac;
    const tooth = opt.tooth, pool = opt.pool;
    const alpha = opt.alpha;
    const ph = opt.phase;

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        nearestOnPath(x + 0.5, y + 0.5, pts, cum);
        const t = HIT.t, d = HIT.d;
        // Pressure: a hand presses at the start and lifts off the end, and the
        // hand's weight is not constant in between - `swell` is what stops a
        // long stroke from being a uniform tube with two tapered ends.
        const tipIn = t < inFrac ? t / inFrac : 1;
        const tipOut = t > 1 - outFrac ? (1 - t) / outFrac : 1;
        const tip = Math.pow(Math.min(tipIn, tipOut), 0.55);
        const bulge = sw === 0 ? 1
          : 1 + sw * (0.62 * Math.sin(t * sf + sp) + 0.38 * Math.sin(t * sf * 1.83 + sp * 2.1));
        const r = w * (headP + (tailP - headP) * t) * (0.28 + 0.72 * tip) * bulge;
        const f = r - d;
        if (f < -bleed) continue;

        const rx = x * invS, ry = y * invS;
        const nv = 0.5 * noise.noise2(rx * toothScale + ph, ry * toothScale - ph)
                 + 0.28 * noise.noise2(rx * toothScale * 0.37 - 2.1, ry * toothScale * 0.37 + 6.3)
                 + 0.22 * noise.noise2(rx * 0.11 + 5.5, ry * 0.11 - 3.2);
        const nrm = 0.5 + 0.5 * nv;
        // Dry brush. The earlier form of this saturated - more than half the
        // stroke sat at full coverage and the mark came out looking printed.
        // A threshold that climbs with `tooth` leaves real skips in the pigment.
        const th = tooth * 0.55;
        const dry = clamp((nrm - th) / (1 - th - 0.25 > 0.12 ? 1 - th - 0.25 : 0.12), 0, 1);

        let a;
        if (f >= 0) {
          const cov = f < aa ? f / aa * 0.5 + 0.5 : 1;
          // Flow: the ink does not run at one rate down the whole stroke.
          const edge = 1 - clamp(f / (r * 0.7 + 1e-6), 0, 1);
          const flow = 0.86 + 0.28 * noise.noise2(t * 5.5 + ph * 0.37, ph * 0.11);
          a = alpha * cov * dry * flow * (1 + pool * edge * edge);
        } else {
          const k = 1 + f / bleed;             // 1 at the stroke edge, 0 at the bleed limit
          a = alpha * 0.11 * k * k * dry * (0.5 + 0.5 * nrm);
        }
        // The lifted end of a stroke carries less pigment as well as less width.
        a *= 0.62 + 0.38 * tipOut;
        if (a <= 0.002) continue;
        if (a > 1) a = 1;
        surface.blend(x, y, cr, cg, cb, a);
      }
    }
  }

  /**
   * Build the bowed, wobbling centreline of one mark.
   *
   * `wob` damps the deviation. A short tick made with a flick of the wrist bows
   * by a few percent of its own length; a long deliberate stroke drawn from the
   * elbow is far straighter per unit length. Scaling the bow with length alone
   * turns every long mark into a hook.
   */
  function markPath(x, y, dx, dy, len, r, wob = 1) {
    const px = -dy, py = dx;
    const bow = r.gaussian(0, 0.055) * len * wob;
    const w2 = r.gaussian(0, 0.022) * len * wob;
    const curl = r.gaussian(0, 0.05) * len * wob;
    const steps = 6;
    const pts = new Array(steps + 1);
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const off = bow * Math.sin(Math.PI * t) + w2 * Math.sin(Math.PI * t * 2.3) + curl * t * t * t;
      pts[i] = { x: x + dx * len * t + px * off, y: y + dy * len * t + py * off };
    }
    return pts;
  }

  /**
   * One tick, in reference coordinates. (vx,vy) is the row's "up" direction; the
   * mark leans off it by `tilt`. Everything about a tick that a viewer reads as
   * handwriting - its length, its lean, its weight - is passed in per mark, and
   * the callers vary all three by multiples rather than by percentages.
   */
  function drawTick(o) {
    const c = Math.cos(o.tilt), s = Math.sin(o.tilt);
    const dx = o.vx * c - o.vy * s;
    const dy = o.vx * s + o.vy * c;
    const startX = (o.rx - dx * o.len * 0.5) * S;
    const startY = (o.ry - dy * o.len * 0.5) * S;
    const pts = markPath(startX, startY, dx, dy, o.len * S, o.rng, 0.55);
    stamp(pts, {
      width: o.weight * S * 0.5, color: o.color, alpha: o.alpha, bleed: o.bleed,
      headP: 1.05, tailP: 0.68 + o.rng() * 0.36,
      inFrac: 0.06, outFrac: 0.16 + o.rng() * 0.20,
      tooth: o.tooth, pool: o.pool,
      swell: 0.10 + o.rng() * 0.16, swellF: 2.2 + o.rng() * 3.4, swellP: o.rng() * 6.28,
      phase: (o.rng() * 40) | 0,
    });
    return { dx, dy, pts };
  }

  // -------------------------------------------------- 2. underpainting
  ctx.progress(0.28, 'underpainting');

  const rPaper = rng.fork('paper');

  // Foxing: small age spots, blue-noise scattered so they look sprinkled rather
  // than clumped, and weighted toward the damp end of the sheet.
  {
    const spots = poissonDisc(width, height, 52 * S, rPaper, { k: 12 });
    for (const p of spots) {
      const rx = p.x * invS, ry = p.y * invS;
      const bias = 0.5 + 0.5 * noise.fbm2(rx * 0.004 + 17, ry * 0.004 + 5, { octaves: 3 });
      if (rPaper() > bias * 0.55) continue;
      const rad = (0.9 + rPaper() * 3.4) * S;
      const col = (!plan.lightInk && rPaper() < 0.4) ? C.accent : C.shade;
      surface.dab(p.x, p.y, rad, col, 0.05 + rPaper() * 0.09, 0.1);
    }
  }

  // Fibre in the pulp: a few hundred hair-thin marks, most of them barely there.
  {
    const rf = rng.fork('fibre');
    for (let i = 0; i < 520; i++) {
      const x = rf() * width, y = rf() * height;
      const a = rf() * Math.PI * 2;
      const len = (3 + rf() * 11) * S;
      const dark = rf() < 0.45;
      surface.stroke(
        [{ x, y }, { x: x + Math.cos(a) * len, y: y + Math.sin(a) * len }],
        {
          radius: 0.45 * S + 0.25,
          color: dark ? C.shade : C.paperB,
          alpha: 0.05 + rf() * 0.08,
          spacing: 0.5,
          hardness: 0.2,
        },
      );
    }
  }

  // ------------------------------------------------------ 3. ruled lines
  ctx.progress(0.36, 'rules');

  // Every rule on this sheet was drawn by a hand against a straightedge, and a
  // hand lifts off. Drawing them in segments with gaps is the difference between
  // a ruled line and a vector path laid over the picture.
  const rRule = rng.fork('rules');
  function brokenRule(x0v, x1v, atFn, alpha, color, weight, phaseSeed) {
    let v = x0v;
    while (v < x1v) {
      const seg = (x1v - x0v) * (0.14 + rRule() * 0.32);
      const end = Math.min(x1v, v + seg);
      if (end - v < 8) break;
      const pts = [];
      const n = 10;
      for (let i = 0; i <= n; i++) {
        const vv = v + ((end - v) * i) / n;
        pts.push(atFn(vv));
      }
      stamp(pts, {
        width: weight * (0.8 + rRule() * 0.5), color,
        alpha: alpha * (0.7 + rRule() * 0.7), bleed: 1.4,
        headP: 1, tailP: 0.82, inFrac: 0.05, outFrac: 0.2,
        tooth: 0.55, pool: 0.15,
        swell: 0.14 + rRule() * 0.2, swellF: 1.5 + rRule() * 3, swellP: rRule() * 6.28,
        phase: ((phaseSeed + rRule() * 40) | 0),
      });
      v = end + (x1v - x0v) * (0.012 + rRule() * 0.06);
    }
  }

  for (const rl of plan.rules) {
    brokenRule(rl.x0, rl.x1, (u) => {
      const off = 2.6 * noise.fbm2(u * 0.004 + 200, rl.y * 0.01, { octaves: 3 });
      return { x: u * S, y: (rl.y + off) * S };
    }, rl.a, C.shade, 0.75 * S + 0.25, 12);
  }
  if (plan.marginRule) {
    const m = plan.marginRule;
    brokenRule(m.y0, m.y1, (vv) => {
      const off = 3.4 * noise.fbm2(vv * 0.0035 + 400, 1.7, { octaves: 3 });
      return { x: (m.x + off) * S, y: vv * S };
    }, 0.22, m.accent ? C.accent : C.shade, 0.8 * S + 0.2, 27);
  }

  // ----------------------------------------------------- 4. the counting
  ctx.progress(0.42, 'tallies');

  // Where marks are allowed to fall. Large-scale gradient plus a slow field plus
  // explicit clots: this is what produces the passage where counting thickens to
  // near-solid and the wide areas of ground that never got touched.
  const density = (rx, ry) => {
    const g = plan.grad;
    let d = g.c + g.ax * (rx / RW) + g.ay * (ry / RH);
    d += plan.fbmAmp * noise.fbm2((rx / RW) * plan.fbmFreq + 3.7, (ry / RH) * plan.fbmFreq - 1.1, { octaves: 3 }) * 2 - plan.fbmAmp;
    for (const c of plan.clots) {
      const dx = (rx - c.x) / c.r, dy = (ry - c.y) / c.r;
      const q = dx * dx + dy * dy;
      if (q < 1) d += c.k * (1 - q) * (1 - q);
    }
    return d;
  };

  // The accent is not a scatter of coloured ticks - at three metres those are
  // invisible and at one metre they read as a feature. It is a whole session in
  // a different pigment, occupying a contiguous, irregular area of the sheet.
  const accentField = (rx, ry) => {
    const z = plan.accentZone;
    if (!z) return 0;
    const wob = 0.34 * noise.fbm2(rx * 0.0055 + 31, ry * 0.0055 - 12, { octaves: 4, gain: 0.55 });
    const dx = (rx - z.x) / (z.r * (1 + wob));
    const dy = (ry - z.y) / ((z.ry ?? z.r) * (1 - wob * 0.7));
    const q = dx * dx + dy * dy;
    return q < 1 ? z.k * (1 - q) : 0;
  };

  const rMark = rng.fork('marks');
  // On a dark ground the bright pigment is the exception, not the rule: a chalk
  // mark at full strength every time reads as neon rather than as chalk.
  const inkPool = plan.lightInk ? [C.ink2, C.ink2, C.ink2, C.ink] : [C.ink, C.ink, C.ink2];
  const inkAlpha = plan.inkAlpha ?? 1;

  /**
   * A hand's tick is not a unit. Over a page the same hand produces stubs it
   * barely bothered with and strokes that ran on twice as far, and the lean
   * swings a quarter-turn either side of the row. A lognormal draw with two
   * explicit tails gives that; a +/-11% gaussian gives a typeface.
   */
  function tickSize(r, sigma) {
    let m = Math.exp(r.gaussian(0, sigma));
    const q = r();
    if (q < 0.11) m *= 0.40 + r() * 0.25;        // hasty - barely a mark
    else if (q > 0.945) m *= 1.55 + r() * 0.85;  // ran long
    return clamp(m, 0.22, 3.6);
  }

  let bandIndex = 0;
  for (const band of plan.bands) {
    bandIndex++;
    const ux = Math.cos(band.theta), uy = Math.sin(band.theta);
    const vx = -uy, vy = ux;
    const rows = Math.ceil(band.spanV / (band.rowGap * 0.42)) + 8;
    const open = band.open || {};
    const sizeVar = band.sizeVar ?? 0.34;
    const tiltVar = band.tiltVar ?? 0.20;
    const softBand = !!band.soft;
    // A mass is not a set of sittings. Rows inside it are laid down until the
    // page is used up, so it advances by a jittered constant and never opens a
    // gap - the moment it does, the accumulation reads as a barcode.
    const dense = band.mask === 'clot';

    // The hand's mean-reverting wander: rows lose the line and find it again.
    let walk = 0;
    let sessionInk = 0.5;
    // Sittings. Rows made in one sitting crowd together; then the page is left
    // alone and the next sitting starts a long way down. A smooth "breathing"
    // spacing is not visible as anything - what reads is three rows almost
    // touching followed by a gap of four row-heights.
    let sessionLeft = 0, sessionPitch = 1, gapAfter = 0;

    // The silhouette of the band. A dense accumulation has no describable
    // outline, so the mass is the union of several warped lobes rather than one
    // ellipse, and any side flagged `open` is not faded at all - the canvas edge
    // cuts it instead.
    const rClot = rng.fork(`clot${bandIndex}`);
    const lobes = [];
    if (band.mask === 'clot') {
      const nl = 2 + ((rClot() * 3) | 0);
      for (let i = 0; i < nl; i++) {
        lobes.push({
          x: 0.5 + rClot.gaussian(0, 0.24), y: 0.5 + rClot.gaussian(0, 0.22),
          a: 0.21 + rClot() * 0.26, b: 0.19 + rClot() * 0.24,
        });
      }
    }
    const bandMask = (pu, pv) => {
      if (band.mask === 'clot') {
        const w1 = noise.fbm2(pu * 2.2 + bandIndex * 13.1, pv * 2.2 - 4.4, { octaves: 4, gain: 0.58 });
        const w2 = noise.fbm2(pu * 2.2 + 41.7, pv * 2.2 + 9.3, { octaves: 4, gain: 0.58 });
        const u2 = pu + w1 * 0.46, v2 = pv + w2 * 0.44;
        let m = 0;
        for (const L of lobes) {
          const du = (u2 - L.x) / L.a, dv = (v2 - L.y) / L.b;
          const q = du * du + dv * dv;
          if (q < 1) { const s = 1.22 * (1 - q * q * 0.58); if (s > m) m = s; }
        }
        // fine fraying, so no run of rows shares an edge
        return clamp(m * (0.82 + 0.34 * noise.fbm2(pu * 9 + 20, pv * 22, { octaves: 3 })), 0, 1.25);
      }
      const eu = 0.05 + 0.09 * (0.5 + 0.5 * noise.fbm2(pv * 4.7 + bandIndex * 3.1, 9.4, { octaves: 2 }));
      const ev = 0.04 + 0.07 * (0.5 + 0.5 * noise.fbm2(pu * 3.3 - bandIndex * 2.7, 1.8, { octaves: 2 }));
      const fu0 = open.u0 ? 1 : smoothstep(pu / eu);
      const fu1 = open.u1 ? 1 : smoothstep((1 - pu) / eu);
      const fv0 = open.v0 ? 1 : smoothstep(pv / ev);
      const fv1 = open.v1 ? 1 : smoothstep((1 - pv) / ev);
      const edge = (0.28 + 0.85 * fu0 * fu1) * (0.3 + 0.8 * fv0 * fv1);
      const coast = 0.52 + 0.92 * (0.5 + 0.5 * noise.fbm2(
        pu * (band.coastF ?? 2.3) + bandIndex * 9.7,
        pv * (band.coastF ?? 2.3) * 1.4 - 5.1, { octaves: 4, gain: 0.58 }));
      return edge * clamp(coast, 0, 1.45);
    };

    let sVacc = 0;
    for (let row = 0; row <= rows && sVacc <= band.spanV; row++) {
      walk = walk * 0.8 + rMark.gaussian(0, band.drift * 0.62);
      // Once in a while the hand loses the line altogether and the next row sags.
      // Not inside the mass: there the rows are already on top of one another and
      // a sag only opens a white gap, which reads as a stripe.
      if (!dense && rMark() < 0.09) walk += rMark.gaussian(0, band.drift * 2.6);
      sessionInk = clamp(sessionInk * 0.55 + 0.45 * (0.35 + rMark() * 0.8), 0.22, 1.15);
      const rowTilt = band.tilt + rMark.gaussian(0, 0.13);
      const rowLen = Math.exp(rMark.gaussian(0, 0.22));
      const rowSlope = rMark.gaussian(0, 0.012);
      const pace = 1 + rMark.gaussian(0, 0.24);
      const sV0 = sVacc + walk;

      let sU = (open.u0 ? 0 : rMark.range(0, band.spacing * 5.5))
             + (open.u0 ? 0 : Math.abs(rMark.gaussian(0, band.groupGap * 1.4)));
      // The nib empties as the row runs on, and is re-dipped somewhere along it.
      let dip = 0.8 + rMark() * 0.45;
      let guard = 0;
      while (sU < band.spanU && guard++ < 500) {
        // Group sizes: mostly the five-bar gate, sometimes an unfinished one.
        const r0 = rMark();
        const gsize = r0 < 0.52 ? 5 : r0 < 0.70 ? 4 : r0 < 0.83 ? 3 : r0 < 0.93 ? 6 : 2;

        // Where is this group, in reference space?
        const sagStart = 3.2 * noise.fbm2(sU * 0.006 + bandIndex * 11, row * 0.9, { octaves: 2 });
        const gx0 = band.ox + ux * sU + vx * (sV0 + sagStart + sU * rowSlope);
        const gy0 = band.oy + uy * sU + vy * (sV0 + sagStart + sU * rowSlope);

        const pu = clamp(sU / band.spanU, 0, 1);
        const pv = band.spanV > 0 ? clamp(sVacc / band.spanV, 0, 1) : 0.5;
        const dens = (band.ghost || band.own ? 1 : density(gx0, gy0)) * band.dens * bandMask(pu, pv);
        // A threshold with a soft fringe rather than a flat probability: inside
        // the worked area the rows run unbroken, and only at the edge of the
        // counting do groups start to drop out. Pure probability everywhere
        // shreds every row into confetti.
        const keep = dens >= 0.62 ? 1 : dens / 0.62;
        if (dens < 0.17 || rMark() > keep) {
          sU += (band.spacing * gsize + band.groupGap) * pace * (0.7 + rMark() * 0.9);
          continue;
        }

        const useAccent = band.pigment === 'accent' || (!band.ghost && accentField(gx0, gy0) > 0.20);
        dip *= 0.87 + rMark() * 0.07;
        if (dip < 0.42 || rMark() < 0.09) dip = 1.02 + rMark() * 0.32;
        const groupInk = clamp(sessionInk * dip * (0.82 + rMark() * 0.36) * band.alpha * (0.62 + 0.5 * Math.min(1.1, dens)), 0.08, 1.25);
        const groupFat = 0.86 + 0.3 * dip;
        const wet = (band.mask === 'clot' ? 0.45 : 1) * (useAccent ? 0.85 : 1);
        // A group that begins off the sheet leaves `first` unset. Barring that
        // explicitly matters: the gate bar is drawn from `first` to `last`, and
        // an unset `first` put a 600-unit line from the canvas origin across the
        // picture - a ruled line arriving by accident.
        const first = { x: 0, y: 0, set: false };
        const last = { x: 0, y: 0, set: false };

        for (let i = 0; i < gsize; i++) {
          const jitU = rMark.gaussian(0, band.spacing * 0.17);
          const jitV = rMark.gaussian(0, band.rowGap * 0.06);
          const sUi = sU + i * band.spacing * pace + jitU;
          const sag = 3.2 * noise.fbm2(sUi * 0.006 + bandIndex * 11, row * 0.9, { octaves: 2 });
          const rxm = band.ox + ux * sUi + vx * (sV0 + sag + jitV + sUi * rowSlope);
          const rym = band.oy + uy * sUi + vy * (sV0 + sag + jitV + sUi * rowSlope);
          if (rxm < -90 || rym < -90 || rxm > RW + 90 || rym > RH + 90) continue;
          if (!first.set) { first.x = rxm; first.y = rym; first.set = true; }
          last.x = rxm; last.y = rym; last.set = true;

          // A mark occasionally fails to land at all - the hand was elsewhere.
          if (rMark() > 0.965) continue;

          const sm = clamp(rowLen * tickSize(rMark, sizeVar), 0.28, 2.9);
          const len = band.len * sm;
          const weight = band.weight * groupFat * Math.exp(rMark.gaussian(0, 0.26))
                       * (0.70 + 0.34 * Math.min(sm, 2.2));
          const a = clamp(groupInk * (0.68 + rMark() * 0.85) * 3.2 * inkAlpha * (useAccent ? 1.3 : 1), 0.09, 0.99);
          const col = useAccent ? C.accentInk : rMark.pick(inkPool);
          const tilt = rowTilt + rMark.gaussian(0, tiltVar)
                     + (rMark() < 0.07 ? rMark.gaussian(0, 0.42) : 0);

          const mk = drawTick({
            rx: rxm, ry: rym, vx, vy, tilt, len, weight,
            alpha: a, color: col, rng: rMark,
            bleed: plan.bleed * (softBand ? 1.8 : 1),
            tooth: plan.tooth * wet * clamp(1.55 - 0.8 * dip, 0.2, 1.7) * (0.82 + rMark() * 0.36) * (softBand ? 0.72 : 1),
            pool: plan.pool,
          });

          // A retrace: the mark was too faint, so it was gone over again.
          if (rMark() < 0.07) {
            const off = rMark.gaussian(0, 0.9) * S;
            const p2 = mk.pts.map((p) => ({ x: p.x - mk.dy * off, y: p.y + mk.dx * off }));
            stamp(p2, {
              width: weight * S * 0.44, color: col, alpha: a * 0.8, bleed: plan.bleed,
              headP: 1, tailP: 0.7, inFrac: 0.08, outFrac: 0.22,
              tooth: plan.tooth * clamp(1.5 - 0.8 * dip, 0.2, 1.7), pool: plan.pool,
              swell: 0.16, swellF: 3.4, swellP: rMark() * 6.28,
              phase: (rMark() * 40) | 0,
            });
          }
        }

        // The gate bar across a completed five.
        if (gsize >= 4 && first.set && last.set && rMark() < 0.62) {
          const ext = band.spacing * 0.62;
          const ax = first.x - ux * ext, ay = first.y - uy * ext;
          const bx = last.x + ux * ext, by = last.y + uy * ext;
          const dxx = bx - ax, dyy = by - ay;
          const L = Math.hypot(dxx, dyy);
          if (L > 0 && L < band.spacing * (gsize + 4)) {
            const drop = band.rowGap * 0.12 * (rMark() - 0.5);
            const pts = markPath(
              (ax + vx * drop) * S, (ay + vy * drop) * S,
              dxx / L, dyy / L, L * S, rMark, 0.4,
            );
            stamp(pts, {
              width: band.weight * groupFat * S * 0.46 * Math.exp(rMark.gaussian(0, 0.22)),
              color: useAccent ? C.accentInk : rMark.pick(inkPool),
              alpha: clamp(groupInk * 1.35 * inkAlpha * (useAccent ? 1.05 : 1), 0.08, 0.96),
              bleed: plan.bleed * (softBand ? 1.8 : 1),
              headP: 1.1, tailP: 0.66, inFrac: 0.04, outFrac: 0.22,
              tooth: plan.tooth * clamp(1.6 - 0.8 * dip, 0.2, 1.7) * (softBand ? 0.72 : 1),
              pool: plan.pool * 0.8,
              swell: 0.18 + rMark() * 0.2, swellF: 2 + rMark() * 4, swellP: rMark() * 6.28,
              phase: (rMark() * 40) | 0,
            });
          }
        }

        // A correction: the whole group struck out.
        if (first.set && last.set && rMark() < 0.022) {
          const ext = band.spacing * 1.1;
          const ax = first.x - ux * ext, ay = first.y - uy * ext;
          const bx = last.x + ux * ext, by = last.y + uy * ext;
          const L = Math.hypot(bx - ax, by - ay);
          if (L > 0 && L < band.spacing * (gsize + 6)) {
            const pts = markPath(ax * S, ay * S, (bx - ax) / L, (by - ay) / L, L * S, rMark);
            stamp(pts, {
              width: band.weight * S * 0.58, color: C.ink, alpha: 0.5, bleed: plan.bleed * 1.3,
              headP: 1.2, tailP: 0.6, inFrac: 0.03, outFrac: 0.3,
              tooth: plan.tooth * 0.8, pool: plan.pool,
              swell: 0.3, swellF: 3.7, swellP: rMark() * 6.28,
              phase: (rMark() * 40) | 0,
            });
          }
        }

        const interrupted = rMark() < 0.11 ? 1.6 + rMark() * 2.6 : 1;
        sU += (band.spacing * (gsize - 1) + band.groupGap) * pace * (0.82 + rMark() * 0.5) * interrupted;
      }

      if (dense) {
        sVacc += band.rowGap * (0.72 + rMark() * 0.5);
      } else {
        if (sessionLeft <= 0) {
          sessionLeft = 2 + ((rMark() * 6) | 0);
          sessionPitch = 0.48 + rMark() * 0.55;
          gapAfter = rMark() < 0.6 ? 1.3 + rMark() * 2.9 : 0.1;
        }
        sVacc += band.rowGap * sessionPitch * (1 + rMark.gaussian(0, 0.11));
        if (--sessionLeft === 0) sVacc += band.rowGap * gapAfter;
      }
      ctx.progress(0.42 + 0.36 * ((bandIndex - 1 + row / (rows + 1)) / plan.bands.length), 'tallies');
    }
  }

  // ---------------------------------------------------- 5. incident
  ctx.progress(0.80, 'incident');

  /**
   * A scraped passage: the heel of a hand dragged through pigment that had not
   * dried, or a rag pulled across the sheet. Built from dozens of filaments that
   * start and stop at different points along the drag, share one spine but each
   * wander off it, and break hard on the tooth. This is the series' large mark -
   * a long ruled stroke pretending to be gesture is not.
   */
  function smear(sm, index, r) {
    const dx = Math.cos(sm.angle), dy = Math.sin(sm.angle);
    const px = -dy, py = dx;
    const n = sm.n ?? 32;
    const bias = sm.bias ?? 0.45;
    for (let i = 0; i < n; i++) {
      const q = (i + 0.5) / n + r.gaussian(0, 0.02);
      const across = (q - 0.5) * sm.w;
      // A scrape does not deposit evenly across its width. Without this the
      // filaments pile into a solid bar with two straight edges, which is a
      // printed rule by another route.
      const gaps = 0.30 + 1.05 * (0.5 + 0.5 * noise.fbm2(q * 5.2 + index * 6.1, 3.7, { octaves: 3 }));
      const prof = clamp(1 - Math.abs(q - bias) * 1.9, 0, 1) * clamp(gaps, 0, 1.25);
      if (prof <= 0.03) continue;
      const t0 = Math.abs(r.gaussian(0, 0.24));
      const t1 = 1 - Math.abs(r.gaussian(0, 0.30));
      if (t1 - t0 < 0.14) continue;
      const len = sm.len * (t1 - t0);
      const x0 = sm.x + dx * sm.len * (t0 - 0.5) + px * across;
      const y0 = sm.y + dy * sm.len * (t0 - 0.5) + py * across;
      const dev = 0.7 + r() * 2.8;
      const pts = [];
      const steps = 8;
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        const g = t0 + t * (t1 - t0);
        // one shared spine, so the whole passage is one gesture...
        const spine = 5.5 * noise.fbm2(g * 2.3 + index * 17.3, 4.4 + index, { octaves: 3 });
        // ...and a private wander per filament, so it is not a comb.
        const priv = dev * 2.6 * noise.fbm2(g * 3.4 + i * 2.7, across * 0.06 + 11, { octaves: 3 });
        pts.push({
          x: (x0 + dx * len * t + px * (spine + priv)) * S,
          y: (y0 + dy * len * t + py * (spine + priv)) * S,
        });
      }
      const col = sm.accent ? C.accentInk : (r() < 0.68 ? C.ink2 : C.ink);
      stamp(pts, {
        width: sm.weight * (0.22 + r() * 0.95) * S * 0.5,
        color: col,
        alpha: sm.a * prof * (0.22 + r() * 1.1) * (plan.lightInk ? 0.55 : 1),
        bleed: plan.bleed * 1.6,
        headP: 0.5 + r() * 0.9, tailP: 0.25 + r() * 1.0,
        inFrac: 0.04 + r() * 0.3, outFrac: 0.18 + r() * 0.42,
        tooth: (sm.tooth ?? 1.25) * (0.85 + r() * 0.35), pool: plan.pool * 0.4,
        swell: 0.30 + r() * 0.45, swellF: 1.8 + r() * 5, swellP: r() * 6.28,
        phase: (r() * 40) | 0,
      });
    }
  }

  {
    const rs = rng.fork('smear');
    let si = 0;
    for (const sm of plan.smears) smear(sm, si++, rs);
  }

  /**
   * A runner: one row of counting that leaves the mass and keeps going until it
   * runs off the sheet. It ignores the density field entirely, which is the
   * point - it is the thing that stops the worked area from having a legible
   * outline, and it is the only connective tissue between the two events that
   * is made of marks rather than of ground.
   */
  {
    const rr = rng.fork('runner');
    for (const rn of plan.runners || []) {
      const ux = Math.cos(rn.angle), uy = Math.sin(rn.angle);
      const vx = -uy, vy = ux;
      let sU = 0, walk = 0, guard = 0;
      let dip = 1.0;
      while (sU < rn.len && guard++ < 400) {
        const p = sU / rn.len;
        const fade = Math.pow(clamp(1 - p, 0, 1), rn.fade ?? 0.6);
        walk = walk * 0.86 + rr.gaussian(0, 2.4);
        const r0 = rr();
        const gsize = r0 < 0.5 ? 5 : r0 < 0.72 ? 4 : r0 < 0.88 ? 3 : 2;
        dip *= 0.88 + rr() * 0.08;
        if (dip < 0.4 || rr() < 0.1) dip = 1.0 + rr() * 0.3;
        for (let i = 0; i < gsize; i++) {
          const sUi = sU + i * rn.spacing * (0.9 + rr() * 0.35);
          const rx = rn.x + ux * sUi + vx * (walk + rr.gaussian(0, 1.2));
          const ry = rn.y + uy * sUi + vy * (walk + rr.gaussian(0, 1.2));
          if (rx < -90 || ry < -90 || rx > RW + 90 || ry > RH + 90) continue;
          if (rr() > 0.97 - 0.55 * p * p) continue;   // it thins out as it goes
          const len = rn.len0 * tickSize(rr, 0.40) * (0.55 + 0.6 * fade + 0.3 * rr());
          const a = clamp(rn.alpha * dip * fade * (0.62 + rr() * 0.7) * inkAlpha * 1.6, 0.06, 0.97);
          drawTick({
            rx, ry, vx, vy,
            tilt: rn.tilt + rr.gaussian(0, 0.26) + (rr() < 0.1 ? rr.gaussian(0, 0.5) : 0),
            len, weight: rn.weight * Math.exp(rr.gaussian(0, 0.3)) * (0.72 + 0.42 * fade),
            alpha: a, color: rr.pick(inkPool), rng: rr, bleed: plan.bleed,
            tooth: plan.tooth * (1.1 + 0.9 * p), pool: plan.pool,
          });
        }
        sU += (rn.spacing * (gsize - 1) + rn.spacing * 2.0) * (0.85 + rr() * 0.6)
            * (rr() < 0.16 ? 2.2 + rr() * 3.4 : 1);
      }
    }
  }

  // A handful of stray marks in the empty ground: not composition, just evidence
  // that the page was used. Placed by blue noise so they never clump, and a few
  // of them dark enough to actually see - a lost mark far from any group is what
  // tells you the sheet is a surface and not a document.
  {
    const rstray = rng.fork('stray');
    const spots = poissonDisc(width, height, 160 * S, rstray, { k: 10 });
    for (const p of spots) {
      const rx = p.x * invS, ry = p.y * invS;
      if (density(rx, ry) > 0.42) continue;
      if (rstray() > 0.42) continue;
      const bold = rstray() < 0.22;
      const tilt = rstray.gaussian(0, 0.45);
      const len = (8 + rstray() * 16) * clamp(tickSize(rstray, 0.30), 0.3, 1.9) * S;
      drawTick({
        rx: p.x * invS, ry: p.y * invS, vx: 0, vy: -1,
        tilt, len: len * invS, weight: (bold ? 2.6 : 1.9) * Math.exp(rstray.gaussian(0, 0.3)),
        alpha: (bold ? 0.42 : 0.16) + rstray() * 0.3,
        color: rstray() < 0.5 ? C.ink : C.ink2, rng: rstray,
        bleed: plan.bleed, tooth: plan.tooth * 1.2, pool: plan.pool,
      });
    }
  }

  // ---------------------------------------------------- 6. atmosphere
  ctx.progress(0.94, 'atmosphere');

  // Light falling unevenly across the sheet, biased off-centre so the fall-off
  // never reads as a symmetrical vignette.
  {
    const cx = width * 0.42, cy = height * 0.44;
    const maxD = Math.hypot(Math.max(cx, width - cx), Math.max(cy, height - cy));
    const d = surface.data;
    for (let y = 0, i = 0; y < height; y++) {
      for (let x = 0; x < width; x++, i += 3) {
        const rx = x * invS, ry = y * invS;
        const q = Math.hypot(x - cx, y - cy) / maxD;
        const wob = 0.12 * noise.fbm2(rx * 0.0018 + 71, ry * 0.0018 - 33, { octaves: 3 });
        const f = 1 - (0.15 + wob) * Math.pow(q, 2.3);
        d[i] *= f; d[i + 1] *= f; d[i + 2] *= f;
      }
    }
  }

  // No filmic shoulder here: nothing in this painting runs above 1.0, and the
  // ACES-style curve lifts midtones hard enough to bleach the paper.
  //
  // The linear contrast() is no good either: it is an affine expansion about a
  // pivot, so every value below pivot*(1 - 1/amount) comes out negative and
  // clips to a dead 0 - on the dark ground that crushed a third of the sheet to
  // pure black. A power curve about the same pivot gives the same firming of
  // the midtones, is monotonic, and cannot reach zero from a positive value.
  surface.exposure(plan.exposure);
  {
    const d = surface.data;
    const pivot = 0.32, gamma = 1.11, inv = 1 / pivot;
    for (let i = 0; i < d.length; i++) {
      const v = d[i];
      d[i] = v > 0 ? pivot * Math.pow(v * inv, gamma) : 0;
    }
  }
  surface.grain(rng.fork('grain'), { amount: 0.010, mono: false });
  // A dark in this body of work carries a hue; it is never a hole. Both the
  // additive paper tooth and the grain can take an already tiny channel - the
  // blue inside an ochre mark, the slate's darkest fibre - below zero, and the
  // export dither then quantises those to a dead 0. This soft floor is applied
  // last, bites only in the bottom thousandth, and leaves the curve monotonic.
  {
    const d = surface.data, floor = 0.0018;
    for (let i = 0; i < d.length; i++) {
      const v = d[i] > 0 ? d[i] : 0;
      d[i] = v + floor * Math.exp(-v / floor);
    }
  }
  surface.clamp();
  ctx.progress(1, 'done');
}
