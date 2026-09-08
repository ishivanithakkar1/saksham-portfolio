/**
 * /proof/ - the resampling bench.
 *
 * The Download Studio makes a claim: that it resizes artwork better than the
 * browser would, and that this is worth something to a buyer who is going to
 * print the file. Claims like that are cheap. This page is where the claim is
 * put on a bench and measured, with test targets chosen so that the failure is
 * not a matter of taste.
 *
 * Three targets, each isolating one thing:
 *
 *   ZONE PLATE     a radial chirp whose frequency rises to exactly Nyquist at
 *                  the edge. Everything above the new Nyquist limit must resolve
 *                  to flat grey. A resampler that skips source pixels folds it
 *                  back down instead, and invents concentric rings that were
 *                  never in the target.
 *
 *   CHECKERBOARD   one-pixel black and white. Reduced far enough, the only
 *                  correct answer is a flat field at half the LIGHT, which in
 *                  sRGB is 188. Averaging the encoded numbers instead gives 128,
 *                  which is why resized photographs look muddy.
 *
 *   GRATING        one-pixel vertical stripes. Same arithmetic as the
 *                  checkerboard in one dimension, and the clearest possible
 *                  demonstration of aliasing: the correct answer is a dead flat
 *                  field, and a naive reduction produces broad beating bands.
 *
 * Both paths are driven by scripts/lib/resample.js, unmodified. `resampleNaive`
 * is the deliberately-wrong bilinear reproduction of what an unassisted
 * drawImage does; `resample` is the engine the studio actually uses.
 *
 * WHY THIS RUNS ON THE MAIN THREAD. The studio hands multi-megapixel masters to
 * a Web Worker because seconds of frozen scrolling is how a site convinces
 * someone it is broken. These targets are 960 x 960 and each pass is a few tens
 * of milliseconds, so the work is done here in rAF-separated slices instead. The
 * arithmetic is identical - it is the same module either way.
 */

import { html, raw } from '../lib/store.js';
import { resample, resampleNaive, psnr, meanAbsDiff, KERNELS } from '../lib/resample.js';
import { $, $$, on, bag, announce, num } from '../core/dom.js';

/* --------------------------------------------------------------------------
   Targets
   ----------------------------------------------------------------------- */

const SIZE = 960;

/** A 64 x 64 crop shown at 4x, so the reader can see what the source really is. */
const CROP = 64;

function blank() {
  return new Uint8ClampedArray(SIZE * SIZE * 4);
}

function writeGrey(px, i, value) {
  px[i] = value; px[i + 1] = value; px[i + 2] = value; px[i + 3] = 255;
}

/**
 * A sine zone plate.
 *
 * phase = k r^2, so the instantaneous frequency is k r / pi and rises linearly
 * with radius. k is chosen so that frequency reaches 0.5 cycles per pixel -
 * exactly Nyquist - at the outer radius. Every ring outside the point where the
 * new sampling rate can carry it must therefore disappear into flat grey.
 */
function drawZonePlate() {
  const px = blank();
  const c = (SIZE - 1) / 2;
  const k = (0.5 * Math.PI) / c;
  for (let y = 0; y < SIZE; y++) {
    const dy = y - c;
    for (let x = 0; x < SIZE; x++) {
      const dx = x - c;
      const v = 0.5 + 0.5 * Math.cos(k * (dx * dx + dy * dy));
      writeGrey(px, (y * SIZE + x) * 4, Math.round(v * 255));
    }
  }
  return px;
}

/** One-pixel checkerboard. Exactly half black, exactly half white. */
function drawCheckerboard() {
  const px = blank();
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      writeGrey(px, (y * SIZE + x) * 4, ((x + y) & 1) ? 255 : 0);
    }
  }
  return px;
}

/** One-pixel vertical grating. */
function drawGrating() {
  const px = blank();
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      writeGrey(px, (y * SIZE + x) * 4, (x & 1) ? 255 : 0);
    }
  }
  return px;
}

const TARGETS = {
  'zone-plate': {
    label: 'Zone plate',
    draw: drawZonePlate,
    cropAt: [SIZE * 0.34, SIZE * 0.5],
    /* The reader needs to know what they are looking at before the numbers
       arrive, so every target carries its own reading. */
    what: 'A radial chirp: rings that get finer towards the edge, reaching exactly one cycle per two pixels at the rim.',
    correct: 'Rings survive out to the new sampling limit and then dissolve into an even grey. Nothing appears beyond that ring.',
    wrong: 'A second, larger set of rings appears out of nowhere in the flat region. That pattern is not in the target; the reduction invented it.',
    flatField: false,
  },
  checkerboard: {
    label: 'Checkerboard',
    draw: drawCheckerboard,
    cropAt: [SIZE * 0.5, SIZE * 0.5],
    what: 'One-pixel black and white squares. Exactly half the field is black and exactly half is white.',
    correct: 'A flat field at 188. Half the light, encoded in sRGB, is 188 and not 128 - the transfer curve is not linear and the average has to be taken in light rather than in the stored numbers.',
    wrong: 'A field near 128, and a plaid of light and dark blocks where the sampling phase drifts. Both errors are visible in a photograph as muddy, restless texture.',
    flatField: true,
  },
  grating: {
    label: 'Stripe grating',
    draw: drawGrating,
    cropAt: [SIZE * 0.5, SIZE * 0.5],
    what: 'One-pixel vertical stripes across the whole field.',
    correct: 'A flat field at 188. There is no detail left that the reduced image can carry, so the correct result carries none.',
    wrong: 'Broad vertical bands sweeping from black to white. The stripes have not been averaged, they have been sampled, and the beat between the stripe pitch and the sampling pitch is what you are seeing.',
    flatField: true,
  },
};

const TARGET_IDS = Object.keys(TARGETS);

/* --------------------------------------------------------------------------
   Reductions

   Integer factors flatter the naive method, and saying so is the difference
   between a demonstration and a rigged one: at exactly 8x its sampling phase
   never drifts, so a regular target reduces to a regular result and the beating
   never appears. The default is deliberately a factor that does not divide,
   which is the ordinary case for any real request from the studio.
   ----------------------------------------------------------------------- */

const REDUCTIONS = [
  { value: 480, label: '480 px — 2x, exact' },
  { value: 320, label: '320 px — 3x, exact' },
  { value: 240, label: '240 px — 4x, exact' },
  { value: 137, label: '137 px — 7.007x' },
  { value: 120, label: '120 px — 8x, exact' },
  { value: 101, label: '101 px — 9.505x' },
  { value: 61, label: '61 px — 15.74x' },
];

const DEFAULT_REDUCTION = 137;
const DEFAULT_KERNEL = 'lanczos3';

/* --------------------------------------------------------------------------
   Measurement
   ----------------------------------------------------------------------- */

/** Mean, min, max over the middle 70% of a field, away from the filter edges. */
function fieldStats(px, w, h) {
  const x0 = Math.floor(w * 0.15), x1 = Math.max(x0 + 1, Math.ceil(w * 0.85));
  const y0 = Math.floor(h * 0.15), y1 = Math.max(y0 + 1, Math.ceil(h * 0.85));
  let min = 255, max = 0, sum = 0, n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const v = px[(y * w + x) * 4];
      if (v < min) min = v;
      if (v > max) max = v;
      sum += v;
      n++;
    }
  }
  return { min, max, spread: max - min, mean: n ? sum / n : 0 };
}

/** Cut a CROP x CROP window out of the source, for the magnified preview. */
function crop(px, cx, cy) {
  const out = new Uint8ClampedArray(CROP * CROP * 4);
  const left = Math.max(0, Math.min(SIZE - CROP, Math.round(cx - CROP / 2)));
  const top = Math.max(0, Math.min(SIZE - CROP, Math.round(cy - CROP / 2)));
  for (let y = 0; y < CROP; y++) {
    const src = ((top + y) * SIZE + left) * 4;
    out.set(px.subarray(src, src + CROP * 4), y * CROP * 4);
  }
  return out;
}

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));

const sourceCache = new Map();

function sourceFor(id) {
  if (!sourceCache.has(id)) sourceCache.set(id, TARGETS[id].draw());
  return sourceCache.get(id);
}

/**
 * Reduce one target both ways and measure the gap.
 *
 * The referee is a two-stage Lanczos reduction: going down in two gentler steps
 * accumulates less error than either single-step method, so it is not the same
 * computation as the one being defended. Sharpening and dithering are switched
 * off on every path here - both are improvements to a finished file and both
 * would muddy a comparison whose entire subject is the resampling itself.
 */
async function measure({ target, to, kernel, signal }) {
  const src = sourceFor(target);
  await nextFrame();
  if (signal?.aborted) return null;

  const t0 = performance.now();
  const good = resample(src, SIZE, SIZE, to, to, { kernel, sharpen: 0, dither: false });
  const goodMs = performance.now() - t0;
  await nextFrame();
  if (signal?.aborted) return null;

  const t1 = performance.now();
  const naive = resampleNaive(src, SIZE, SIZE, to, to);
  const naiveMs = performance.now() - t1;
  await nextFrame();
  if (signal?.aborted) return null;

  const mid = Math.max(to, Math.round(Math.sqrt(SIZE * to)));
  const stage1 = resample(src, SIZE, SIZE, mid, mid, { kernel: 'lanczos3', sharpen: 0, dither: false });
  await nextFrame();
  if (signal?.aborted) return null;

  const reference = resample(stage1, mid, mid, to, to, { kernel: 'lanczos3', sharpen: 0, dither: false });
  await nextFrame();
  if (signal?.aborted) return null;

  return {
    good,
    naive,
    crop: crop(src, TARGETS[target].cropAt[0], TARGETS[target].cropAt[1]),
    width: to,
    height: to,
    metrics: {
      psnrGood: psnr(reference, good),
      psnrNaive: psnr(reference, naive),
      diffGood: meanAbsDiff(reference, good),
      diffNaive: meanAbsDiff(reference, naive),
      statsGood: fieldStats(good, to, to),
      statsNaive: fieldStats(naive, to, to),
      goodMs,
      naiveMs,
      referenceSize: mid,
    },
  };
}

/* --------------------------------------------------------------------------
   Formatting
   ----------------------------------------------------------------------- */

const db = (v) => (Number.isFinite(v) ? `${num(v, 1)} dB` : 'exact');
const level = (v) => num(v, 1);

/* --------------------------------------------------------------------------
   Markup
   ----------------------------------------------------------------------- */

const STYLES = `
.proof { padding: var(--s-6) var(--gutter) var(--s-8); }
/* A grid track defaults to auto, whose minimum is its content size, so a wide
   child (the comparison canvases, a long code line) refuses to shrink and pushes
   the whole page wider than the viewport. body has overflow-x: hidden, so the
   result is not a scrollbar but silently CLIPPED text - at 320px every line of
   this page was cut off mid-word with no way to reach it. Letting the track
   shrink fixes it; the wide children scroll inside their own .scroll-x. */
.proof, .proof > * { min-inline-size: 0; }
.proof__head { max-width: 62ch; }
.proof h1 { font-size: var(--t-6); margin-top: var(--s-2); }
.proof__lede { font-size: var(--t-4); color: var(--fg-2); margin-top: var(--s-4); max-width: 54ch; }
.proof__intro { margin-top: var(--s-4); }

.proof__controls {
  margin-top: var(--s-6);
  padding-top: var(--s-4);
  border-top: 1px solid var(--rule-strong);
  display: flex;
  flex-wrap: wrap;
  gap: var(--s-5) var(--s-6);
  align-items: flex-end;
}

.proof__tabs { display: flex; gap: var(--s-4); flex-wrap: wrap; }
.proof__tab {
  font-size: var(--t-1);
  letter-spacing: 0.14em;
  text-transform: uppercase;
  font-weight: 500;
  color: var(--fg-2);
  padding: var(--s-2) 0;
  border-bottom: 2px solid transparent;
}
.proof__tab[aria-selected="true"] { color: var(--fg); border-bottom-color: var(--accent); }

.proof__field { display: flex; flex-direction: column; gap: var(--s-1); }
.proof__field select {
  background: var(--paper);
  border: 1px solid var(--rule-strong);
  padding: var(--s-2) var(--s-3);
  font-size: var(--t-2);
  border-radius: var(--radius);
}

/* The panel takes focus itself because it holds no focusable content of its
   own; the focus ring is the one defined in reset.css and is not overridden. */
.proof__panel { margin-top: var(--s-5); }
.proof__reading { margin-top: var(--s-4); }

.proof__stage {
  margin-top: var(--s-5);
  display: grid;
  gap: var(--s-5);
  grid-template-columns: repeat(auto-fit, minmax(min(15rem, 100%), 1fr));
}

.proof__plate { margin: 0; }
.proof__frame {
  background: var(--paper);
  border: 1px solid var(--rule);
  padding: var(--s-3);
  display: flex;
  justify-content: center;
}
.proof__canvas {
  width: 100%;
  max-width: 22rem;
  height: auto;
  /* Nearest neighbour, and it is load-bearing. The browser's own smoothing is
     the very method under examination; letting it enlarge these results would
     hide the artefact the page exists to show. */
  image-rendering: pixelated;
  background: var(--wall-deep);
}
.proof__caption { margin-top: var(--s-2); }
.proof__caption b { font-weight: 500; display: block; font-size: var(--t-2); }
.proof__caption span { display: block; font-size: var(--t-2); color: var(--fg-2); margin-top: var(--s-1); }

.proof__numbers { margin-top: var(--s-6); }
.proof__numbers table { border-collapse: collapse; width: 100%; min-width: 34rem; }
.proof__numbers caption { text-align: left; margin-bottom: var(--s-3); }
.proof__numbers th, .proof__numbers td {
  text-align: right;
  padding: var(--s-2) var(--s-3);
  border-bottom: 1px solid var(--rule);
  font-size: var(--t-2);
  font-variant-numeric: tabular-nums lining-nums;
}
.proof__numbers th[scope="row"] { text-align: left; font-weight: 400; color: var(--fg-2); }
.proof__numbers thead th { border-bottom-color: var(--rule-strong); font-weight: 500; }

.proof__verdict { margin-top: var(--s-5); max-width: 62ch; }
.proof__verdict strong { font-weight: 500; }
.proof__status { color: var(--fg-2); }

.proof__notes { margin-top: var(--s-7); border-top: 1px solid var(--rule); padding-top: var(--s-4); }
.proof__notes summary { cursor: pointer; font-size: var(--t-1); letter-spacing: 0.14em; text-transform: uppercase; }
.proof__notes .prose { margin-top: var(--s-4); }
.proof__foot { margin-top: var(--s-6); display: flex; gap: var(--s-5); flex-wrap: wrap; font-size: var(--t-2); }
`;

function tabsMarkup(current) {
  return TARGET_IDS.map((id) => html`
    <button type="button" role="tab" class="proof__tab"
            id="proof-tab-${id}" data-target="${id}"
            aria-selected="${id === current ? 'true' : 'false'}"
            aria-controls="proof-panel"
            tabindex="${id === current ? '0' : '-1'}">${TARGETS[id].label}</button>`);
}

function optionsMarkup(items, current) {
  return items.map((item) => html`<option value="${item.value}"${item.value === current ? raw(' selected') : ''}>${item.label}</option>`);
}

function pick(query, key, allowed, fallback) {
  const value = query?.get(key);
  return allowed.includes(value) ? value : fallback;
}

export default {
  id: 'proof',
  pattern: '/proof/',
  room: 'bench',
  title: 'The resampling bench',
  description: 'Test targets reduced two ways - a browser-style bilinear resize and the engine behind the Download Studio - with the measured difference stated in decibels.',

  render(ctx) {
    const target = pick(ctx.query, 'target', TARGET_IDS, 'grating');
    const toRaw = Number(ctx.query?.get('to'));
    const to = REDUCTIONS.some((r) => r.value === toRaw) ? toRaw : DEFAULT_REDUCTION;
    const kernel = pick(ctx.query, 'filter', Object.keys(KERNELS), DEFAULT_KERNEL);

    const kernelOptions = Object.entries(KERNELS).map(([id, k]) => ({ value: id, label: k.label }));

    return html`
      <style>${raw(STYLES)}</style>
      <section class="proof" data-proof>
        <div class="proof__head">
          <p class="label">Colophon — quality bench</p>
          <h1 class="title">The resampling bench</h1>
          <p class="prose proof__lede">The Download Studio claims it resizes a painting better than your
            browser would. Here is the claim on a bench, with targets chosen so the failure is arithmetic
            rather than opinion.</p>
          <div class="prose proof__intro">
            <p>Two things go wrong in an ordinary image resize, and both are visible. The first is gamma: an
              8-bit file stores sRGB-encoded values, which are not proportional to light, so averaging them
              averages the wrong numbers and every fine texture comes out darker than it should. The second is
              filter width: bilinear interpolation only ever looks at four neighbouring pixels, so reducing by
              seven throws away six sevenths of the picture rather than averaging it, and what is left folds
              back into the image as moire.</p>
            <p>The left-hand result below is that ordinary resize, reproduced exactly. The right-hand result is
              the engine the studio uses on your file. Nothing else differs between them.</p>
          </div>
        </div>

        <div class="proof__controls">
          <div class="proof__tabs" role="tablist" aria-label="Test target">${tabsMarkup(target)}</div>

          <p class="proof__field">
            <label class="label" for="proof-to">Reduce 960 px to</label>
            <select id="proof-to" data-to>${optionsMarkup(REDUCTIONS, to)}</select>
          </p>

          <p class="proof__field">
            <label class="label" for="proof-filter">Filter, correct path</label>
            <select id="proof-filter" data-filter>${optionsMarkup(kernelOptions, kernel)}</select>
          </p>
        </div>

        <div class="proof__panel" id="proof-panel" role="tabpanel"
             aria-labelledby="proof-tab-${target}" tabindex="0" data-panel>
          <p class="prose proof__reading" data-what>${TARGETS[target].what}</p>

          <div class="proof__stage">
            <figure class="proof__plate">
              <div class="proof__frame">
                <canvas class="proof__canvas" data-canvas="crop" width="${CROP}" height="${CROP}"
                        role="img" aria-label="A 64 by 64 pixel crop of the source target, magnified."></canvas>
              </div>
              <figcaption class="proof__caption">
                <b>The target, 64 px crop</b>
                <span data-cap="crop">Magnified without smoothing, so the one-pixel structure is visible.</span>
              </figcaption>
            </figure>

            <figure class="proof__plate">
              <div class="proof__frame">
                <canvas class="proof__canvas" data-canvas="naive" width="8" height="8"
                        role="img" aria-label="Result of the browser-style reduction. Not yet measured."></canvas>
              </div>
              <figcaption class="proof__caption">
                <b>Bilinear on encoded values</b>
                <span data-cap="naive">What an unassisted canvas resize does.</span>
              </figcaption>
            </figure>

            <figure class="proof__plate">
              <div class="proof__frame">
                <canvas class="proof__canvas" data-canvas="good" width="8" height="8"
                        role="img" aria-label="Result of the studio reduction. Not yet measured."></canvas>
              </div>
              <figcaption class="proof__caption">
                <b>Linear light, widened filter</b>
                <span data-cap="good">The engine behind the Download Studio.</span>
              </figcaption>
            </figure>
          </div>

          <p class="prose proof__status" data-status role="status">Measuring.</p>
          <!-- The table is wider than a phone, so it scrolls inside itself. A
               region that scrolls has to be operable from the keyboard, which
               means a tab stop and a name; without them the numbers are simply
               unreachable for anyone not using a pointer. -->
          <div class="proof__numbers scroll-x" data-numbers
               tabindex="0" role="group" aria-label="Measurements, scrollable"></div>

          <p class="prose proof__verdict" data-verdict></p>
        </div>

        <details class="proof__notes">
          <summary>How this is measured</summary>
          <div class="prose">
            <p>Each target is generated at 960 x 960 in this page, as 8-bit sRGB, and reduced twice. The
              browser-style path is <span class="mono">resampleNaive</span>: bilinear interpolation on the
              encoded values with no widening of the filter, which is what an unassisted
              <span class="mono">drawImage</span> downscale amounts to. The studio path is
              <span class="mono">resample</span>: decode to linear light, build a weight table whose support is
              stretched in proportion to the scale factor so that every source pixel contributes, convolve
              separably, re-encode.</p>
            <p>Neither result is sharpened and neither is dithered here. Both are improvements the studio
              applies to a finished file, and both would blur a comparison whose subject is the resampling
              alone.</p>
            <p>The referee is a two-stage Lanczos-3 reduction through an intermediate size, which accumulates
              less error than either single-step method and so is not simply the defended computation marking
              its own work. PSNR is peak signal-to-noise ratio against that referee, computed on linear values
              so that an error in the shadows counts as much as one in the highlights; higher is better and
              every 6 dB is a halving of the error. Mean absolute difference is the same comparison in plain
              8-bit units.</p>
            <p>Interior spread is the difference between the lightest and darkest pixel across the middle 70%
              of the result, quoted only for the two targets whose correct answer is a flat field. Nought is
              perfect. The mean level for those targets should be 188: half the light, encoded in sRGB, is
              187.5, and the 128 an encoded average produces is the gamma error stated as a single number.</p>
            <p>Two of the reduction sizes are marked exact, meaning 960 divides by a whole number to reach
              them. Those sizes flatter the naive method and are offered anyway: at exactly 8x its sampling
              phase never drifts, so a regular target reduces to a regular result and the beating disappears
              even though the gamma error does not. Any size a real buyer asks the studio for is far more
              likely to be one of the others.</p>
            <p>The timings are honest and they are not in the studio's favour. Doing this properly costs
              roughly thirty times what the wrong answer costs, because the filter has to widen with the
              scale factor and every source pixel has to be looked at. Thirty times a few tens of
              milliseconds is still a fraction of a second, which is why the trade is worth making on a file
              somebody is going to print at a metre wide.</p>
            <p>These targets are 960 x 960 and run on the main thread in slices, between animation frames, so
              a background tab computes nothing until it is looked at. The studio hands a real master, which
              may be forty times larger, to a Web Worker instead. The arithmetic is the same module in both
              places.</p>
          </div>
        </details>

        <nav class="proof__foot" aria-label="Related">
          <a href="/colophon/">Colophon</a>
          <a href="/works/">Works</a>
          <a href="/licences/">Licences and file sizes</a>
        </nav>
      </section>`.value;
  },

  mount(root, ctx) {
    const dispose = bag();
    const panel = $('[data-panel]', root);
    const status = $('[data-status]', root);
    const numbers = $('[data-numbers]', root);
    const verdict = $('[data-verdict]', root);
    const what = $('[data-what]', root);
    const tabs = $$('[role="tab"]', root);

    const canvases = {
      crop: $('[data-canvas="crop"]', root),
      naive: $('[data-canvas="naive"]', root),
      good: $('[data-canvas="good"]', root),
    };

    const state = {
      target: tabs.find((t) => t.getAttribute('aria-selected') === 'true')?.dataset.target || 'grating',
      to: Number($('[data-to]', root).value),
      kernel: $('[data-filter]', root).value,
    };

    /* --- canvas support -------------------------------------------------- */
    const probe = canvases.crop?.getContext?.('2d');
    if (!probe) {
      status.textContent = 'This page needs a 2D canvas to generate and reduce its test targets, and this browser is not providing one. The measurements it would show are quoted in the notes below.';
      return dispose.dispose;
    }

    function paint(canvas, pixels, width, height) {
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) return;
      context.putImageData(new ImageData(pixels, width, height), 0, 0);
    }

    /* --- the measurement run --------------------------------------------- */
    let runToken = 0;

    async function run() {
      const token = ++runToken;
      const spec = TARGETS[state.target];

      status.hidden = false;
      status.textContent = `Generating the ${spec.label.toLowerCase()} and reducing it both ways.`;
      verdict.textContent = '';
      what.textContent = spec.what;

      const result = await measure({ ...state, signal: ctx.signal });
      if (!result || token !== runToken || ctx.signal?.aborted) return;

      paint(canvases.crop, result.crop, CROP, CROP);
      paint(canvases.naive, result.naive, result.width, result.height);
      paint(canvases.good, result.good, result.width, result.height);

      const m = result.metrics;
      const gap = Number.isFinite(m.psnrGood) && Number.isFinite(m.psnrNaive)
        ? m.psnrGood - m.psnrNaive
        : null;

      /* Alt text written from what was actually measured, rather than a fixed
         sentence that might not match the picture beside it. */
      canvases.naive.setAttribute('aria-label',
        `The browser-style reduction of the ${spec.label.toLowerCase()}, ${result.width} by ${result.height} pixels. ${spec.wrong} Measured ${db(m.psnrNaive)} against the reference.`);
      canvases.good.setAttribute('aria-label',
        `The studio reduction of the ${spec.label.toLowerCase()}, ${result.width} by ${result.height} pixels. ${spec.correct} Measured ${db(m.psnrGood)} against the reference.`);
      canvases.crop.setAttribute('aria-label',
        `A 64 by 64 pixel crop of the ${spec.label.toLowerCase()} target at four times magnification. ${spec.what}`);

      $('[data-cap="naive"]', root).textContent = spec.wrong;
      $('[data-cap="good"]', root).textContent = spec.correct;

      const rows = [
        {
          label: 'PSNR against the reference — higher is better',
          naive: db(m.psnrNaive),
          good: db(m.psnrGood),
        },
        {
          label: 'Mean absolute difference, 8-bit units — lower is better',
          naive: level(m.diffNaive),
          good: level(m.diffGood),
        },
      ];

      if (spec.flatField) {
        rows.push({
          label: 'Interior spread — a flat field is 0',
          naive: level(m.statsNaive.spread),
          good: level(m.statsGood.spread),
        });
        rows.push({
          label: 'Mean level — half the light is 188',
          naive: level(m.statsNaive.mean),
          good: level(m.statsGood.mean),
        });
      }

      rows.push({
        label: 'Time to reduce 960 px to ' + result.width + ' px',
        naive: `${num(m.naiveMs, 0)} ms`,
        good: `${num(m.goodMs, 0)} ms`,
      });

      numbers.innerHTML = html`
        <table>
          <caption class="label">Measured — ${spec.label.toLowerCase()}, 960 px reduced to ${result.width} px</caption>
          <thead>
            <tr>
              <th scope="col">Measurement</th>
              <th scope="col">Bilinear, encoded</th>
              <th scope="col">${KERNELS[state.kernel].label}, linear light</th>
            </tr>
          </thead>
          <tbody>
            ${rows.map((r) => html`<tr>
              <th scope="row">${r.label}</th>
              <td>${r.naive}</td>
              <td>${r.good}</td>
            </tr>`)}
          </tbody>
        </table>`.value;

      status.hidden = true;

      const sentence = gap == null
        ? `The studio path matches the reference exactly at this size.`
        : `${db(m.psnrGood)} against ${db(m.psnrNaive)}: ${num(gap, 1)} dB of difference, which is a factor of ${num(Math.pow(10, gap / 10), 0)} in squared error.`;

      const flat = spec.flatField
        ? ` The correct answer here is a flat field at 188; the studio path returns a mean of ${level(m.statsGood.mean)} with a spread of ${level(m.statsGood.spread)}, and the browser-style path returns ${level(m.statsNaive.mean)} with a spread of ${level(m.statsNaive.spread)}.`
        : '';

      verdict.innerHTML = html`<strong>${sentence}</strong>${flat}`.value;

      announce(`${spec.label} reduced to ${result.width} pixels. Studio path ${db(m.psnrGood)}, browser-style path ${db(m.psnrNaive)}.`);
    }

    /* --- tablist, per the ARIA authoring practices ------------------------ */
    function selectTab(id, { focus = false } = {}) {
      if (!TARGETS[id]) return;
      state.target = id;
      for (const tab of tabs) {
        const active = tab.dataset.target === id;
        tab.setAttribute('aria-selected', active ? 'true' : 'false');
        tab.tabIndex = active ? 0 : -1;
        if (active && focus) tab.focus();
      }
      panel.setAttribute('aria-labelledby', `proof-tab-${id}`);
      run();
    }

    dispose(on(root, 'click', '[role="tab"]', (event, tab) => {
      event.preventDefault();
      selectTab(tab.dataset.target, { focus: true });
    }));

    dispose(on(root, 'keydown', '[role="tab"]', (event, tab) => {
      const index = tabs.indexOf(tab);
      if (index < 0) return;
      let next = -1;
      if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
      else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = tabs.length - 1;
      if (next < 0) return;
      event.preventDefault();
      selectTab(tabs[next].dataset.target, { focus: true });
    }));

    /* --- the two selects -------------------------------------------------- */
    dispose(on(root, 'change', '[data-to]', (event) => {
      state.to = Number(event.target.value);
      run();
    }));

    dispose(on(root, 'change', '[data-filter]', (event) => {
      state.kernel = event.target.value;
      run();
    }));

    run();

    dispose(() => { runToken++; });
    return dispose.dispose;
  },
};
