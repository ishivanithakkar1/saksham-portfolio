/**
 * Geometry helpers for composition: point distributions, smooth curves and
 * classical proportion.
 *
 * The single most useful thing in here is Poisson-disc sampling. Scattering
 * marks with plain random() produces clumps and voids, which the eye reads
 * instantly as "random" rather than "composed". Blue-noise distributions look
 * deliberate, and every series that scatters anything should use one.
 */

/** Linear interpolation. */
export const lerp = (a, b, t) => a + (b - a) * t;

/** Hermite smoothstep on [0,1]. */
export const smoothstep = (t) => { const x = t < 0 ? 0 : t > 1 ? 1 : t; return x * x * (3 - 2 * x); };

/** Ken Perlin's quintic curve - zero first AND second derivative at the ends. */
export const smootherstep = (t) => { const x = t < 0 ? 0 : t > 1 ? 1 : t; return x * x * x * (x * (x * 6 - 15) + 10); };

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** Map v from [a,b] to [c,d] without clamping. */
export const remap = (v, a, b, c, d) => c + ((v - a) / (b - a)) * (d - c);

/** The golden ratio, and the reciprocal used for classical divisions of a canvas. */
export const PHI = (1 + Math.sqrt(5)) / 2;
export const INV_PHI = 1 / PHI;

/**
 * Rule-of-thirds and golden-section division points along a span.
 * Series use these to place a horizon or a focal mass somewhere the eye expects
 * to find it, rather than dead centre.
 */
export function divisions(length, kind = 'golden') {
  if (kind === 'thirds') return [length / 3, (2 * length) / 3];
  if (kind === 'golden') return [length * INV_PHI, length * (1 - INV_PHI)];
  if (kind === 'half') return [length / 2];
  throw new Error(`Unknown division "${kind}"`);
}

/**
 * Poisson-disc sampling by Bridson's algorithm - O(n) blue noise.
 *
 * Produces points no closer together than `radius`, filling the space evenly
 * without the clumping of uniform random sampling. The background grid makes the
 * neighbour test constant-time: cells are radius/sqrt(2) across, so each holds at
 * most one point and only a 5x5 neighbourhood needs checking.
 */
export function poissonDisc(width, height, radius, rng, { k = 30, maxPoints = Infinity } = {}) {
  if (!(radius > 0)) throw new Error('poissonDisc needs a positive radius');
  const cell = radius / Math.SQRT2;
  const cols = Math.ceil(width / cell);
  const rows = Math.ceil(height / cell);
  const grid = new Int32Array(cols * rows).fill(-1);
  const points = [];
  const active = [];

  const gridIndex = (x, y) => Math.floor(y / cell) * cols + Math.floor(x / cell);

  const fits = (x, y) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return false;
    const gx = Math.floor(x / cell), gy = Math.floor(y / cell);
    const x0 = Math.max(0, gx - 2), x1 = Math.min(cols - 1, gx + 2);
    const y0 = Math.max(0, gy - 2), y1 = Math.min(rows - 1, gy + 2);
    for (let yy = y0; yy <= y1; yy++) {
      for (let xx = x0; xx <= x1; xx++) {
        const idx = grid[yy * cols + xx];
        if (idx === -1) continue;
        const p = points[idx];
        if ((p.x - x) ** 2 + (p.y - y) ** 2 < radius * radius) return false;
      }
    }
    return true;
  };

  const first = { x: rng() * width, y: rng() * height };
  points.push(first);
  grid[gridIndex(first.x, first.y)] = 0;
  active.push(0);

  while (active.length > 0 && points.length < maxPoints) {
    const ai = Math.floor(rng() * active.length);
    const origin = points[active[ai]];
    let placed = false;
    for (let i = 0; i < k; i++) {
      const angle = rng() * Math.PI * 2;
      // Uniform in the annulus [r, 2r): sqrt keeps the area density even.
      const dist = radius * Math.sqrt(1 + 3 * rng());
      const x = origin.x + Math.cos(angle) * dist;
      const y = origin.y + Math.sin(angle) * dist;
      if (fits(x, y)) {
        points.push({ x, y });
        grid[gridIndex(x, y)] = points.length - 1;
        active.push(points.length - 1);
        placed = true;
        break;
      }
    }
    if (!placed) active.splice(ai, 1);
  }
  return points;
}

/**
 * Catmull-Rom spline through a set of control points, resampled to `steps`
 * segments. Passes exactly through every control point, which is what you want
 * for a hand-drawn-looking path; a B-spline would only approach them.
 *
 * `tension` 0.5 is the standard centripetal-ish variant. Endpoints are handled by
 * reflecting the first and last segments so the curve starts and ends cleanly
 * rather than shooting off.
 */
export function catmullRom(points, steps = 8, tension = 0.5) {
  if (points.length < 2) return points.slice();
  const pts = points.slice();
  // Phantom endpoints by reflection.
  const first = { x: 2 * pts[0].x - pts[1].x, y: 2 * pts[0].y - pts[1].y };
  const lastI = pts.length - 1;
  const last = { x: 2 * pts[lastI].x - pts[lastI - 1].x, y: 2 * pts[lastI].y - pts[lastI - 1].y };
  const p = [first, ...pts, last];

  const out = [];
  for (let i = 1; i < p.length - 2; i++) {
    const p0 = p[i - 1], p1 = p[i], p2 = p[i + 1], p3 = p[i + 2];
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const t2 = t * t, t3 = t2 * t;
      const m1x = tension * (p2.x - p0.x), m1y = tension * (p2.y - p0.y);
      const m2x = tension * (p3.x - p1.x), m2y = tension * (p3.y - p1.y);
      const h00 = 2 * t3 - 3 * t2 + 1;
      const h10 = t3 - 2 * t2 + t;
      const h01 = -2 * t3 + 3 * t2;
      const h11 = t3 - t2;
      out.push({
        x: h00 * p1.x + h10 * m1x + h01 * p2.x + h11 * m2x,
        y: h00 * p1.y + h10 * m1y + h01 * p2.y + h11 * m2y,
      });
    }
  }
  out.push(pts[lastI]);
  return out;
}

/** Total arc length of a polyline. */
export function pathLength(points) {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  return total;
}

/**
 * Resample a polyline to evenly spaced points. Needed because a curve produced by
 * uniform steps in parameter space is NOT uniform in arc length - dabs bunch up
 * on the tight corners and spread out on the straights, which shows as uneven
 * density along a stroke.
 */
export function resamplePath(points, spacing) {
  if (points.length < 2 || !(spacing > 0)) return points.slice();
  const out = [points[0]];
  let carry = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const seg = Math.hypot(b.x - a.x, b.y - a.y);
    if (seg === 0) continue;
    let d = spacing - carry;
    while (d <= seg) {
      const t = d / seg;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      d += spacing;
    }
    carry = seg - (d - spacing);
  }
  const last = points[points.length - 1];
  const tail = out[out.length - 1];
  if (Math.hypot(last.x - tail.x, last.y - tail.y) > spacing * 0.25) out.push(last);
  return out;
}

/** Signed area of a polygon; positive for counter-clockwise winding. */
export function polygonArea(points) {
  let a = 0;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    a += (points[j].x + points[i].x) * (points[j].y - points[i].y);
  }
  return a / 2;
}

/** Even-odd point-in-polygon test. */
export function pointInPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Recursively subdivide a rectangle, in the manner of a De Stijl composition or
 * a contact sheet. Returns leaf rectangles. `bias` pushes splits toward the
 * golden section rather than the middle, which stops the result looking like a
 * spreadsheet.
 */
export function subdivide(x, y, w, h, depth, rng, { bias = 0.5, minSize = 8 } = {}) {
  if (depth <= 0 || w < minSize * 2 || h < minSize * 2) return [{ x, y, w, h }];
  const vertical = w > h ? rng() < 0.75 : rng() < 0.25;
  const t = lerp(0.5, rng() < 0.5 ? INV_PHI : 1 - INV_PHI, bias);
  if (vertical) {
    const cut = Math.max(minSize, Math.min(w - minSize, w * t));
    return [
      ...subdivide(x, y, cut, h, depth - 1, rng, { bias, minSize }),
      ...subdivide(x + cut, y, w - cut, h, depth - 1, rng, { bias, minSize }),
    ];
  }
  const cut = Math.max(minSize, Math.min(h - minSize, h * t));
  return [
    ...subdivide(x, y, w, cut, depth - 1, rng, { bias, minSize }),
    ...subdivide(x, y + cut, w, h - cut, depth - 1, rng, { bias, minSize }),
  ];
}
