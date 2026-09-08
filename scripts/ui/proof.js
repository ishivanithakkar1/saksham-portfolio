/**
 * THE PROOF — the unriggable quality demonstration.
 *
 * Every print shop on the internet claims its files are better. None of them let
 * you check. This does: the same crop of the same file, reduced two ways, side
 * by side, computed on the visitor's own machine while they watch.
 *
 *   LEFT   `ctx.drawImage` at the target size. This is literally the visitor's
 *          own browser doing the reduction — no model of it, the thing itself.
 *   RIGHT  the same crop through scripts/workers/resample.worker.js.
 *
 * The crop starts at the centre of the work and the visitor can drag it
 * anywhere, because a demonstration you cannot move is a demonstration that was
 * chosen for you.
 *
 * ---------------------------------------------------------------------------
 * WHAT THE NUMBERS ARE
 * ---------------------------------------------------------------------------
 *
 * MEAN LINEAR LUMINANCE ERROR is the load-bearing figure, because it needs no
 * reference image at all. Reducing a picture must not change how much light it
 * carries; the source's mean linear luminance is computable exactly, and the
 * only honest result is one that matches it. Averaging sRGB numbers cannot
 * match it — the error is always in the same direction and grows with detail.
 *
 * PSNR is reported as a secondary figure, measured against a two-stage careful
 * reduction standing in for ground truth. It is a weaker claim and is labelled
 * as one.
 *
 * LEFT-PANEL AGREEMENT: the metrics are computed on the engine's own model of
 * the naive path, not on the browser's internal buffer, which the browser will
 * not hand back. So the panel also reports how far the browser's actual output
 * sits from that model, in 8-bit units. If that number is small, the figures
 * describe what you are looking at. It is stated either way.
 *
 * ---------------------------------------------------------------------------
 * API
 * ---------------------------------------------------------------------------
 *
 *   const proof = createProof(mountElement, {
 *     id, image, client, onError,
 *   });
 *   proof.setTarget({ dstW, dstH });   // the real delivered size
 *   proof.setImage(img);
 *   proof.destroy();
 */

import { el, announce, rafThrottle } from '../core/dom.js';
import { withBase } from '../core/router.js';
import {
  resample, resampleNaive, psnr, meanAbsDiff, complexityOf, DECODE_LUT,
} from '../lib/resample.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
let seq = 0;

// ===========================================================================
// The resampling client — worker where possible, main thread where not
// ===========================================================================

/**
 * A promise-shaped client over the worker protocol.
 *
 * Falls back to running the same functions on the main thread when a module
 * worker cannot start (older Firefox, some embedded webviews) or when a job
 * fails inside the worker. The fallback is correct but blocking, and the UI is
 * told so it can say so rather than appearing to hang.
 */
export function createResampleClient() {
  let worker = null;
  let started = false;
  let workerUsable = null;      // null = untested, true/false once known
  let nextId = 1;
  const pending = new Map();

  function start() {
    if (started) return worker;
    started = true;
    try {
      worker = new Worker(withBase('/scripts/workers/resample.worker.js'), { type: 'module' });
      worker.onmessage = (e) => {
        const msg = e.data;
        const job = pending.get(msg.id);
        if (!job) return;
        switch (msg.type) {
          case 'pong': pending.delete(msg.id); job.resolve(msg); break;
          case 'progress': job.onProgress?.(msg.value); break;
          case 'done':
            pending.delete(msg.id);
            job.resolve({
              pixels: new Uint8ClampedArray(msg.pixels),
              width: msg.width, height: msg.height, ms: msg.ms,
            });
            break;
          case 'compared':
            pending.delete(msg.id);
            job.resolve({
              good: new Uint8ClampedArray(msg.good),
              naive: new Uint8ClampedArray(msg.naive),
              width: msg.width, height: msg.height, metrics: msg.metrics,
            });
            break;
          case 'cancelled':
            pending.delete(msg.id);
            job.reject(Object.assign(new Error('cancelled'), { cancelled: true }));
            break;
          case 'error':
          default:
            pending.delete(msg.id);
            job.reject(new Error(msg.message || 'The renderer failed.'));
            break;
        }
      };
      worker.onerror = () => {
        workerUsable = false;
        for (const [, job] of pending) job.reject(new Error('The renderer thread stopped.'));
        pending.clear();
      };
    } catch {
      worker = null;
      workerUsable = false;
    }
    return worker;
  }

  function post(message, transfer, { onProgress, onId } = {}) {
    const w = start();
    if (!w) return Promise.reject(new Error('No worker'));
    const id = nextId++;
    onId?.(id);
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, onProgress });
      try {
        w.postMessage({ ...message, id }, transfer || []);
      } catch (err) {
        pending.delete(id);
        reject(err);
      }
    }).then((r) => { workerUsable = true; return r; });
  }

  /** Confirm the worker actually booted before anything relies on it. */
  async function probe() {
    if (workerUsable !== null) return workerUsable;
    try {
      await Promise.race([
        post({ type: 'ping' }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 4000)),
      ]);
      workerUsable = true;
    } catch {
      workerUsable = false;
    }
    return workerUsable;
  }

  // ---- main-thread equivalents ---------------------------------------
  function meanLinearLuminance(buf) {
    let sum = 0, n = 0;
    for (let i = 0; i < buf.length; i += 4) {
      sum += 0.2126 * DECODE_LUT[buf[i]] + 0.7152 * DECODE_LUT[buf[i + 1]] + 0.0722 * DECODE_LUT[buf[i + 2]];
      n++;
    }
    return n ? sum / n : 0;
  }

  function compareLocal({ pixels, srcW, srcH, dstW, dstH, options = {} }) {
    const rgba = pixels instanceof Uint8ClampedArray ? pixels : new Uint8ClampedArray(pixels);
    const fair = { ...options, sharpen: 0, dither: false };
    const good = resample(rgba, srcW, srcH, dstW, dstH, fair);
    const naive = resampleNaive(rgba, srcW, srcH, dstW, dstH);

    const srcMean = meanLinearLuminance(rgba);
    const goodMean = meanLinearLuminance(good);
    const naiveMean = meanLinearLuminance(naive);

    const midW = Math.max(dstW, Math.round(Math.sqrt(srcW * dstW)));
    const midH = Math.max(dstH, Math.round(Math.sqrt(srcH * dstH)));
    const mid = resample(rgba, srcW, srcH, midW, midH, { kernel: 'lanczos3', sharpen: 0, dither: false });
    const reference = resample(mid, midW, midH, dstW, dstH, { kernel: 'lanczos3', sharpen: 0, dither: false });

    const pct = (v) => Math.round(v * 10000) / 100;
    return {
      good, naive, width: dstW, height: dstH,
      metrics: {
        psnrGood: psnr(reference, good),
        psnrNaive: psnr(reference, naive),
        diffGood: meanAbsDiff(reference, good),
        diffNaive: meanAbsDiff(reference, naive),
        complexity: complexityOf(rgba, srcW, srcH),
        sourceLuminance: srcMean,
        goodLuminance: goodMean,
        naiveLuminance: naiveMean,
        goodLuminanceErrorPct: pct(Math.abs(goodMean - srcMean) / (srcMean || 1)),
        naiveLuminanceErrorPct: pct(Math.abs(naiveMean - srcMean) / (srcMean || 1)),
      },
      onMainThread: true,
    };
  }

  return {
    probe,
    /** True once a worker job has actually completed; false once one has failed. */
    usable: () => workerUsable,

    /**
     * Reduce an image. `pixels` is TRANSFERRED when the worker is used, so the
     * caller must not touch its copy afterwards.
     */
    async resample(job) {
      const { onProgress, onId, ...rest } = job;
      if (await probe()) {
        // The buffer is TRANSFERRED, so there is no copy left to retry with.
        // A failure here is surfaced rather than silently redone on the main
        // thread; `workerUsable` is cleared so the next attempt takes the
        // blocking path instead of failing again. Copying a 25-megapixel master
        // defensively would cost 100MB to guard against a case that, once it
        // happens, will happen every time.
        const buf = rest.pixels.buffer ?? rest.pixels;
        try {
          return await post({ type: 'resample', ...rest, pixels: buf }, [buf], { onProgress, onId });
        } catch (err) {
          if (!err.cancelled) workerUsable = false;
          throw err;
        }
      }
      // Blocking fallback. The caller has already warned the visitor; there is
      // no id to cancel because a synchronous loop cannot be interrupted.
      onId?.(null);
      const rgba = rest.pixels instanceof Uint8ClampedArray
        ? rest.pixels : new Uint8ClampedArray(rest.pixels);
      const t0 = performance.now();
      const out = resample(rgba, rest.srcW, rest.srcH, rest.dstW, rest.dstH, {
        ...(rest.options || {}), onProgress,
      });
      return { pixels: out, width: rest.dstW, height: rest.dstH, ms: performance.now() - t0, onMainThread: true };
    },

    async compare(job) {
      if (await probe()) {
        try {
          const copy = new Uint8ClampedArray(job.pixels);   // keep ours for the fallback
          return await post(
            { type: 'compare', srcW: job.srcW, srcH: job.srcH, dstW: job.dstW, dstH: job.dstH, options: job.options, pixels: copy.buffer },
            [copy.buffer]
          );
        } catch {
          workerUsable = false;
        }
      }
      return compareLocal(job);
    },

    cancel(id) { if (worker) worker.postMessage({ type: 'cancel', id }); },

    /** The id of the job most recently posted — the one a Cancel button means. */
    lastId: () => nextId - 1,

    terminate() {
      for (const [, job] of pending) job.reject(Object.assign(new Error('cancelled'), { cancelled: true }));
      pending.clear();
      worker?.terminate();
      worker = null;
      started = false;
    },
  };
}

// ===========================================================================
// The proof panel
// ===========================================================================

/** The largest source crop we will chew through for a demonstration. */
const MAX_CROP = 1200;
/** The tile the comparison is rendered at, before the crop cap bites. */
const TILE = 360;

export function createProof(mount, options = {}) {
  const id = options.id || `proof-${++seq}`;
  const cfg = {
    image: null,
    client: null,
    dstW: 0,
    dstH: 0,
    ...options,
  };

  const client = cfg.client || createResampleClient();
  const ownsClient = !cfg.client;

  let img = cfg.image;
  let centre = { x: 0.5, y: 0.5 };
  let split = 50;
  let running = false;
  let destroyed = false;
  let token = 0;

  const naiveCanvas = el('canvas', { class: 'proof__canvas proof__canvas--naive' });
  const goodCanvas = el('canvas', { class: 'proof__canvas proof__canvas--good' });

  const divider = el('div', {
    class: 'proof__divider',
    role: 'separator',
    tabindex: '0',
    'aria-orientation': 'vertical',
    'aria-label': 'Comparison divider',
    'aria-valuemin': '0',
    'aria-valuemax': '100',
    'aria-valuenow': '50',
    'aria-valuetext': 'Half your browser, half this renderer',
    'aria-controls': `${id}-stage`,
  });

  const stage = el(
    'div',
    { class: 'proof__stage', id: `${id}-stage` },
    naiveCanvas,
    goodCanvas,
    el('span', { class: 'proof__tag proof__tag--left' }, 'Your browser'),
    el('span', { class: 'proof__tag proof__tag--right' }, 'This renderer'),
    divider
  );

  const navRect = el('span', { class: 'proof__nav-rect', 'aria-hidden': 'true' });
  const navImg = el('span', { class: 'proof__nav-image', 'aria-hidden': 'true' });
  const nav = el(
    'button',
    { type: 'button', class: 'proof__nav', 'aria-label': 'Choose which part of the work to test' },
    navImg, navRect
  );

  const status = el('p', {
    class: 'proof__status label',
    role: 'status',
    'aria-live': 'polite',
  });

  const table = el('div', { class: 'proof__metrics' });
  const explain = el('p', { class: 'proof__explain prose' });
  const method = el('p', { class: 'proof__method label' });

  const root = el(
    'figure',
    { class: 'proof', id },
    el('div', { class: 'proof__frame' }, stage, nav),
    el('figcaption', { class: 'proof__caption' }, status, table, explain, method)
  );

  mount.append(root);

  setSplit(50);

  // ---------------------------------------------------------------------
  // Divider
  // ---------------------------------------------------------------------
  function setSplit(pct) {
    split = clamp(pct, 0, 100);
    stage.style.setProperty('--split', `${split}%`);
    divider.setAttribute('aria-valuenow', String(Math.round(split)));
    divider.setAttribute(
      'aria-valuetext',
      split <= 1 ? 'All of this renderer'
        : split >= 99 ? 'All your browser'
          : `${Math.round(split)} per cent your browser on the left, the rest this renderer on the right`
    );
  }

  const dragSplit = rafThrottle((clientX) => {
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0) return;
    setSplit(((clientX - rect.left) / rect.width) * 100);
  });

  let dividerDragging = false;
  function onDividerDown(e) {
    dividerDragging = true;
    try { stage.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    divider.focus({ preventScroll: true });
    dragSplit(e.clientX);
    e.preventDefault();
  }
  function onDividerMove(e) { if (dividerDragging) dragSplit(e.clientX); }
  function onDividerUp(e) {
    if (!dividerDragging) return;
    dividerDragging = false;
    try { stage.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
  }
  function onDividerKey(e) {
    const step = e.shiftKey ? 10 : 2;
    let handled = true;
    switch (e.key) {
      case 'ArrowLeft': case 'ArrowDown': setSplit(split - step); break;
      case 'ArrowRight': case 'ArrowUp': setSplit(split + step); break;
      case 'PageDown': setSplit(split - 20); break;
      case 'PageUp': setSplit(split + 20); break;
      case 'Home': setSplit(0); break;
      case 'End': setSplit(100); break;
      default: handled = false;
    }
    if (handled) e.preventDefault();
  }

  stage.addEventListener('pointerdown', onDividerDown);
  stage.addEventListener('pointermove', onDividerMove);
  stage.addEventListener('pointerup', onDividerUp);
  stage.addEventListener('pointercancel', onDividerUp);
  divider.addEventListener('keydown', onDividerKey);

  // ---------------------------------------------------------------------
  // Crop selection
  // ---------------------------------------------------------------------
  function onNavClick(e) {
    if (!img) return;
    const rect = nav.getBoundingClientRect();
    centre.x = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    centre.y = clamp((e.clientY - rect.top) / rect.height, 0, 1);
    run();
  }
  nav.addEventListener('click', onNavClick);

  // ---------------------------------------------------------------------
  // The comparison
  // ---------------------------------------------------------------------
  function plan() {
    if (!img || !cfg.dstW || !cfg.dstH) return null;
    const ratio = img.naturalWidth / cfg.dstW;
    if (!(ratio > 1.02)) return null;      // nothing is being reduced

    let cropPx = Math.min(TILE * ratio, MAX_CROP, img.naturalWidth, img.naturalHeight);
    let tile = Math.max(48, Math.round(cropPx / ratio));
    cropPx = Math.round(tile * ratio);
    cropPx = Math.min(cropPx, img.naturalWidth, img.naturalHeight);
    tile = Math.max(24, Math.round(cropPx / ratio));

    const sx = Math.round(clamp(centre.x * img.naturalWidth - cropPx / 2, 0, img.naturalWidth - cropPx));
    const sy = Math.round(clamp(centre.y * img.naturalHeight - cropPx / 2, 0, img.naturalHeight - cropPx));
    return { ratio, cropPx, tile, sx, sy };
  }

  function paintFrom(canvas, buf, w, h) {
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    const data = ctx.createImageData(w, h);
    data.data.set(buf.subarray(0, w * h * 4));
    ctx.putImageData(data, 0, 0);
  }

  async function run() {
    if (destroyed || running) return;
    const p = plan();
    if (!p) {
      root.dataset.state = 'idle';
      status.textContent = img
        ? 'At this size nothing is being reduced, so there is nothing to compare. Choose a smaller file to see the difference.'
        : 'No image file for this work yet, so the comparison cannot be computed here.';
      table.replaceChildren();
      explain.textContent = '';
      method.textContent = '';
      return;
    }

    running = true;
    const mine = ++token;
    root.dataset.state = 'working';
    status.textContent = `Reducing a ${p.cropPx} × ${p.cropPx} pixel crop to ${p.tile} × ${p.tile}, both ways, on this machine…`;

    try {
      // -- source pixels for the crop, at native resolution -------------
      const src = document.createElement('canvas');
      src.width = p.cropPx;
      src.height = p.cropPx;
      const sctx = src.getContext('2d', { willReadFrequently: true });
      sctx.imageSmoothingEnabled = false;
      sctx.drawImage(img, p.sx, p.sy, p.cropPx, p.cropPx, 0, 0, p.cropPx, p.cropPx);
      const srcData = sctx.getImageData(0, 0, p.cropPx, p.cropPx);

      // -- LEFT: the browser's own reduction ----------------------------
      naiveCanvas.width = p.tile;
      naiveCanvas.height = p.tile;
      const nctx = naiveCanvas.getContext('2d', { willReadFrequently: true });
      // Deliberately unconfigured. `imageSmoothingEnabled` defaults to true and
      // `imageSmoothingQuality` to "low"; touching either would be tuning the
      // opponent, and the panel is only worth anything if this is the browser's
      // own unassisted path.
      nctx.drawImage(img, p.sx, p.sy, p.cropPx, p.cropPx, 0, 0, p.tile, p.tile);
      const browserPixels = nctx.getImageData(0, 0, p.tile, p.tile).data;

      // -- RIGHT: the same crop through the engine ----------------------
      const result = await client.compare({
        pixels: srcData.data,
        srcW: p.cropPx, srcH: p.cropPx,
        dstW: p.tile, dstH: p.tile,
      });
      if (destroyed || mine !== token) { running = false; return; }

      paintFrom(goodCanvas, result.good, result.width, result.height);

      // How closely does the browser's own output match the modelled naive
      // path the numbers describe?
      const agreement = meanAbsDiff(browserPixels, result.naive);

      showMetrics(result.metrics, agreement, p, result.onMainThread);
      cfg.onMetrics?.(result.metrics);
      root.dataset.state = 'done';
      status.textContent = `Computed on this machine, just now, from ${img.src.split('/').pop()}.`;
      announce('Quality comparison ready.');
    } catch (err) {
      if (destroyed || mine !== token) { running = false; return; }
      root.dataset.state = 'error';
      status.textContent = `The comparison could not be computed: ${err.message}`;
      cfg.onError?.(err);
    } finally {
      running = false;
    }
  }

  function metricRow(label, left, right, note) {
    return el(
      'div',
      { class: 'proof__row' },
      el('span', { class: 'proof__row-label' }, label),
      el('span', { class: 'proof__row-left num' }, left),
      el('span', { class: 'proof__row-right num' }, right),
      note ? el('span', { class: 'proof__row-note' }, note) : null
    );
  }

  function showMetrics(m, agreement, p, onMainThread) {
    const dB = (v) => (Number.isFinite(v) ? `${v.toFixed(1)} dB` : '—');
    const pctText = (v) => (Number.isFinite(v) ? `${v.toFixed(2)}%` : '—');

    table.replaceChildren(
      el(
        'div',
        { class: 'proof__row proof__row--head' },
        el('span', { class: 'proof__row-label' }, 'Measured'),
        el('span', { class: 'proof__row-left' }, 'Your browser'),
        el('span', { class: 'proof__row-right' }, 'This renderer')
      ),
      metricRow(
        'Light lost or gained',
        pctText(m.naiveLuminanceErrorPct),
        pctText(m.goodLuminanceErrorPct),
        'Mean linear luminance against the source. Needs no reference image; zero is the only correct answer.'
      ),
      metricRow(
        'PSNR',
        dB(m.psnrNaive),
        dB(m.psnrGood),
        'Against a two-stage careful reduction standing in for ground truth. Higher is closer.'
      ),
      metricRow(
        'Mean difference',
        Number.isFinite(m.diffNaive) ? `${m.diffNaive.toFixed(2)}/255` : '—',
        Number.isFinite(m.diffGood) ? `${m.diffGood.toFixed(2)}/255` : '—',
        'Average per-channel distance from that same reference.'
      )
    );

    explain.textContent =
      'They differ because the right half decodes sRGB into linear light before it averages anything and ' +
      're-encodes afterwards, and widens its filter in step with the reduction so that every source pixel ' +
      'is read — while the left half averages sRGB numbers through a fixed two-pixel window and never ' +
      'looks at the rest.';

    const bits = [
      `${p.cropPx} × ${p.cropPx} source pixels reduced ${p.ratio.toFixed(1)}× to ${p.tile} × ${p.tile}`,
      `left panel agrees with the modelled naive path to ${agreement.toFixed(2)} of 255`,
      `image detail ${m.complexity.toFixed(2)}`,
    ];
    if (onMainThread) bits.push('computed on the main thread — the background renderer was unavailable');
    method.textContent = `${bits.join(' · ')}. Drag the divider, or the thumbnail, and check anywhere you like.`;
  }

  const scheduleRun = (() => {
    let t = null;
    const f = () => { clearTimeout(t); t = setTimeout(run, 260); };
    f.cancel = () => clearTimeout(t);
    return f;
  })();

  function applyImage(next) {
    img = next;
    if (img) {
      navImg.style.backgroundImage = `url("${img.src.replace(/"/g, '%22')}")`;
      nav.hidden = false;
    } else {
      nav.hidden = true;
    }
  }
  applyImage(img);

  if (img) scheduleRun();
  else {
    root.dataset.state = 'idle';
    status.textContent = 'No image file for this work yet, so the comparison cannot be computed here.';
  }

  return {
    element: root,
    setImage(next) { applyImage(next); scheduleRun(); },
    setTarget({ dstW, dstH }) {
      if (dstW === cfg.dstW && dstH === cfg.dstH) return;
      cfg.dstW = dstW;
      cfg.dstH = dstH;
      scheduleRun();
    },
    run: () => run(),
    client,
    destroy() {
      destroyed = true;
      scheduleRun.cancel();
      dragSplit.cancel();
      stage.removeEventListener('pointerdown', onDividerDown);
      stage.removeEventListener('pointermove', onDividerMove);
      stage.removeEventListener('pointerup', onDividerUp);
      stage.removeEventListener('pointercancel', onDividerUp);
      divider.removeEventListener('keydown', onDividerKey);
      nav.removeEventListener('click', onNavClick);
      if (ownsClient) client.terminate();
      root.remove();
    },
  };
}
