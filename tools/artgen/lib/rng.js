/**
 * Deterministic pseudo-random number generation.
 *
 * Every artwork in this catalogue must be byte-for-byte reproducible from its seed:
 * a collector's "Tidal Ledger no. 3" has to render identically today and in five years.
 * Math.random() is therefore banned everywhere in the generator.
 */

/** FNV-1a over a UTF-8-ish string -> 32-bit unsigned. Used to turn a title into a seed. */
export function hashString(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * sfc32 - Small Fast Counter. 128 bits of state, passes PractRand, ~2ns/call.
 * Chosen over a bare LCG because fbm/worley draw millions of samples and an LCG's
 * low bits correlate badly enough to produce visible lattice artefacts in the output.
 */
export function makeRng(seed) {
  let s = typeof seed === 'string' ? hashString(seed) : (seed >>> 0);
  // Scramble the single 32-bit seed into four distinct words (splitmix32).
  const next = () => {
    s = (s + 0x9e3779b9) >>> 0;
    let z = s;
    z = Math.imul(z ^ (z >>> 16), 0x21f0aaad);
    z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
    return (z ^ (z >>> 15)) >>> 0;
  };
  let a = next(), b = next(), c = next(), d = next();

  const rand = () => {
    a |= 0; b |= 0; c |= 0; d |= 0;
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };

  // Warm up: discard the first 12 outputs so nearby seeds diverge immediately.
  for (let i = 0; i < 12; i++) rand();

  rand.int = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
  rand.range = (lo, hi) => lo + rand() * (hi - lo);
  /** Box-Muller, cached. Standard normal scaled to (mu, sigma). */
  let spare = null;
  rand.gaussian = (mu = 0, sigma = 1) => {
    if (spare !== null) { const v = spare; spare = null; return mu + sigma * v; }
    let u, v, s2;
    do { u = rand() * 2 - 1; v = rand() * 2 - 1; s2 = u * u + v * v; } while (s2 >= 1 || s2 === 0);
    const mul = Math.sqrt((-2 * Math.log(s2)) / s2);
    spare = v * mul;
    return mu + sigma * u * mul;
  };
  rand.pick = (arr) => arr[Math.floor(rand() * arr.length)];
  rand.shuffle = (arr) => {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };
  rand.bool = (p = 0.5) => rand() < p;
  /** Pick from [{w, ...}] proportionally to w. */
  rand.weighted = (items, weightOf = (x) => x.w) => {
    let total = 0;
    for (const it of items) total += weightOf(it);
    let r = rand() * total;
    for (const it of items) { r -= weightOf(it); if (r <= 0) return it; }
    return items[items.length - 1];
  };
  /** A fresh independent stream, so adding a layer never reshuffles earlier layers. */
  rand.fork = (tag) => makeRng((hashString(String(tag)) ^ next()) >>> 0);

  return rand;
}
