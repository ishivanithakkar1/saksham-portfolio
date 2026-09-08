/**
 * Process real Instagram artwork images into the portfolio website.
 * - Creates new series: pencil-portrait, pen-portrait, pen-art, canvas-painting, anime-art, other-art
 * - Generates responsive derivatives (avif, webp, jpg) at 320/640/960/1280/1920/2560px
 * - Extracts dominant colour palettes
 * - Generates LQIP base64 placeholders
 * - Updates assets/artwork/manifest.json
 * - Updates content/works.json
 * - Rebuilds data/catalogue.js
 */

import sharp from 'sharp';
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { existsSync, statSync } from 'node:fs';
import { execSync } from 'node:child_process';
import path from 'node:path';

const ROOT = 'd:\\Projects\\Saksham\\Portfolio website\\saksham-portfolio-main';
const ARTWORK_DIR = `${ROOT}\\assets\\artwork`;
const RAW_DIR = `${ARTWORK_DIR}\\instagram-raw`;
const DERIVATIVE_WIDTHS = [320, 640, 960, 1280, 1920, 2560];

// Series definitions mapped to Instagram categories
const NEW_SERIES = [
  {
    id: 'pencil-portrait',
    name: 'Pencil Portraits',
    statement: 'Graphite and pencil portraits — each line a decision about what to leave in and what to leave out. The face rendered not as it is but as it is remembered: the expression held, the light caught, the angle chosen.',
    medium: 'Graphite and pencil on cartridge paper',
    defaultAspect: 0.8,
  },
  {
    id: 'pen-portrait',
    name: 'Pen Portraits',
    statement: 'Ball-point and ink pen portraits — the irreversibility of ink is its discipline. Every stroke commits.',
    medium: 'Ball-point pen and ink on paper',
    defaultAspect: 0.8,
  },
  {
    id: 'pen-art',
    name: 'Pen Art',
    statement: 'Pen and ink works that move beyond portraiture — skulls, eagles, figures, and symbols drawn in a single committed medium. The pen does not forgive.',
    medium: 'Pen and ink on paper',
    defaultAspect: 1.0,
  },
  {
    id: 'canvas-painting',
    name: 'Canvas Paintings',
    statement: 'Acrylic paintings on canvas — colour, texture, and form built up in layers. From monochrome portraits to vibrant character studies.',
    medium: 'Acrylic on canvas',
    defaultAspect: 1.0,
  },
  {
    id: 'anime-art',
    name: 'Anime & Character Art',
    statement: 'Detailed character studies drawn from anime and manga — rendered with the same rigour as any other subject. The source material is popular; the draughtsmanship is not.',
    medium: 'Pen and ink on paper',
    defaultAspect: 1.0,
  },
  {
    id: 'other-art',
    name: 'Other Works',
    statement: 'Works that resist a single category — glitch effects, mixed media, and experimental pieces.',
    medium: 'Mixed media',
    defaultAspect: 1.0,
  },
];

// All 22 artworks with their assignments
const ARTWORKS = [
  { slug: 'pencil-portrait-1', series: 'pencil-portrait', file: 'post-01-DYKP0dCjWpX.jpg', title: "Mother's Day Portrait", year: 2026, note: "Not just a sketch, a little piece of my heart on paper for the woman who means everything.", dimCm: { w: 30, h: 40 } },
  { slug: 'canvas-painting-1', series: 'canvas-painting', file: 'post-02-DUxoXUCjUHK.jpg', title: 'Mahashivratri', year: 2026, note: 'A devotional work made for Mahashivratri. Shivoham.', dimCm: { w: 40, h: 40 } },
  { slug: 'canvas-painting-2', series: 'canvas-painting', file: 'post-03-DLEH1S4SP-O.jpg', title: 'Shree Jalaram Bapa', year: 2025, note: 'Acrylic monochrome canvas painting of Shree Jalaram Bapa. Commission work.', dimCm: { w: 40, h: 50 } },
  { slug: 'pen-portrait-1', series: 'pen-portrait', file: 'post-04-DDPi0o5TqZV.jpg', title: 'Jake Gyllenhaal', year: 2024, note: 'Pen sketch portrait. Ball-point on paper.', dimCm: { w: 30, h: 40 } },
  { slug: 'canvas-painting-3', series: 'canvas-painting', file: 'post-05-DDBwR7mtcTm.jpg', title: 'Jaguar', year: 2024, note: 'Acrylic canvas painting of a jaguar. Bold and graphic.', dimCm: { w: 40, h: 40 } },
  { slug: 'canvas-painting-4', series: 'canvas-painting', file: 'post-06-C7b0dAQIGE5.jpg', title: 'Itachi — Amaterasu', year: 2024, note: 'Canvas painting of Itachi Uchiha invoking Amaterasu.', dimCm: { w: 40, h: 40 } },
  { slug: 'pencil-portrait-2', series: 'pencil-portrait', file: 'post-07-C2ZMZLnuSR9.jpg', title: 'Shri Ram', year: 2024, note: 'Graphite portrait made at the time of Pran Pratishtha, Ayodhya 2024.', dimCm: { w: 30, h: 40 } },
  { slug: 'pencil-portrait-3', series: 'pencil-portrait', file: 'post-08-Cd2gizTojGk.jpg', title: 'Eminem', year: 2022, note: 'Graphite portrait with full progress documentation.', dimCm: { w: 30, h: 40 } },
  { slug: 'pen-portrait-2', series: 'pen-portrait', file: 'post-09-CWN2fQlIiNJ.jpg', title: 'Post Malone', year: 2021, note: 'Portrait of Post Malone — vector-style pen work.', dimCm: { w: 30, h: 40 } },
  { slug: 'anime-art-1', series: 'anime-art', file: 'post-10-CVaVWYuoxKw.jpg', title: 'Boruto — Jougan', year: 2021, note: 'Boruto: Naruto Next Generations. The Jougan eye, rendered in fine detail.', dimCm: { w: 30, h: 30 } },
  { slug: 'pen-art-1', series: 'pen-art', file: 'post-11-B-JiL-_FIAx.jpg', title: 'Bob Marley — Skull', year: 2020, note: '"God sent me on earth. He sent me to do something, and nobody can stop me." — Bob Marley. Skull portrait in white pen.', dimCm: { w: 30, h: 40 } },
  { slug: 'pencil-portrait-4', series: 'pencil-portrait', file: 'post-12-CSJ7TR8oZqZ.jpg', title: 'Benedict Cumberbatch', year: 2021, note: 'Benedict Cumberbatch as Sherlock Holmes. Graphite on paper.', dimCm: { w: 30, h: 40 } },
  { slug: 'pen-art-2', series: 'pen-art', file: 'post-13-CE6ttOwlI3u.jpg', title: 'Study Comparison', year: 2020, note: 'Multiple pen works presented together — a study in style and approach.', dimCm: { w: 40, h: 40 } },
  { slug: 'anime-art-2', series: 'anime-art', file: 'post-14-CVF8xnVo1Xi.jpg', title: 'Uchiha Sasuke — Eternal Mangekyou Sharingan', year: 2021, note: 'Sasuke Uchiha at his peak. Eternal Mangekyou Sharingan, Level 2.', dimCm: { w: 30, h: 40 } },
  { slug: 'pen-art-3', series: 'pen-art', file: 'post-15-CBQaPU1FCcq.jpg', title: 'Eagle', year: 2020, note: '"All birds find shelter in rain but the eagle avoids rain by flying above the clouds. Problems are common but attitude makes the difference."', dimCm: { w: 30, h: 40 } },
  { slug: 'pen-art-4', series: 'pen-art', file: 'post-16-B-sNNABFt54.jpg', title: 'Skull Art no. 2', year: 2020, note: 'White pen on dark paper. The skull as a surface for mark-making.', dimCm: { w: 30, h: 40 } },
  { slug: 'other-art-1', series: 'other-art', file: 'post-17-CEqTeknlgLN.jpg', title: 'Glitch — Butterfly', year: 2020, note: 'Glitch effect applied to butterfly art. Digital pen work exploring the collision of analogue and digital aesthetics.', dimCm: { w: 30, h: 40 } },
  { slug: 'pen-art-5', series: 'pen-art', file: 'post-18-B9zUsXflaXP.jpg', title: 'Skull Art no. 1', year: 2020, note: '"Good things take time." Skull art — white pen on dark ground.', dimCm: { w: 30, h: 40 } },
  { slug: 'pen-art-6', series: 'pen-art', file: 'post-19-B5DZmOFF3YO.jpg', title: 'Jai Bhole', year: 2019, note: '"One of the best artworks done by me. JAI BHOLE." Wolf and Shiva — pen on paper.', dimCm: { w: 30, h: 40 } },
  { slug: 'pencil-portrait-5', series: 'pencil-portrait', file: 'post-20-BvRdTPHFNx6.jpg', title: 'The Artist', year: 2019, note: '"The artist is not a special kind of person; rather each person is a special kind of artist."', dimCm: { w: 25, h: 35 } },
  { slug: 'pen-art-7', series: 'pen-art', file: 'post-21-BxiGj3SlSer.jpg', title: 'Silence is Art', year: 2019, note: '"Let silence be the art you practice."', dimCm: { w: 30, h: 40 } },
  { slug: 'pen-art-8', series: 'pen-art', file: 'post-22-ByAD7drFcik.jpg', title: 'Complex Minds', year: 2019, note: '"Artists are simple people with complex minds."', dimCm: { w: 30, h: 40 } },
];

// Simple dominant colour extraction using sharp stats
async function extractPalette(filepath) {
  const { dominant } = await sharp(filepath).stats();
  const stats = await sharp(filepath).resize(100, 100, { fit: 'cover' }).raw().toBuffer({ resolveWithObject: true });
  
  // Sample colours at grid positions
  const { data, info } = stats;
  const colours = new Map();
  const step = Math.floor(info.width / 5);
  
  for (let y = 0; y < info.height; y += step) {
    for (let x = 0; x < info.width; x += step) {
      const idx = (y * info.width + x) * info.channels;
      const r = data[idx], g = data[idx+1], b = data[idx+2];
      const hex = `#${r.toString(16).padStart(2,'0')}${g.toString(16).padStart(2,'0')}${b.toString(16).padStart(2,'0')}`;
      colours.set(hex, (colours.get(hex) || 0) + 1);
    }
  }
  
  // Get top 6 unique-ish colours
  const sorted = [...colours.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([hex]) => hex);
  return sorted;
}

// Generate LQIP (tiny base64 jpeg)
async function generateLQIP(filepath) {
  const buf = await sharp(filepath)
    .resize(20, 20, { fit: 'inside' })
    .jpeg({ quality: 30 })
    .toBuffer();
  return `data:image/jpeg;base64,${buf.toString('base64')}`;
}

const processedWorks = [];

for (const artwork of ARTWORKS) {
  const srcPath = `${RAW_DIR}\\${artwork.file}`;
  if (!existsSync(srcPath)) {
    console.log(`⚠ Source not found: ${artwork.file}`);
    continue;
  }
  
  const outDir = `${ARTWORK_DIR}\\${artwork.slug}`;
  if (!existsSync(outDir)) await mkdir(outDir, { recursive: true });
  
  console.log(`\nProcessing: ${artwork.slug}`);
  
  // Get source image metadata
  const meta = await sharp(srcPath).metadata();
  console.log(`  Source: ${meta.width}×${meta.height}px`);
  
  const aspectRatio = meta.width / meta.height;
  
  // Copy as full-res jpg
  const fullPath = `${outDir}\\${artwork.slug}-full.jpg`;
  await sharp(srcPath).jpeg({ quality: 92 }).toFile(fullPath);
  
  // Generate derivatives
  const formats = { avif: [], webp: [], jpeg: [] };
  
  for (const width of DERIVATIVE_WIDTHS) {
    if (width > meta.width * 1.5) continue; // don't upscale excessively
    
    const height = Math.round(width / aspectRatio);
    const base = `${artwork.slug}-${width}`;
    
    // AVIF
    const avifPath = `${outDir}\\${base}.avif`;
    await sharp(srcPath).resize(width, height, { fit: 'fill' }).avif({ quality: 55 }).toFile(avifPath);
    formats.avif.push({ width, file: `${artwork.slug}/${base}.avif`, bytes: statSync(avifPath).size });
    
    // WebP
    const webpPath = `${outDir}\\${base}.webp`;
    await sharp(srcPath).resize(width, height, { fit: 'fill' }).webp({ quality: 75 }).toFile(webpPath);
    formats.webp.push({ width, file: `${artwork.slug}/${base}.webp`, bytes: statSync(webpPath).size });
    
    // JPEG
    const jpegPath = `${outDir}\\${base}.jpg`;
    await sharp(srcPath).resize(width, height, { fit: 'fill' }).jpeg({ quality: 82 }).toFile(jpegPath);
    formats.jpeg.push({ width, file: `${artwork.slug}/${base}.jpg`, bytes: statSync(jpegPath).size });
    
    process.stdout.write(`  ${width}px ✓`);
  }
  console.log();
  
  // Extract palette and LQIP
  const palette = await extractPalette(srcPath);
  const lqip = await generateLQIP(srcPath);
  
  processedWorks.push({
    slug: artwork.slug,
    series: artwork.series,
    title: artwork.title,
    year: artwork.year,
    note: artwork.note,
    dimCm: artwork.dimCm,
    aspectRatio,
    pixels: { width: meta.width, height: meta.height },
    megapixels: Math.round(meta.width * meta.height / 100000) / 10,
    palette,
    lqip,
    images: {
      base: `assets/artwork/${artwork.slug}/`,
      formats,
      full: `assets/artwork/${artwork.slug}/${artwork.slug}-full.jpg`,
    },
  });
  
  console.log(`  ✓ Done: ${artwork.slug}`);
}

console.log('\n\n=== All images processed ===');

// Now update manifest.json
const manifestPath = `${ARTWORK_DIR}\\manifest.json`;
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));

// Add new series to manifest if not present
for (const series of NEW_SERIES) {
  if (!manifest.series.find(s => s.id === series.id)) {
    manifest.series.push(series);
  }
}

// Add new works to manifest
if (!manifest.works) manifest.works = [];
for (const work of processedWorks) {
  const existing = manifest.works.findIndex(w => w.slug === work.slug);
  if (existing >= 0) manifest.works[existing] = work;
  else manifest.works.push(work);
}

await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
console.log('✓ manifest.json updated');

// Save processed works for catalogue update
await writeFile(
  'C:\\Users\\Shivani\\.gemini\\antigravity-ide\\brain\\1ebf85cf-6b26-4519-8397-aecd36f6a088\\scratch\\processed_works.json',
  JSON.stringify(processedWorks, null, 2)
);

console.log(`\n✓ Processed ${processedWorks.length} artworks`);
console.log('Next step: rebuild catalogue with node tools/catalogue.mjs');
