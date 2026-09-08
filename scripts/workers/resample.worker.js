/**
 * Web Worker wrapper around the resampling engine.
 *
 * Resampling a 25-megapixel master takes seconds of solid arithmetic. On the main
 * thread that is seconds of frozen scrolling, a stuck spinner and an unresponsive
 * cancel button - the exact moment a buyer decides the site is broken. So it runs
 * here instead.
 *
 * PROTOCOL
 *
 *   -> { type: 'resample', id, pixels: ArrayBuffer, srcW, srcH, dstW, dstH, options }
 *      `pixels` is RGBA bytes and is TRANSFERRED, not copied. The sender must not
 *      touch its copy afterwards - it is detached.
 *
 *   <- { type: 'progress', id, value }            0..1
 *   <- { type: 'done', id, pixels, width, height, ms }   pixels transferred back
 *   <- { type: 'error', id, message }
 *
 *   -> { type: 'cancel', id }
 *      Cooperative. The engine checks between passes, so cancellation lands within
 *      a fraction of a second rather than instantly. That is a deliberate trade:
 *      polling a flag inside the innermost pixel loop costs more than the
 *      responsiveness is worth.
 *
 *   -> { type: 'compare', id, pixels, srcW, srcH, dstW, dstH }
 *      Produces BOTH the correct and the naive result plus quality metrics, for
 *      the side-by-side proof shown in the Download Studio.
 *
 *   -> { type: 'ping', id }   <- { type: 'pong', id }
 *      Used to confirm the worker actually started before relying on it.
 */

import {
  resample,
  resampleNaive,
  psnr,
  meanAbsDiff,
  complexityOf,
  DECODE_LUT,
  KERNELS,
} from '../lib/resample.js';

/** Jobs the main thread has asked us to abandon. */
const cancelled = new Set();

/**
 * Cancellation is checked between passes rather than inside them. `resample`
 * reports progress at pass boundaries, so throwing from the progress callback
 * unwinds promptly without putting a branch in the hot loop.
 */
class Cancelled extends Error {
  constructor() { super('cancelled'); this.name = 'Cancelled'; }
}

self.onmessage = (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  switch (msg.type) {
    case 'ping':
      self.postMessage({ type: 'pong', id: msg.id, kernels: Object.keys(KERNELS) });
      break;

    case 'cancel':
      cancelled.add(msg.id);
      break;

    case 'resample':
      handleResample(msg);
      break;

    case 'compare':
      handleCompare(msg);
      break;

    default:
      self.postMessage({ type: 'error', id: msg.id, message: `Unknown message type "${msg.type}"` });
  }
};

function handleResample(msg) {
  const { id, pixels, srcW, srcH, dstW, dstH, options = {} } = msg;
  const started = performance.now();
  try {
    const rgba = new Uint8ClampedArray(pixels);

    let lastReported = -1;
    const onProgress = (value) => {
      if (cancelled.has(id)) throw new Cancelled();
      // Throttle: posting hundreds of messages costs more than it informs, and
      // each one is a structured-clone allocation.
      const step = Math.floor(value * 50);
      if (step !== lastReported) {
        lastReported = step;
        self.postMessage({ type: 'progress', id, value });
      }
    };

    const out = resample(rgba, srcW, srcH, dstW, dstH, { ...options, onProgress });

    if (cancelled.has(id)) { cancelled.delete(id); return; }

    const buf = out.buffer;
    self.postMessage(
      { type: 'done', id, pixels: buf, width: dstW, height: dstH, ms: performance.now() - started },
      [buf]
    );
  } catch (err) {
    cancelled.delete(id);
    if (err instanceof Cancelled) {
      self.postMessage({ type: 'cancelled', id });
      return;
    }
    self.postMessage({ type: 'error', id, message: err && err.message ? err.message : String(err) });
  } finally {
    cancelled.delete(id);
  }
}

/**
 * Render the same reduction twice - once properly, once the way an unassisted
 * canvas would - and measure the gap. This backs the "see the difference" panel,
 * and the claim is only worth making if the measurement is honest.
 *
 * TWO THINGS THIS DELIBERATELY GETS RIGHT, because both are easy to get wrong in
 * a way that flatters the answer we want:
 *
 * 1. SHARPENING IS DISABLED ON BOTH SIDES. The full pipeline applies a small
 *    unsharp mask after a reduction. Comparing a sharpened render against an
 *    unsharpened reference scores the sharpening as error, and the blurrier
 *    naive result then "wins" - the exact opposite of the truth. What is being
 *    demonstrated is resampling quality, so the finishing step is switched off
 *    for both.
 *
 * 2. THE GAMMA CLAIM IS MEASURED WITHOUT A REFERENCE IMAGE AT ALL. PSNR needs a
 *    ground truth, and any ground truth we can synthesise here is open to the
 *    charge of being chosen to suit us. Mean luminance is not: reducing an image
 *    must preserve its average light, and that average is computable exactly
 *    from the source. The naive path darkens it, always, by an amount that
 *    depends only on how much detail the image has. That number is unriggable.
 */
function handleCompare(msg) {
  const { id, pixels, srcW, srcH, dstW, dstH, options = {} } = msg;
  try {
    const rgba = new Uint8ClampedArray(pixels);

    const fair = { ...options, sharpen: 0, dither: false };
    const good = resample(rgba, srcW, srcH, dstW, dstH, fair);
    const naive = resampleNaive(rgba, srcW, srcH, dstW, dstH);

    // The gamma proof. Mean LINEAR luminance of the source, and of each result.
    // A correct reduction preserves it; averaging encoded values does not.
    const meanLinear = (buf) => {
      let sum = 0, n = 0;
      for (let i = 0; i < buf.length; i += 4) {
        sum += 0.2126 * DECODE_LUT[buf[i]] + 0.7152 * DECODE_LUT[buf[i + 1]] + 0.0722 * DECODE_LUT[buf[i + 2]];
        n++;
      }
      return sum / n;
    };
    const srcMean = meanLinear(rgba);
    const goodMean = meanLinear(good);
    const naiveMean = meanLinear(naive);

    // A two-stage careful reduction as a secondary referee. Reducing in two
    // gentler steps accumulates less error than either single-step method.
    // Reported, but the luminance figures above are the load-bearing claim.
    const midW = Math.max(dstW, Math.round(Math.sqrt(srcW * dstW)));
    const midH = Math.max(dstH, Math.round(Math.sqrt(srcH * dstH)));
    const mid = resample(rgba, srcW, srcH, midW, midH, { kernel: 'lanczos3', sharpen: 0, dither: false });
    const reference = resample(mid, midW, midH, dstW, dstH, { kernel: 'lanczos3', sharpen: 0, dither: false });

    const pct = (v) => Math.round(v * 10000) / 100;
    const metrics = {
      psnrGood: psnr(reference, good),
      psnrNaive: psnr(reference, naive),
      diffGood: meanAbsDiff(reference, good),
      diffNaive: meanAbsDiff(reference, naive),
      complexity: complexityOf(rgba, srcW, srcH),
      // The honest, reference-free numbers.
      sourceLuminance: srcMean,
      goodLuminance: goodMean,
      naiveLuminance: naiveMean,
      goodLuminanceErrorPct: pct(Math.abs(goodMean - srcMean) / (srcMean || 1)),
      naiveLuminanceErrorPct: pct(Math.abs(naiveMean - srcMean) / (srcMean || 1)),
    };

    const gb = good.buffer, nb = naive.buffer;
    self.postMessage(
      { type: 'compared', id, good: gb, naive: nb, width: dstW, height: dstH, metrics },
      [gb, nb]
    );
  } catch (err) {
    self.postMessage({ type: 'error', id, message: err && err.message ? err.message : String(err) });
  }
}

self.onerror = (e) => {
  self.postMessage({ type: 'error', id: null, message: `Worker error: ${e.message || e}` });
};
