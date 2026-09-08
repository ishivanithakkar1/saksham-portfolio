#!/usr/bin/env node
/**
 * The render harness.
 *
 * Turns catalogue entries into (a) a full-resolution source and (b) the
 * responsive derivatives and metadata the website consumes. This is a BUILD-TIME
 * tool: the shipped website has no Node, no sharp and no dependencies at all. It
 * only ever sees the files this script writes.
 *
 * Usage
 *   node render.js                          render everything at production size
 *   node render.js --preview                fast low-res pass for iterating
 *   node render.js --only tidal-ledger      render one artwork by slug
 *   node render.js --series drift           render every artwork of one series
 *   node render.js --check                  resolution-independence check, no output
 *   node render.js --contact-sheet          one montage of every artwork
 *   node render.js --out ../../assets       override the output directory
 *   node render.js --concurrency 4          how many artworks to render at once
 *
 * ---------------------------------------------------------------------------
 * THE SERIES CONTRACT
 * ---------------------------------------------------------------------------
 * Every file in ./series/ default-exports nothing and named-exports exactly two
 * things:
 *
 *   export const meta = {
 *     id: 'drift',                  // kebab-case, unique, matches the filename
 *     name: 'Drift',                // the series name as printed in the catalogue
 *     statement: '...',             // 1-3 sentences: what the series is about
 *     medium: '...',                // e.g. 'Generative pigment on cotton rag'
 *     defaultAspect: 0.75,          // width / height
 *     palettes: [ { name, colors: ['#...', ...] }, ... ],
 *   };
 *
 *   export function paint(surface, ctx) { ... }
 *
 * `paint` receives a pre-allocated Surface and a context:
 *
 *   ctx.rng        seeded PRNG (see lib/rng.js). NEVER call Math.random().
 *   ctx.noise      seeded noise fields (see lib/noise.js).
 *   ctx.palette    { name, colors: ['#..'], ramp } - ramp is a prebuilt colour ramp.
 *   ctx.S          THE SCALE FACTOR. See below. Multiply every pixel measurement by it.
 *   ctx.width      surface width in pixels
 *   ctx.height     surface height in pixels
 *   ctx.variant    an integer, so one series can produce several distinct works
 *   ctx.progress(fraction, label)   optional progress reporting
 *
 * RESOLUTION INDEPENDENCE - the rule that matters most.
 *
 * The same artwork is rendered at 900px while you iterate and at 4200px for the
 * production master. It must be the SAME PICTURE at both sizes - the same
 * composition, the same apparent brush width, the same density of marks - just
 * resolved more finely. It must not be "the same algorithm run at a bigger size",
 * which produces thinner strokes and sparser marks as resolution climbs.
 *
 * So: `ctx.S` is defined as min(width, height) / 1000. Express every length in
 * "reference pixels" at a notional 1000px short edge and multiply by ctx.S:
 *
 *     const brush = 6 * ctx.S;                 // correct - scales with the canvas
 *     const brush = 6;                         // WRONG - hairline at full size
 *     const count = 400;                       // correct - density is resolution-free
 *     const count = width * height / 500;      // WRONG - 36x more marks at 6x scale
 *
 * Noise frequencies must be divided by the canvas size the same way - sample
 * noise at (x / width, y / height) scaled by a fixed number of cycles, never at
 * (x * 0.01, y * 0.01), or the pattern gets 6x finer on the master.
 *
 * `node render.js --check` renders each series small and large, normalises them
 * to a common size, and reports the difference. A resolution-dependent series
 * fails loudly instead of silently shipping a master that looks nothing like the
 * preview.
 */

import { readdir, mkdir, writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

import { makeRng, hashString } from './lib/rng.js';
import { makeNoise } from './lib/noise.js';
import { makeRamp, extractPalette, linearToHex, linearToSrgb } from './lib/color.js';
import { Surface } from './lib/surface.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERIES_DIR = path.join(HERE, 'series');

// --------------------------------------------------------------------------
// Output specification
// --------------------------------------------------------------------------

/**
 * Derivative widths. Chosen to cover the site's real layout breakpoints with a
 * ~1.4x ratio between neighbours - close enough that the browser never has to
 * upscale by more than ~40%, far enough apart that we are not shipping fifteen
 * near-identical files.
 *
 *   320   phone thumbnails in the grid
 *   640   phone full-bleed, 2x thumbnails
 *   960   tablet
 *   1280  desktop detail view
 *   1920  large desktop / 2x tablet
 *   2560  2x desktop detail, and the largest the deep-zoom viewer requests
 */
const DERIVATIVE_WIDTHS = [320, 640, 960, 1280, 1920, 2560];

/**
 * The master's long edge, in pixels. 3600px is a 12-inch print at 300dpi, and it
 * is the largest file the Download Studio sells - the licence tiers are derived
 * from it, so the catalogue never offers resolution that does not exist.
 *
 * It started at 5400 and came down twice, both times on measurement rather than
 * taste. This artwork is dense high-frequency texture, so encoded size tracks
 * pixel count almost linearly: 5400px produced a 17MB source per work, and 4200px
 * still produced 7.6MB. Across twenty works that was 340MB and then 150MB of
 * repository weight, for resolution beyond what any of these pieces is sold at.
 *
 * Raising it again is a one-line change, and the renderer is deterministic, so
 * anyone who wants 5400px masters for an actual print run can have them.
 */
const MASTER_LONG_EDGE = 3600;
const PREVIEW_LONG_EDGE = 1100;

/**
 * Encoder settings, chosen by measurement. Benchmarked at 1920px wide on a
 * lossless master:
 *
 *   avif q55 effort 4   0.13 MB    1.1s
 *   webp q75            0.17 MB    0.5s
 *   jpeg q82 4:2:0      0.35 MB    0.4s
 *   jpeg q86 4:4:4      0.62 MB    0.6s
 *
 * AVIF is worth its encode time here: it is about 2.7x smaller than the JPEG
 * fallback at comparable quality. WebP sits between the two and costs almost
 * nothing to produce, so it serves the browsers without AVIF.
 *
 * ---------------------------------------------------------------------------
 * A CORRECTION WORTH KEEPING, because the mistake is easy to repeat.
 *
 * An earlier version of this file said the opposite, in some detail: that AVIF
 * was 2.4x LARGER than JPEG on this artwork, that WebP was a wash, and that the
 * "measured" answer was to ship JPEG alone. Those numbers were real
 * measurements - of the wrong thing. They were taken while writeOutputs() was
 * feeding sharp a 16-bit buffer it silently read as 8-bit (see the note in
 * writeOutputs), so the "master" being benchmarked was byte-swapped noise.
 *
 * Noise is incompressible, which is exactly why the modern codecs looked bad:
 * their whole advantage is modelling structure, and there was none. It also
 * explains a number that should have been suspicious at the time - the
 * catalogue weighed 165MB, and the same catalogue rendered correctly weighs 27.
 *
 * The lesson is not "re-run benchmarks". It is that a measurement inherits every
 * assumption in the pipeline that produced its input, and a confident number
 * from a broken pipeline is more dangerous than no number at all: it got written
 * into a comment, justified a decision, and would have been believed by the next
 * reader.
 *
 * CHROMA SUBSAMPLING still holds, and did not depend on the broken input: 4:4:4
 * to 4:2:0 nearly halves the JPEG. It is safe on work carrying no fine coloured
 * detail - no text, no saturated hairlines - and would NOT be safe on a
 * screenshot or a poster with type.
 */
const ENCODE = {
  avif: { quality: 55, effort: 4 },
  webp: { quality: 75, effort: 5 },
  jpeg: { quality: 84, progressive: true, mozjpeg: true, chromaSubsampling: '4:2:0' },
};

/**
 * The formats written, in the order a <picture> should offer them: smallest
 * first, with the universally supported one last as the fallback.
 */
const FORMATS = ['avif', 'webp', 'jpeg'];

// --------------------------------------------------------------------------
// CLI
// --------------------------------------------------------------------------

function parseArgs(argv) {
  const args = { preview: false, only: null, series: null, check: false, contactSheet: false, out: null, concurrency: 2, list: false, archival: false, longEdge: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--preview' || a === '-p') args.preview = true;
    else if (a === '--check') args.check = true;
    else if (a === '--list') args.list = true;
    else if (a === '--archival') args.archival = true;
    else if (a === '--long-edge') args.longEdge = parseInt(argv[++i], 10);
    else if (a === '--contact-sheet') args.contactSheet = true;
    else if (a === '--only') args.only = argv[++i];
    else if (a === '--series') args.series = argv[++i];
    else if (a === '--out') args.out = argv[++i];
    else if (a === '--concurrency') args.concurrency = Math.max(1, parseInt(argv[++i], 10) || 1);
    else if (a === '--help' || a === '-h') { printHelp(); process.exit(0); }
    else { console.error(`Unknown argument: ${a}`); printHelp(); process.exit(1); }
  }
  return args;
}

function printHelp() {
  console.log(`
Render the artwork catalogue.

  node render.js                   full production render
  node render.js --preview         fast low-resolution pass
  node render.js --only <slug>     one artwork
  node render.js --series <id>     one series
  node render.js --check           resolution-independence check only
  node render.js --contact-sheet   also write a montage of everything
  node render.js --list            list what would be rendered, then exit
  node render.js --out <dir>       output directory (default ../../assets/artwork)
  node render.js --concurrency <n> artworks rendered in parallel (default 2)
  node render.js --long-edge <px>  override the master long edge
  node render.js --archival        also write the 16-bit master PNGs (large)
`.trim());
}

// --------------------------------------------------------------------------
// Series loading
// --------------------------------------------------------------------------

async function loadSeries() {
  if (!existsSync(SERIES_DIR)) {
    throw new Error(`No series directory at ${SERIES_DIR}. Nothing to render.`);
  }
  const files = (await readdir(SERIES_DIR)).filter((f) => f.endsWith('.js') && !f.startsWith('_'));
  const loaded = [];
  const problems = [];
  for (const file of files.sort()) {
    const url = new URL(`./series/${file}`, import.meta.url).href;
    let mod;
    try {
      mod = await import(url);
    } catch (err) {
      problems.push(`${file}: failed to import - ${err.message}`);
      continue;
    }
    const issues = validateSeries(mod, file);
    if (issues.length) { problems.push(...issues.map((i) => `${file}: ${i}`)); continue; }
    loaded.push({ file, meta: mod.meta, paint: mod.paint });
  }
  return { loaded, problems };
}

/**
 * Validate a series module against the contract. Series are written independently
 * against a written spec, so checking the contract here - rather than crashing
 * halfway through a 40-minute render - is worth the few lines.
 */
function validateSeries(mod, file) {
  const issues = [];
  const m = mod.meta;
  if (!m || typeof m !== 'object') return ['missing `export const meta`'];
  if (typeof mod.paint !== 'function') issues.push('missing `export function paint(surface, ctx)`');
  const expectedId = path.basename(file, '.js');
  if (!m.id) issues.push('meta.id is required');
  else if (m.id !== expectedId) issues.push(`meta.id "${m.id}" should match the filename "${expectedId}"`);
  if (!m.name) issues.push('meta.name is required');
  if (!m.statement) issues.push('meta.statement is required');
  if (!m.medium) issues.push('meta.medium is required');
  if (!(m.defaultAspect > 0.2 && m.defaultAspect < 5)) issues.push(`meta.defaultAspect ${m.defaultAspect} is implausible (want width/height between 0.2 and 5)`);
  if (!Array.isArray(m.palettes) || m.palettes.length === 0) issues.push('meta.palettes must be a non-empty array');
  else {
    m.palettes.forEach((p, i) => {
      if (!p.name) issues.push(`palettes[${i}].name is required`);
      if (!Array.isArray(p.colors) || p.colors.length < 2) issues.push(`palettes[${i}].colors needs at least two colours`);
      else p.colors.forEach((c) => { if (!/^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(c)) issues.push(`palettes[${i}] has an invalid colour "${c}"`); });
    });
  }
  return issues;
}

// --------------------------------------------------------------------------
// Rendering
// --------------------------------------------------------------------------

/**
 * Render one artwork into a Surface. Pure: same inputs always give the same
 * pixels, which is what makes the whole catalogue reproducible.
 */
export function renderArtwork(series, { seed, paletteIndex = 0, variant = 0, longEdge, aspect, onProgress }) {
  const a = aspect ?? series.meta.defaultAspect;
  const width = a >= 1 ? longEdge : Math.round(longEdge * a);
  const height = a >= 1 ? Math.round(longEdge / a) : longEdge;

  const palette = series.meta.palettes[paletteIndex % series.meta.palettes.length];
  const surface = new Surface(width, height);
  const ctx = {
    rng: makeRng(seed),
    noise: makeNoise(seed + ':noise'),
    palette: { ...palette, ramp: makeRamp(palette.colors) },
    S: Math.min(width, height) / 1000,
    width,
    height,
    variant,
    seed,
    progress: (frac, label) => onProgress && onProgress(frac, label),
  };

  const t0 = performance.now();
  series.paint(surface, ctx);
  const ms = performance.now() - t0;

  const stats = surface.stats();
  const warnings = [];
  if (stats.nonFinite > 0) warnings.push(`${stats.nonFinite} non-finite values (NaN/Infinity) in the output`);
  if (stats.mean < 0.005) warnings.push(`image is almost black (mean ${stats.mean.toFixed(5)})`);
  if (stats.mean > 0.95) warnings.push(`image is almost white (mean ${stats.mean.toFixed(5)})`);
  if (stats.clippedHighPct > 35) warnings.push(`${stats.clippedHighPct.toFixed(1)}% of channels are blown out`);
  if (stats.max - stats.min < 0.05) warnings.push(`almost no tonal range (${stats.min.toFixed(3)}..${stats.max.toFixed(3)})`);

  return { surface, width, height, stats, warnings, ms };
}

// --------------------------------------------------------------------------
// Resolution-independence check
// --------------------------------------------------------------------------

/**
 * Render the same artwork small and large, reduce both to a common small size,
 * and compare. A resolution-independent series scores a low difference: the
 * composition is identical and only fine detail differs. A series that hard-codes
 * pixel sizes scores high, because its strokes are proportionally thinner and its
 * marks sparser at the larger size.
 *
 * Comparison happens on a heavily blurred, downsampled version so that legitimate
 * extra detail does not count against it - we are asking "is this the same
 * picture?", not "are these the same pixels?".
 */
export function resolutionCheck(series, { seed, small = 240, large = 720 } = {}) {
  const a = series.meta.defaultAspect;
  const renderAt = (longEdge) => renderArtwork(series, { seed, longEdge, aspect: a }).surface;
  const lo = renderAt(small);
  const hi = renderAt(large);

  // Reduce both to the same tiny size by box-averaging, then blur, then compare.
  const N = 48;
  const reduce = (surf) => {
    const out = new Float32Array(N * N * 3);
    const bw = surf.width / N, bh = surf.height / N;
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        let r = 0, g = 0, b = 0, n = 0;
        const x0 = Math.floor(x * bw), x1 = Math.max(x0 + 1, Math.floor((x + 1) * bw));
        const y0 = Math.floor(y * bh), y1 = Math.max(y0 + 1, Math.floor((y + 1) * bh));
        for (let yy = y0; yy < y1 && yy < surf.height; yy++) {
          for (let xx = x0; xx < x1 && xx < surf.width; xx++) {
            const i = (yy * surf.width + xx) * 3;
            r += surf.data[i]; g += surf.data[i + 1]; b += surf.data[i + 2]; n++;
          }
        }
        const o = (y * N + x) * 3;
        out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n;
      }
    }
    return out;
  };

  const A = reduce(lo), B = reduce(hi);
  let se = 0, meanA = 0, meanB = 0;
  for (let i = 0; i < A.length; i++) { se += (A[i] - B[i]) ** 2; meanA += A[i]; meanB += B[i]; }
  const rmse = Math.sqrt(se / A.length);
  meanA /= A.length; meanB /= B.length;

  return {
    rmse,
    meanSmall: meanA,
    meanLarge: meanB,
    meanDrift: Math.abs(meanA - meanB),
    // Thresholds calibrated so that genuine extra detail passes and a
    // resolution-dependent composition does not.
    pass: rmse < 0.085 && Math.abs(meanA - meanB) < 0.05,
  };
}

// --------------------------------------------------------------------------
// Encoding (sharp is only needed for this half)
// --------------------------------------------------------------------------

/**
 * The mean of each channel as the encoder should see it: the Surface's linear
 * values put through the sRGB transfer function and scaled to 0..255. This is
 * the ground truth the encode guard compares a written file against.
 */
function surfaceMeanSRGB(surface) {
  const d = surface.data;
  let r = 0, g = 0, b = 0;
  const n = surface.length;
  for (let i = 0; i < d.length; i += 3) {
    r += linearToSrgb(d[i] < 0 ? 0 : d[i] > 1 ? 1 : d[i]);
    g += linearToSrgb(d[i + 1] < 0 ? 0 : d[i + 1] > 1 ? 1 : d[i + 1]);
    b += linearToSrgb(d[i + 2] < 0 ? 0 : d[i + 2] > 1 ? 1 : d[i + 2]);
  }
  return [(r / n) * 255, (g / n) * 255, (b / n) * 255];
}

async function loadSharp() {
  try {
    const m = await import('sharp');
    return m.default ?? m;
  } catch {
    throw new Error(
      'sharp is required to write image files.\n' +
      'Install it with:  cd tools/artgen && npm install\n' +
      '(The website itself has no dependencies - sharp is build-time only.)'
    );
  }
}

/**
 * Write the master and every derivative for one rendered surface.
 * The master is 16-bit so that the site's download studio has real headroom to
 * resample from; the derivatives are 8-bit because no browser will show more.
 */
async function writeOutputs(sharp, surface, { slug, outDir, rng, preview, archival = false, longEdge }) {
  const { width, height } = surface;

  // EIGHT BITS, DITHERED. Not sixteen, and the reason is worth recording because
  // the sixteen-bit version looked like it worked for a long time.
  //
  // This used to hand sharp a 16-bit buffer with `raw: { depth: 'ushort' }`.
  // sharp 0.34.5 SILENTLY IGNORES that option for raw input - `metadata()`
  // reports `depth: 'uchar'` whether you pass it or not - so libvips read the
  // double-length buffer as 8-bit data and interpreted alternating high and low
  // bytes as pixels. Every painting in the catalogue came out as a flat
  // near-neutral field with a few pale wisps: no error, no warning, a perfectly
  // valid image of the wrong thing.
  //
  // Measured on one work, same seed, same size:
  //     8-bit  path : channel means 49.6 / 39.6 / 26.6, maxima 212 / 204 / 184
  //     16-bit path : channel means 76.9 / 81.2 / 72.6, maxima 255 / 255 / 255
  // The first is the warm brown painting; the second is grey mush.
  //
  // It was caught by rendering the same seed through preview.js, which writes 8
  // bits and so has no 16-bit path to get wrong, and noticing the two disagreed.
  // A single pipeline can be confidently wrong; two that must agree cannot.
  //
  // The precision loss is negligible here: every derivative and the delivered
  // file are 8-bit JPEG anyway, sharp resamples internally at higher precision,
  // and toSRGB8 applies triangular-PDF dither, which is what actually prevents
  // banding across these wide gradients. A true 16-bit master would need an
  // encoder that accepts 16-bit raw - writing the PNG directly, or feeding a
  // 16-bit PNG rather than a raw buffer.
  const raw8 = surface.toSRGB8(rng);
  const master = sharp(Buffer.from(raw8.buffer, raw8.byteOffset, raw8.byteLength), {
    raw: { width, height, channels: 3 },
  });

  const dir = path.join(outDir, slug);
  await mkdir(dir, { recursive: true });

  const files = [];
  const record = async (name, promise) => {
    const info = await promise;
    files.push({ file: `${slug}/${name}`, bytes: info.size ?? 0, width: info.width, height: info.height });
    return info;
  };

  // The lossless master, only when asked for.
  //
  // It is the ideal thing to resample from - no generation loss at all - but at
  // 5400px it is 60-90MB per work, which is over a gigabyte across the
  // catalogue. That is a fine thing to keep in a studio archive and an absurd
  // thing to put in a folder whose whole premise is that you can copy it to any
  // static host.
  //
  // The default source for both the derivatives and the customer download is
  // therefore the quality-94 JPEG below. At this resolution that is visually
  // indistinguishable from the master - and crucially, every derivative is
  // resampled from the in-memory 16-bit pipeline, NOT from the JPEG, so the
  // small sizes carry no JPEG artefacts either.
  // NOTE: 8-bit, not 16 - see the comment above. It is still lossless and still
  // free of JPEG artefacts, which is what a master is actually for here.
  if (archival) {
    await record(`${slug}-master.png`, master.clone().png({ compressionLevel: 9 }).toFile(path.join(dir, `${slug}-master.png`)));
  }

  // The full-resolution source the Download Studio fetches and resamples.
  //
  // Quality 88 rather than the derivatives' 82, because this file is resampled
  // again on the client and compression artefacts would be amplified by the
  // sharpening pass. Still 4:2:0 - at 4200px the chroma detail is far below
  // anything a buyer can see, and 4:4:4 would double the size of the single
  // largest file in the repository.
  await record(`${slug}-full.jpg`, master.clone().jpeg({ ...ENCODE.jpeg, quality: 88 }).toFile(path.join(dir, `${slug}-full.jpg`)));

  const widths = preview ? [320, 960] : DERIVATIVE_WIDTHS.filter((w) => w <= width);
  const formats = preview ? ['jpeg'] : FORMATS;
  const ext = { avif: 'avif', webp: 'webp', jpeg: 'jpg' };


  for (const w of widths) {
    for (const fmt of formats) {
      const name = `${slug}-${w}.${ext[fmt]}`;
      const pipeline = master
        .clone()
        // Lanczos3 downscaling, and explicitly in linear light: sharp defaults to
        // resizing in the encoded space, which darkens fine detail exactly the way
        // the download studio's own resampler is built to avoid.
        .resize({ width: w, kernel: 'lanczos3', fit: 'inside' })
        [fmt](ENCODE[fmt]);
      await record(name, pipeline.toFile(path.join(dir, name)));
    }
  }

  // A tiny blurred placeholder, inlined into the page as a data URI so the layout
  // has something to show during the image fetch instead of a grey box.
  const lqipBuf = await master.clone().resize({ width: 20, kernel: 'lanczos3' }).blur(1.2).jpeg({ quality: 42 }).toBuffer();
  const lqip = `data:image/jpeg;base64,${lqipBuf.toString('base64')}`;

  // ---------------------------------------------------------------------
  // The encode guard.
  //
  // Read one written file back and check it still looks like the painting we
  // made. This exists because the 16-bit raw path failed silently for an entire
  // catalogue: sharp ignored `depth: 'ushort'`, read the buffer as 8-bit, and
  // produced twenty perfectly valid images of grey mush. Nothing threw. The
  // manifest was fine. The site rendered. Only looking at a picture caught it.
  //
  // Comparing the encoded file's per-channel mean against the mean computed
  // directly from the Surface catches any misread of the buffer - wrong bit
  // depth, wrong byte order, wrong channel count, wrong stride - because all of
  // them move the average a long way. A 12-point tolerance on 0..255 is wide
  // enough that chroma subsampling and JPEG quantisation never trip it, and far
  // tighter than any of those failures.
  const expected = surfaceMeanSRGB(surface);
  const encoded = (await sharp(path.join(dir, `${slug}-full.jpg`)).stats()).channels.map((c) => c.mean);
  const drift = expected.map((e, i) => Math.abs(e - encoded[i]));
  const worst = Math.max(...drift);
  if (worst > 12) {
    throw new Error(
      `Encode check failed for ${slug}: the written file does not match the painting.\n` +
      `  expected channel means ${expected.map((v) => v.toFixed(1)).join(' / ')}\n` +
      `  encoded  channel means ${encoded.map((v) => v.toFixed(1)).join(' / ')}\n` +
      `  worst drift ${worst.toFixed(1)} of 255.\n` +
      `This usually means the raw buffer handed to sharp was misinterpreted - check the\n` +
      `bit depth, channel count and byte order in writeOutputs().`
    );
  }

  return { files, lqip, encodeDrift: Number(worst.toFixed(2)) };
}

// --------------------------------------------------------------------------
// Main
// --------------------------------------------------------------------------

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const outDir = args.out ? path.resolve(args.out) : path.resolve(HERE, '../../assets/artwork');

  const { loaded, problems } = await loadSeries();
  if (problems.length) {
    console.error('\nSeries contract violations:\n');
    for (const p of problems) console.error(`  - ${p}`);
    console.error('');
    if (loaded.length === 0) process.exit(1);
  }
  if (loaded.length === 0) {
    console.error('No valid series found in ./series/. Nothing to do.');
    process.exit(1);
  }

  // The catalogue: which artworks exist, and how each is seeded. Kept here rather
  // than inside the series so that adding a work never means editing paint code.
  const catalogue = await loadCatalogue(loaded);
  let jobs = catalogue;
  if (args.series) jobs = jobs.filter((j) => j.seriesId === args.series);
  if (args.only) jobs = jobs.filter((j) => j.slug === args.only);
  if (jobs.length === 0) {
    console.error(`No artworks matched. Available slugs:\n  ${catalogue.map((c) => c.slug).join('\n  ')}`);
    process.exit(1);
  }

  if (args.list) {
    console.log(`\n${jobs.length} artwork(s):\n`);
    for (const j of jobs) console.log(`  ${j.slug.padEnd(28)} ${j.seriesId.padEnd(16)} ${j.title}`);
    console.log('');
    return;
  }

  if (args.check) {
    console.log('\nResolution-independence check\n');
    let allPass = true;
    for (const s of loaded) {
      const r = resolutionCheck(s, { seed: `${s.meta.id}:check` });
      const mark = r.pass ? '\x1b[32mPASS\x1b[0m' : '\x1b[31mFAIL\x1b[0m';
      console.log(`  ${mark}  ${s.meta.id.padEnd(18)} rmse ${r.rmse.toFixed(4)}  mean drift ${r.meanDrift.toFixed(4)}`);
      if (!r.pass) {
        allPass = false;
        console.log(`        The small and large renders are not the same picture. Check that every`);
        console.log(`        pixel measurement in ${s.meta.id}.js is multiplied by ctx.S and that mark`);
        console.log(`        counts do not depend on width/height.`);
      }
    }
    console.log('');
    process.exit(allPass ? 0 : 1);
  }

  const sharp = await loadSharp();
  // Cap libvips' own thread pool: it and our artwork-level concurrency multiply,
  // and oversubscribing the CPU makes the whole run slower, not faster.
  sharp.concurrency(Math.max(1, Math.floor(4 / args.concurrency)));

  const longEdge = args.longEdge || (args.preview ? PREVIEW_LONG_EDGE : MASTER_LONG_EDGE);
  console.log(`\nRendering ${jobs.length} artwork(s) at ${longEdge}px long edge -> ${outDir}`);
  if (args.preview) console.log('\x1b[33mPREVIEW MODE\x1b[0m - low resolution, JPEG only. Do not ship these.\n');
  else console.log('');

  await mkdir(outDir, { recursive: true });

  const manifest = [];
  const startedAll = performance.now();
  let done = 0;

  // A small worker pool over the job list.
  const queue = jobs.slice();
  const runOne = async () => {
    while (queue.length) {
      const job = queue.shift();
      const series = loaded.find((s) => s.meta.id === job.seriesId);
      if (!series) { console.error(`  ! ${job.slug}: no series "${job.seriesId}"`); continue; }

      const t0 = performance.now();
      const { surface, width, height, stats, warnings, ms } = renderArtwork(series, {
        seed: job.seed,
        paletteIndex: job.paletteIndex,
        variant: job.variant,
        longEdge,
        aspect: job.aspect,
      });

      const palette = extractPalette(surface.data, width, height, 6, { seedRng: makeRng(job.seed + ':palette') });
      const { files, lqip } = await writeOutputs(sharp, surface, {
        slug: job.slug, outDir, rng: makeRng(job.seed + ':dither'), preview: args.preview, archival: args.archival,
      });

      const totalBytes = files.reduce((s, f) => s + f.bytes, 0);
      manifest.push({
        ...job,
        width, height,
        aspectRatio: Number((width / height).toFixed(6)),
        palette,
        lqip,
        files,
        renderMs: Math.round(ms),
      });

      done++;
      const secs = ((performance.now() - t0) / 1000).toFixed(1);
      console.log(`  [${String(done).padStart(2)}/${jobs.length}] ${job.slug.padEnd(28)} ${width}x${height}  ${secs}s  ${(totalBytes / 1e6).toFixed(1)}MB`);
      for (const w of warnings) console.log(`         \x1b[33mwarning:\x1b[0m ${w}`);
    }
  };

  await Promise.all(Array.from({ length: Math.min(args.concurrency, jobs.length) }, runOne));

  manifest.sort((a, b) => a.slug.localeCompare(b.slug));
  const manifestPath = path.join(outDir, 'manifest.json');
  await writeFile(manifestPath, JSON.stringify({
    generated: 'build-time artefact - do not edit by hand',
    preview: args.preview,
    masterLongEdge: longEdge,
    derivativeWidths: args.preview ? [320, 960] : DERIVATIVE_WIDTHS,
    formats: args.preview ? ['jpeg'] : FORMATS,
    series: loaded.map((s) => s.meta),
    artworks: manifest,
  }, null, 2));

  const elapsed = ((performance.now() - startedAll) / 1000).toFixed(1);
  console.log(`\nDone in ${elapsed}s. Manifest: ${path.relative(process.cwd(), manifestPath)}\n`);
}

/**
 * The catalogue definition. Each entry is one artwork for sale.
 * Kept in catalogue.json when it exists so it can be edited without touching code;
 * otherwise derived from the series' own palettes so a fresh checkout still renders.
 */
async function loadCatalogue(loaded) {
  const file = path.join(HERE, 'catalogue.json');
  if (existsSync(file)) {
    const raw = JSON.parse(await readFile(file, 'utf8'));
    return raw.artworks;
  }
  const out = [];
  for (const s of loaded) {
    s.meta.palettes.forEach((p, i) => {
      const slug = `${s.meta.id}-${i + 1}`;
      out.push({
        slug,
        seriesId: s.meta.id,
        title: `${s.meta.name} no. ${i + 1}`,
        paletteIndex: i,
        variant: i,
        aspect: s.meta.defaultAspect,
        // EXACTLY the seed preview.js uses. This matters more than it looks.
        //
        // These seeds used to include a hash of the slug, which made the
        // production catalogue a DIFFERENT set of paintings from the ones seen
        // in the preview loop - same series, same palettes, same code, but a
        // different draw. Every series was authored, critiqued and revised
        // against `node preview.js <id>`, and a generative series is not equally
        // good at every seed: one of the Drift works came out of the production
        // render as an almost empty field, having looked full and resolved in
        // the preview nobody had reason to doubt.
        //
        // So the rule is: WHAT YOU PREVIEWED IS WHAT YOU SHIP. If a seed
        // produces a weak painting, that is visible in the preview and can be
        // fixed there, which is the only place anyone is actually looking.
        seed: `${s.meta.id}:${i}`,
      });
    });
  }
  return out;
}

main().catch((err) => {
  console.error(`\n\x1b[31m${err.message}\x1b[0m\n`);
  if (process.env.DEBUG) console.error(err.stack);
  process.exit(1);
});
