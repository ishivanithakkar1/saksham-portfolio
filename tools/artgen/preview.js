#!/usr/bin/env node
/**
 * Fast visual iteration loop for series authors.
 *
 * Renders a series at low resolution straight to PNG so you can look at it,
 * change something, and look again in a few seconds. This is deliberately
 * separate from render.js: the production path writes six widths in three
 * formats plus a 16-bit master, which is far too slow to iterate against.
 *
 *   node preview.js drift                    every palette, 760px, side by side
 *   node preview.js drift --size 1200        larger
 *   node preview.js drift --palette 2        just one palette
 *   node preview.js drift --seeds 6          six different seeds of one palette
 *   node preview.js --all                    one image per series, contact sheet
 *   node preview.js drift --out ./look       where to write (default ./_preview)
 *
 * Output goes to tools/artgen/_preview/ which is git-ignored scratch space.
 */

import { readdir, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

import { makeRng, hashString } from './lib/rng.js';
import { makeNoise } from './lib/noise.js';
import { makeRamp } from './lib/color.js';
import { Surface } from './lib/surface.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const a = { series: null, size: 760, palette: null, seeds: 0, all: false, out: path.join(HERE, '_preview'), grid: true };
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i];
    if (v === '--all') a.all = true;
    else if (v === '--size') a.size = parseInt(argv[++i], 10);
    else if (v === '--palette') a.palette = parseInt(argv[++i], 10);
    else if (v === '--seeds') a.seeds = parseInt(argv[++i], 10);
    else if (v === '--out') a.out = path.resolve(argv[++i]);
    else if (v === '--no-grid') a.grid = false;
    else if (v.startsWith('--')) { console.error(`Unknown flag ${v}`); process.exit(1); }
    else a.series = v;
  }
  if (!a.series && !a.all) { console.error('Usage: node preview.js <series-id> [--size N] [--palette N] [--seeds N]\n   or: node preview.js --all'); process.exit(1); }
  return a;
}

async function loadOne(id) {
  const file = path.join(HERE, 'series', `${id}.js`);
  if (!existsSync(file)) {
    const available = existsSync(path.join(HERE, 'series'))
      ? (await readdir(path.join(HERE, 'series'))).filter((f) => f.endsWith('.js')).map((f) => f.replace(/\.js$/, ''))
      : [];
    throw new Error(`No series "${id}".${available.length ? ` Available: ${available.join(', ')}` : ' The series directory is empty.'}`);
  }
  const mod = await import(new URL(`./series/${id}.js`, import.meta.url).href);
  if (typeof mod.paint !== 'function') throw new Error(`series/${id}.js does not export paint()`);
  if (!mod.meta) throw new Error(`series/${id}.js does not export meta`);
  return mod;
}

function paintOne(mod, { seed, paletteIndex, longEdge, variant = 0 }) {
  const aspect = mod.meta.defaultAspect ?? 0.75;
  const width = aspect >= 1 ? longEdge : Math.round(longEdge * aspect);
  const height = aspect >= 1 ? Math.round(longEdge / aspect) : longEdge;
  const palettes = mod.meta.palettes ?? [{ name: 'default', colors: ['#111111', '#dddddd'] }];
  const palette = palettes[paletteIndex % palettes.length];
  const surface = new Surface(width, height);
  const ctx = {
    rng: makeRng(seed),
    noise: makeNoise(seed + ':noise'),
    palette: { ...palette, ramp: makeRamp(palette.colors) },
    S: Math.min(width, height) / 1000,
    width, height, variant, seed,
    progress: () => {},
  };
  const t0 = performance.now();
  mod.paint(surface, ctx);
  return { surface, ms: performance.now() - t0, palette, width, height };
}

/** Lay several surfaces out in a row with a margin, for side-by-side comparison. */
function contactSheet(items, { gap = 24, bg = 0.08 } = {}) {
  const h = Math.max(...items.map((i) => i.surface.height));
  const w = items.reduce((s, i) => s + i.surface.width, 0) + gap * (items.length + 1);
  const sheet = new Surface(w, h + gap * 2);
  sheet.fill({ r: bg, g: bg, b: bg });
  let x = gap;
  for (const it of items) {
    const s = it.surface;
    for (let y = 0; y < s.height; y++) {
      for (let xx = 0; xx < s.width; xx++) {
        const si = (y * s.width + xx) * 3;
        const di = ((y + gap) * w + x + xx) * 3;
        sheet.data[di] = s.data[si];
        sheet.data[di + 1] = s.data[si + 1];
        sheet.data[di + 2] = s.data[si + 2];
      }
    }
    x += s.width + gap;
  }
  return sheet;
}

async function writePng(surface, file, rng) {
  let sharp;
  try { const m = await import('sharp'); sharp = m.default ?? m; }
  catch { throw new Error('sharp is needed to write previews. Run: cd tools/artgen && npm install'); }
  const px = surface.toSRGB8(rng);
  await sharp(Buffer.from(px.buffer, px.byteOffset, px.byteLength), {
    raw: { width: surface.width, height: surface.height, channels: 3 },
  }).png({ compressionLevel: 6 }).toFile(file);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  await mkdir(args.out, { recursive: true });

  if (args.all) {
    const dir = path.join(HERE, 'series');
    const ids = existsSync(dir) ? (await readdir(dir)).filter((f) => f.endsWith('.js') && !f.startsWith('_')).map((f) => f.replace(/\.js$/, '')) : [];
    if (!ids.length) { console.error('No series to preview.'); process.exit(1); }
    const items = [];
    for (const id of ids) {
      const mod = await loadOne(id);
      const r = paintOne(mod, { seed: `${id}:0`, paletteIndex: 0, longEdge: Math.round(args.size * 0.7) });
      items.push(r);
      console.log(`  ${id.padEnd(18)} ${r.width}x${r.height}  ${(r.ms / 1000).toFixed(1)}s  ${r.palette.name}`);
    }
    const sheet = contactSheet(items);
    const file = path.join(args.out, 'all-series.png');
    await writePng(sheet, file, makeRng('preview'));
    console.log(`\nWrote ${file}\n`);
    return;
  }

  const mod = await loadOne(args.series);
  const palettes = mod.meta.palettes ?? [{ name: 'default' }];
  const items = [];

  if (args.seeds > 0) {
    const pi = args.palette ?? 0;
    for (let i = 0; i < args.seeds; i++) {
      const seed = `${args.series}:seed${i}:${hashString(String(i))}`;
      const r = paintOne(mod, { seed, paletteIndex: pi, longEdge: args.size, variant: i });
      items.push(r);
      console.log(`  seed ${i}  ${r.width}x${r.height}  ${(r.ms / 1000).toFixed(1)}s`);
    }
  } else {
    const indices = args.palette != null ? [args.palette] : palettes.map((_, i) => i);
    for (const pi of indices) {
      const r = paintOne(mod, { seed: `${args.series}:${pi}`, paletteIndex: pi, longEdge: args.size, variant: pi });
      items.push(r);
      const st = r.surface.stats();
      console.log(`  palette ${pi} "${r.palette.name}"  ${r.width}x${r.height}  ${(r.ms / 1000).toFixed(1)}s  mean ${st.mean.toFixed(3)}  clipped ${st.clippedHighPct.toFixed(1)}%${st.nonFinite ? `  \x1b[31m${st.nonFinite} NaN\x1b[0m` : ''}`);
    }
  }

  const rng = makeRng('preview-dither');
  if (items.length === 1 || !args.grid) {
    for (let i = 0; i < items.length; i++) {
      const file = path.join(args.out, `${args.series}${items.length > 1 ? `-${i}` : ''}.png`);
      await writePng(items[i].surface, file, rng);
      console.log(`\nWrote ${file}`);
    }
  } else {
    const file = path.join(args.out, `${args.series}.png`);
    await writePng(contactSheet(items), file, rng);
    console.log(`\nWrote ${file}`);
  }
  console.log('');
}

main().catch((e) => { console.error(`\n\x1b[31m${e.message}\x1b[0m\n`); process.exit(1); });
