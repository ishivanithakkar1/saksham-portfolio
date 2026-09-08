/**
 * The scale engine.
 *
 * One idea: a centimetre of artwork is a real length, and the site renders it as
 * one. A 30cm etching is genuinely a small thing you lean toward; a 240cm canvas
 * genuinely fills the wall. Works are never normalised into equal thumbnails,
 * because the single most useful thing a buyer cannot get from a photograph is
 * how big the thing actually is.
 *
 * Everything flows from one CSS custom property:
 *
 *     --cm : how many CSS pixels one centimetre of artwork occupies
 *
 * Its default is viewport-relative, so the museum scales with the window while
 * keeping every work in correct proportion TO EVERY OTHER WORK. That relative
 * truth is the part that always holds.
 *
 * Two optional calibrations make it absolutely true as well. Neither is ever a
 * gate, a modal, or shown on first load, and neither is required to buy
 * anything:
 *
 *   WALL CALIBRATION    the visitor says how wide their actual wall is; --cm is
 *                       re-derived so the work is shown at true scale relative
 *                       to that wall, and a "fits my wall" filter unlocks.
 *
 *   SCREEN CALIBRATION  the visitor drags a rectangle to match a bank card
 *                       (ISO/IEC 7810 ID-1, 85.60 x 53.98 mm - the one object
 *                       almost everyone has and whose size is standardised
 *                       worldwide). This yields real device pixels per
 *                       millimetre, which the loupe uses to promise a 1:1 view
 *                       of print detail.
 */

import { load, save } from './store.js';

/** ISO/IEC 7810 ID-1, the bank card format. Millimetres. */
export const ID1_CARD_MM = { width: 85.6, height: 53.98 };

/**
 * The museum default, mirroring the clamp in tokens.css.
 * Keep these in step with `--cm` there; they are used to bound calibration, so a
 * stale copy silently widens or narrows what a visitor is allowed to set.
 */
export const DEFAULT_CM_RANGE = { min: 0.6, preferredVh: 0.24, max: 2.6 };

const STORAGE_KEY = 'calibration';

/**
 * Read the current value of --cm as a number of CSS pixels.
 *
 * getComputedStyle returns the RESOLVED value, so a clamp() expression comes
 * back as the actual pixel figure rather than the expression. That is what makes
 * this safe to use for arithmetic.
 */
export function currentCm(el = document.documentElement) {
  const raw = getComputedStyle(el).getPropertyValue('--cm').trim();
  const n = parseFloat(raw);
  if (Number.isFinite(n) && n > 0) return n;

  // Falling through to here means --cm did not resolve to a length.
  //
  // That was the normal case until tokens.css registered it with @property. An
  // UNREGISTERED custom property is stored as raw text, so this read returned
  // the literal string "clamp(0.6px, 0.24vh, 2.6px)", parseFloat gave NaN, and
  // every caller - the scale bar, wall calibration, the "fits my wall" filter -
  // quietly used a fabricated number instead of the one the page was actually
  // laid out with.
  //
  // The registration fixes it. This path remains for a browser without
  // @property support, and it MEASURES rather than guesses: a probe element
  // sized to exactly 100cm reports back what the cascade really resolved,
  // whatever the expression happens to be.
  return measureCm(el);
}

/**
 * Measure the used value of --cm by laying out a 100cm element and reading it
 * back. Off-screen, zero-height, removed immediately; costs one forced layout
 * and is only reached on browsers that cannot resolve the property directly.
 */
function measureCm(el) {
  try {
    const probe = document.createElement('div');
    probe.style.cssText =
      'position:absolute;visibility:hidden;pointer-events:none;' +
      'inline-size:calc(var(--cm) * 100);block-size:0;inset:0';
    (el === document.documentElement ? document.body : el).append(probe);
    const w = probe.getBoundingClientRect().width;
    probe.remove();
    if (Number.isFinite(w) && w > 0) return w / 100;
  } catch { /* fall through to the last-resort estimate */ }
  // Last resort: the preferred term of the clamp in tokens.css.
  const est = (window.innerHeight || 800) * (DEFAULT_CM_RANGE.preferredVh / 100);
  return Math.min(Math.max(est, DEFAULT_CM_RANGE.min), DEFAULT_CM_RANGE.max);
}

/** Convert a length in artwork centimetres to CSS pixels at the current scale. */
export function cmToPx(cm, el) {
  return cm * currentCm(el);
}

/** Convert CSS pixels back to artwork centimetres. */
export function pxToCm(px, el) {
  const c = currentCm(el);
  return c > 0 ? px / c : 0;
}

/**
 * Load the visitor's stored calibration.
 * Returns `{ wallCm, pxPerMm }`, either of which may be null.
 */
export function loadCalibration() {
  const c = load(STORAGE_KEY, null);
  if (!c || typeof c !== 'object') return { wallCm: null, pxPerMm: null };
  return {
    wallCm: isPlausibleWall(c.wallCm) ? c.wallCm : null,
    pxPerMm: isPlausiblePxPerMm(c.pxPerMm) ? c.pxPerMm : null,
  };
}

/**
 * Sanity bounds. A stored value outside them is treated as absent rather than
 * trusted: persisted data can be edited by hand, and a --cm of 400 would render
 * a single work several kilometres tall and lock the browser up.
 */
function isPlausibleWall(v) { return Number.isFinite(v) && v >= 60 && v <= 2000; }
function isPlausiblePxPerMm(v) { return Number.isFinite(v) && v >= 1 && v <= 40; }

export function saveCalibration(patch) {
  const next = { ...loadCalibration(), ...patch };
  save(STORAGE_KEY, next);
  return next;
}

export function clearCalibration(el = document.documentElement) {
  save(STORAGE_KEY, { wallCm: null, pxPerMm: null });
  el.style.removeProperty('--cm');
  el.removeAttribute('data-calibrated');
  return { wallCm: null, pxPerMm: null };
}

/**
 * Apply a wall calibration.
 *
 * The visitor's wall is mapped onto the width actually available for hanging -
 * the viewport minus both gutters - so that a work occupying half their wall
 * occupies half the visible wall on screen.
 *
 * The result is clamped. Someone who mistypes 20cm instead of 200cm should get a
 * slightly-too-large museum, not a work so vast the page cannot be scrolled to
 * the end of it.
 */
export function applyWallCalibration(wallCm, el = document.documentElement) {
  if (!isPlausibleWall(wallCm)) {
    throw new Error(`A wall of ${wallCm}cm is outside the supported range (60cm to 20m).`);
  }
  const styles = getComputedStyle(el);
  const gutter = parseFloat(styles.getPropertyValue('--gutter')) || 24;
  const available = Math.max(240, el.clientWidth - gutter * 2);

  const raw = available / wallCm;
  // Keep within an order of magnitude of the museum default, so calibration
  // adjusts the room rather than replacing it.
  const cm = Math.min(Math.max(raw, DEFAULT_CM_RANGE.min * 0.5), DEFAULT_CM_RANGE.max * 4);

  el.style.setProperty('--cm', `${cm.toFixed(4)}px`);
  el.setAttribute('data-calibrated', 'wall');
  saveCalibration({ wallCm });
  return cm;
}

/**
 * Derive device pixels per millimetre from a rectangle the visitor sized against
 * a bank card.
 *
 * `measuredPx` is the on-screen width in CSS pixels. Multiplying by
 * devicePixelRatio is deliberately NOT done: CSS pixels are what everything else
 * on the page is measured in, and the loupe's promise is about what the visitor
 * sees, not about the panel's native grid.
 */
export function calibrateScreen(measuredPx) {
  if (!Number.isFinite(measuredPx) || measuredPx <= 0) {
    throw new Error('The measured width must be a positive number of pixels.');
  }
  const pxPerMm = measuredPx / ID1_CARD_MM.width;
  if (!isPlausiblePxPerMm(pxPerMm)) {
    throw new Error(
      `That gives ${pxPerMm.toFixed(1)} pixels per millimetre, which is outside the plausible range ` +
      `for a screen. Check the rectangle is matched to a bank card and try again.`
    );
  }
  saveCalibration({ pxPerMm });
  return pxPerMm;
}

/** Approximate physical DPI of the display, once calibrated. */
export function screenDpi() {
  const { pxPerMm } = loadCalibration();
  return pxPerMm ? pxPerMm * 25.4 : null;
}

/**
 * Restore any stored calibration. Called once at boot.
 * Silent by design: a visitor returning to a calibrated museum should simply
 * find it the way they left it.
 */
export function restoreCalibration(el = document.documentElement) {
  const c = loadCalibration();
  if (c.wallCm) {
    try { applyWallCalibration(c.wallCm, el); } catch { /* stored value no longer fits */ }
  }
  return c;
}

/**
 * Choose a scale bar that is a round number of centimetres and a sensible length
 * on screen.
 *
 * A bar labelled "37cm" is useless - the whole point is that the viewer reads it
 * instantly and calibrates their sense of the work against it. So the candidates
 * are the round figures a person actually thinks in, and the longest one that
 * fits comfortably wins.
 */
export function chooseScaleBar(availablePx, el) {
  const cm = currentCm(el);
  const candidates = [1, 2, 5, 10, 20, 25, 50, 100, 150, 200, 300, 500];
  const target = availablePx * 0.42;
  let best = candidates[0];
  for (const c of candidates) {
    if (c * cm <= target) best = c;
    else break;
  }
  return {
    cm: best,
    px: best * cm,
    label: best >= 100 ? `${best / 100}m` : `${best}cm`,
  };
}

/**
 * Describe a work's real size in the visitor's preferred unit.
 * Both are always available in the DOM; this picks what to show first.
 */
export function formatDimensions(widthCm, heightCm, unit = 'cm') {
  const round = (n) => (n >= 100 ? Math.round(n) : Math.round(n * 10) / 10);
  if (unit === 'in') {
    const w = round(widthCm / 2.54), h = round(heightCm / 2.54);
    return `${w} × ${h} in`;
  }
  return `${round(widthCm)} × ${round(heightCm)} cm`;
}

/**
 * Human comparison for a work's size, used in the caption beside the scale bar.
 * Abstract centimetres mean little; "about the height of a doorway" lands.
 */
const REFERENCES = [
  { cm: 6, text: 'about the size of a postcard' },
  { cm: 15, text: 'about the size of a paperback' },
  { cm: 30, text: 'about the size of a sheet of A4' },
  { cm: 45, text: 'about the size of a vinyl sleeve' },
  { cm: 75, text: 'about the height of a table' },
  { cm: 120, text: 'about the width of a doorway' },
  { cm: 200, text: 'about the height of a doorway' },
  { cm: 300, text: 'taller than most ceilings' },
];

export function sizeComparison(heightCm) {
  let best = REFERENCES[0];
  for (const r of REFERENCES) {
    if (heightCm >= r.cm * 0.75) best = r;
  }
  return best.text;
}

/**
 * Does a work fit a calibrated wall, allowing for the breathing room a hang
 * actually needs? Galleries leave a generous margin; a work that technically
 * fits edge to edge does not fit.
 */
export function fitsWall(widthCm, heightCm, wallCm, { marginFraction = 0.18 } = {}) {
  if (!isPlausibleWall(wallCm)) return null;
  const usable = wallCm * (1 - marginFraction);
  return {
    fits: widthCm <= usable,
    usableCm: Math.round(usable),
    overflowCm: Math.max(0, Math.round(widthCm - usable)),
  };
}
