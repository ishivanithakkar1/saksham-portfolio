/**
 * Seeded coherent-noise fields: simplex, fBm, ridged, domain warp, curl and Worley.
 *
 * All fields take their permutation table from a seeded RNG, so two artworks with
 * different seeds share no structure. Simplex is used rather than classic Perlin
 * because Perlin's axis-aligned gradient lattice leaves visible horizontal and
 * vertical banding that reads as "computer generated" the moment you paint with it.
 */
import { makeRng } from './rng.js';

const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;
const F3 = 1 / 3;
const G3 = 1 / 6;

// 12 gradient directions on the edges of a cube - the standard simplex gradient set.
const GRAD3 = new Float32Array([
  1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0,
  1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1,
  0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1,
]);

export function makeNoise(seed) {
  const rng = makeRng(seed);
  // Seeded permutation of 0..255, doubled so the hot loop can index without a modulo.
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = p[i]; p[i] = p[j]; p[j] = t;
  }
  const perm = new Uint8Array(512);
  const permMod12 = new Uint8Array(512);
  for (let i = 0; i < 512; i++) {
    perm[i] = p[i & 255];
    permMod12[i] = perm[i] % 12;
  }

  /** 2D simplex noise. Returns approximately [-1, 1]. */
  function noise2(xin, yin) {
    const s = (xin + yin) * F2;
    const i = Math.floor(xin + s);
    const j = Math.floor(yin + s);
    const t = (i + j) * G2;
    const x0 = xin - (i - t);
    const y0 = yin - (j - t);

    let i1, j1;
    if (x0 > y0) { i1 = 1; j1 = 0; } else { i1 = 0; j1 = 1; }

    const x1 = x0 - i1 + G2;
    const y1 = y0 - j1 + G2;
    const x2 = x0 - 1 + 2 * G2;
    const y2 = y0 - 1 + 2 * G2;

    const ii = i & 255;
    const jj = j & 255;

    let n0 = 0, n1 = 0, n2 = 0;
    let t0 = 0.5 - x0 * x0 - y0 * y0;
    if (t0 > 0) {
      const gi0 = permMod12[ii + perm[jj]] * 3;
      t0 *= t0;
      n0 = t0 * t0 * (GRAD3[gi0] * x0 + GRAD3[gi0 + 1] * y0);
    }
    let t1 = 0.5 - x1 * x1 - y1 * y1;
    if (t1 > 0) {
      const gi1 = permMod12[ii + i1 + perm[jj + j1]] * 3;
      t1 *= t1;
      n1 = t1 * t1 * (GRAD3[gi1] * x1 + GRAD3[gi1 + 1] * y1);
    }
    let t2 = 0.5 - x2 * x2 - y2 * y2;
    if (t2 > 0) {
      const gi2 = permMod12[ii + 1 + perm[jj + 1]] * 3;
      t2 *= t2;
      n2 = t2 * t2 * (GRAD3[gi2] * x2 + GRAD3[gi2 + 1] * y2);
    }
    return 70 * (n0 + n1 + n2);
  }

  /** 3D simplex noise. Use the third axis for layer offset to get related-but-distinct fields. */
  function noise3(xin, yin, zin) {
    const s = (xin + yin + zin) * F3;
    const i = Math.floor(xin + s), j = Math.floor(yin + s), k = Math.floor(zin + s);
    const t = (i + j + k) * G3;
    const x0 = xin - (i - t), y0 = yin - (j - t), z0 = zin - (k - t);

    let i1, j1, k1, i2, j2, k2;
    if (x0 >= y0) {
      if (y0 >= z0) { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 1; k2 = 0; }
      else if (x0 >= z0) { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 0; k2 = 1; }
      else { i1 = 0; j1 = 0; k1 = 1; i2 = 1; j2 = 0; k2 = 1; }
    } else {
      if (y0 < z0) { i1 = 0; j1 = 0; k1 = 1; i2 = 0; j2 = 1; k2 = 1; }
      else if (x0 < z0) { i1 = 0; j1 = 1; k1 = 0; i2 = 0; j2 = 1; k2 = 1; }
      else { i1 = 0; j1 = 1; k1 = 0; i2 = 1; j2 = 1; k2 = 0; }
    }

    const x1 = x0 - i1 + G3, y1 = y0 - j1 + G3, z1 = z0 - k1 + G3;
    const x2 = x0 - i2 + 2 * G3, y2 = y0 - j2 + 2 * G3, z2 = z0 - k2 + 2 * G3;
    const x3 = x0 - 1 + 3 * G3, y3 = y0 - 1 + 3 * G3, z3 = z0 - 1 + 3 * G3;

    const ii = i & 255, jj = j & 255, kk = k & 255;
    let n = 0;
    let t0 = 0.6 - x0 * x0 - y0 * y0 - z0 * z0;
    if (t0 > 0) { const g = permMod12[ii + perm[jj + perm[kk]]] * 3; t0 *= t0; n += t0 * t0 * (GRAD3[g] * x0 + GRAD3[g + 1] * y0 + GRAD3[g + 2] * z0); }
    let t1 = 0.6 - x1 * x1 - y1 * y1 - z1 * z1;
    if (t1 > 0) { const g = permMod12[ii + i1 + perm[jj + j1 + perm[kk + k1]]] * 3; t1 *= t1; n += t1 * t1 * (GRAD3[g] * x1 + GRAD3[g + 1] * y1 + GRAD3[g + 2] * z1); }
    let t2 = 0.6 - x2 * x2 - y2 * y2 - z2 * z2;
    if (t2 > 0) { const g = permMod12[ii + i2 + perm[jj + j2 + perm[kk + k2]]] * 3; t2 *= t2; n += t2 * t2 * (GRAD3[g] * x2 + GRAD3[g + 1] * y2 + GRAD3[g + 2] * z2); }
    let t3 = 0.6 - x3 * x3 - y3 * y3 - z3 * z3;
    if (t3 > 0) { const g = permMod12[ii + 1 + perm[jj + 1 + perm[kk + 1]]] * 3; t3 *= t3; n += t3 * t3 * (GRAD3[g] * x3 + GRAD3[g + 1] * y3 + GRAD3[g + 2] * z3); }
    return 32 * n;
  }

  /**
   * Fractional Brownian motion: octaves of simplex at doubling frequency and
   * decaying amplitude. Normalised so the result stays in ~[-1, 1] regardless of
   * octave count, which matters because callers map it straight onto colour ramps.
   */
  function fbm2(x, y, { octaves = 5, lacunarity = 2.0, gain = 0.5, frequency = 1 } = {}) {
    let amp = 1, freq = frequency, sum = 0, norm = 0;
    for (let o = 0; o < octaves; o++) {
      sum += amp * noise2(x * freq, y * freq);
      norm += amp;
      amp *= gain;
      freq *= lacunarity;
    }
    return sum / norm;
  }

  function fbm3(x, y, z, { octaves = 5, lacunarity = 2.0, gain = 0.5, frequency = 1 } = {}) {
    let amp = 1, freq = frequency, sum = 0, norm = 0;
    for (let o = 0; o < octaves; o++) {
      sum += amp * noise3(x * freq, y * freq, z * freq);
      norm += amp;
      amp *= gain;
      freq *= lacunarity;
    }
    return sum / norm;
  }

  /**
   * Ridged multifractal: 1 - |noise|, squared and weighted by the previous octave.
   * Produces creases and veins rather than clouds - the difference between a sky
   * and a mountain range, or in painting terms between a wash and a crackle glaze.
   */
  function ridged2(x, y, { octaves = 5, lacunarity = 2.0, gain = 0.5, frequency = 1, offset = 1.0 } = {}) {
    let amp = 0.5, freq = frequency, sum = 0, norm = 0, prev = 1;
    for (let o = 0; o < octaves; o++) {
      let n = offset - Math.abs(noise2(x * freq, y * freq));
      n *= n;
      n *= prev;
      prev = Math.min(1, Math.max(0, n));
      sum += amp * n;
      norm += amp;
      amp *= gain;
      freq *= lacunarity;
    }
    return (sum / norm) * 2 - 1;
  }

  /**
   * Domain warping: sample the field at a position that has itself been displaced
   * by another noise field. This is the cheapest trick for making noise stop looking
   * like noise and start looking like weather, marble, smoke or ink in water.
   */
  function warp2(x, y, { strength = 1, octaves = 5, frequency = 1, warpFrequency = 0.5 } = {}) {
    const qx = fbm2(x * warpFrequency, y * warpFrequency, { octaves: 3, frequency: 1 });
    const qy = fbm2(x * warpFrequency + 5.2, y * warpFrequency + 1.3, { octaves: 3, frequency: 1 });
    return fbm2(x + strength * qx, y + strength * qy, { octaves, frequency });
  }

  /**
   * Curl of a 2D scalar potential psi -> the divergence-free field (dpsi/dy, -dpsi/dx).
   *
   * Divergence-free is the whole point: particles advected through it never bunch
   * into blobs or drain into sinks, so ink strokes hold the same width along their
   * entire length. This is what makes flow-field paintings read as fluid rather
   * than as scattered hair.
   *
   * Returns the RAW vector plus its length. Do NOT normalise inside this function:
   * scaling a divergence-free field by a spatially varying factor (which is what
   * dividing by |F| does) reintroduces divergence and brings the blobbing back.
   * Callers who want constant-speed advection should divide by `len` at the point
   * of use and accept that tradeoff knowingly; callers who want the fluid look
   * should advect by the raw vector and let speed vary.
   */
  function curl2(x, y, { epsilon = 0.001, octaves = 4, frequency = 1 } = {}) {
    const n1 = fbm2(x, y + epsilon, { octaves, frequency });
    const n2 = fbm2(x, y - epsilon, { octaves, frequency });
    const n3 = fbm2(x + epsilon, y, { octaves, frequency });
    const n4 = fbm2(x - epsilon, y, { octaves, frequency });
    const fx = (n1 - n2) / (2 * epsilon);
    const fy = -(n3 - n4) / (2 * epsilon);
    return { x: fx, y: fy, len: Math.hypot(fx, fy) };
  }

  /** Convenience: the curl direction as a unit vector, for constant-speed advection. */
  function curlDir2(x, y, opts) {
    const c = curl2(x, y, opts);
    const l = c.len || 1;
    return { x: c.x / l, y: c.y / l };
  }

  /**
   * Worley / cellular noise via a 3x3 neighbourhood search over a jittered grid.
   * Returns distances to the nearest two feature points; f2 - f1 gives cell walls,
   * which is how you draw craquelure, dried mud, stained glass or leaf venation.
   */
  const featureCache = new Map();
  function featurePoint(cx, cy) {
    const key = (Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663)) >>> 0;
    let pt = featureCache.get(key);
    if (pt === undefined) {
      const h = (Math.imul(cx, 0x27d4eb2d) ^ Math.imul(cy, 0x165667b1) ^ perm[(cx + cy) & 511]) >>> 0;
      pt = [(h & 0xffff) / 0xffff, ((h >>> 16) & 0xffff) / 0xffff];
      if (featureCache.size < (1 << 18)) featureCache.set(key, pt);
    }
    return pt;
  }
  function worley2(x, y) {
    const ix = Math.floor(x), iy = Math.floor(y);
    let f1 = Infinity, f2 = Infinity;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const cx = ix + dx, cy = iy + dy;
        const fp = featurePoint(cx, cy);
        const px = cx + fp[0], py = cy + fp[1];
        const d = Math.hypot(px - x, py - y);
        if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) { f2 = d; }
      }
    }
    return { f1, f2, edge: f2 - f1 };
  }

  return { noise2, noise3, fbm2, fbm3, ridged2, warp2, curl2, curlDir2, worley2 };
}
