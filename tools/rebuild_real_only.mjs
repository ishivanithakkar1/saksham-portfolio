/**
 * Complete rebuild:
 * 1. Process all 22 uncropped Instagram artworks into assets/artwork/<slug>/
 *    - Generate responsive derivatives matching the EXACT uncropped aspect ratios
 *    - Compute true dimensions in cm:
 *      * Portrait / Square: 70cm tall, width = round(70 * aspect)
 *      * Landscape: 80cm wide, height = round(80 / aspect)
 *    - Extract dominant color palettes and LQIP
 * 2. Update manifest.json with ONLY the 22 real artworks and 6 real series
 * 3. Update content/works.json with ONLY the real artworks and their series rooms
 * 4. Run catalogue.mjs
 */

import sharp from 'sharp';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';

const ROOT = 'd:\\Projects\\Saksham\\Portfolio website\\saksham-portfolio-main';
const ARTWORK_DIR = path.join(ROOT, 'assets/artwork');
const RAW_DIR = path.join(ARTWORK_DIR, 'instagram-raw');
const MANIFEST_PATH = path.join(ARTWORK_DIR, 'manifest.json');
const WORKS_JSON_PATH = path.join(ROOT, 'content/works.json');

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

const ARTWORKS = [
  { slug: 'pencil-portrait-1', seriesId: 'pencil-portrait', file: 'post-01-DYKP0dCjWpX.jpg', title: "Mother's Day Portrait", year: 2026, note: "Not just a sketch, a little piece of my heart on paper for the woman who means everything." },
  { slug: 'canvas-painting-1', seriesId: 'canvas-painting', file: 'post-02-DUxoXUCjUHK.jpg', title: 'Mahashivratri', year: 2026, note: 'A devotional work made for Mahashivratri. Shivoham.' },
  { slug: 'canvas-painting-2', seriesId: 'canvas-painting', file: 'post-03-DLEH1S4SP-O.jpg', title: 'Shree Jalaram Bapa', year: 2025, note: 'Acrylic monochrome canvas painting of Shree Jalaram Bapa. Commission work.' },
  { slug: 'pen-portrait-1', seriesId: 'pen-portrait', file: 'post-04-DDPi0o5TqZV.jpg', title: 'Jake Gyllenhaal', year: 2024, note: 'Pen sketch portrait. Ball-point on paper.' },
  { slug: 'canvas-painting-3', seriesId: 'canvas-painting', file: 'post-05-DDBwR7mtcTm.jpg', title: 'Jaguar', year: 2024, note: 'Acrylic canvas painting of a jaguar. Bold and graphic.' },
  { slug: 'canvas-painting-4', seriesId: 'canvas-painting', file: 'post-06-C7b0dAQIGE5.jpg', title: 'Itachi — Amaterasu', year: 2024, note: 'Canvas painting of Itachi Uchiha invoking Amaterasu.' },
  { slug: 'pencil-portrait-2', seriesId: 'pencil-portrait', file: 'post-07-C2ZMZLnuSR9.jpg', title: 'Shri Ram', year: 2024, note: 'Graphite portrait made at the time of Pran Pratishtha, Ayodhya 2024.' },
  { slug: 'pencil-portrait-3', seriesId: 'pencil-portrait', file: 'post-08-Cd2gizTojGk.jpg', title: 'Eminem', year: 2022, note: 'Graphite portrait with full progress documentation.' },
  { slug: 'pen-portrait-2', seriesId: 'pen-portrait', file: 'post-09-CWN2fQlIiNJ.jpg', title: 'Post Malone', year: 2021, note: 'Portrait of Post Malone — vector-style pen work.' },
  { slug: 'anime-art-1', seriesId: 'anime-art', file: 'post-10-CVaVWYuoxKw.jpg', title: 'Boruto — Jougan', year: 2021, note: 'Boruto: Naruto Next Generations. The Jougan eye, rendered in fine detail.' },
  { slug: 'pen-art-1', seriesId: 'pen-art', file: 'post-11-B-JiL-_FIAx.jpg', title: 'Bob Marley — Skull', year: 2020, note: '"God sent me on earth. He sent me to do something, and nobody can stop me." — Bob Marley. Skull portrait in white pen.' },
  { slug: 'pencil-portrait-4', seriesId: 'pencil-portrait', file: 'post-12-CSJ7TR8oZqZ.jpg', title: 'Benedict Cumberbatch', year: 2021, note: 'Benedict Cumberbatch as Sherlock Holmes. Graphite on paper.' },
  { slug: 'pen-art-2', seriesId: 'pen-art', file: 'post-13-CE6ttOwlI3u.jpg', title: 'Study Comparison', year: 2020, note: 'Multiple pen works presented together — a study in style and approach.' },
  { slug: 'anime-art-2', seriesId: 'anime-art', file: 'post-14-CVF8xnVo1Xi.jpg', title: 'Sasuke — Eternal Mangekyou Sharingan', year: 2021, note: 'Sasuke Uchiha at his peak. Eternal Mangekyou Sharingan, Level 2.' },
  { slug: 'pen-art-3', seriesId: 'pen-art', file: 'post-15-CBQaPU1FCcq.jpg', title: 'Eagle', year: 2020, note: '"All birds find shelter in rain but the eagle avoids rain by flying above the clouds. Problems are common but attitude makes the difference."' },
  { slug: 'pen-art-4', seriesId: 'pen-art', file: 'post-16-B-sNNABFt54.jpg', title: 'Skull Art no. 2', year: 2020, note: 'White pen on dark paper. The skull as a surface for mark-making.' },
  { slug: 'other-art-1', seriesId: 'other-art', file: 'post-17-CEqTeknlgLN.jpg', title: 'Glitch — Butterfly', year: 2020, note: 'Glitch effect applied to butterfly art. Digital pen work exploring the collision of analogue and digital aesthetics.' },
  { slug: 'pen-art-5', seriesId: 'pen-art', file: 'post-18-B9zUsXflaXP.jpg', title: 'Skull Art no. 1', year: 2020, note: '"Good things take time." Skull art — white pen on dark ground.' },
  { slug: 'pen-art-6', seriesId: 'pen-art', file: 'post-19-B5DZmOFF3YO.jpg', title: 'Jai Bhole', year: 2019, note: '"One of the best artworks done by me. JAI BHOLE." Wolf and Shiva — pen on paper.' },
  { slug: 'pencil-portrait-5', seriesId: 'pencil-portrait', file: 'post-20-BvRdTPHFNx6.jpg', title: 'The Artist', year: 2019, note: '"The artist is not a special kind of person; rather each person is a special kind of artist."' },
  { slug: 'pen-art-7', seriesId: 'pen-art', file: 'post-21-BxiGj3SlSer.jpg', title: 'Silence is Art', year: 2019, note: '"Let silence be the art you practice."' },
  { slug: 'pen-art-8', seriesId: 'pen-art', file: 'post-22-ByAD7drFcik.jpg', title: 'Complex Minds', year: 2019, note: '"Artists are simple people with complex minds."' },
];

function rgbToOklch(r, g, b) {
  // Approximate conversion for palette weights
  const max = Math.max(r, g, b) / 255;
  const min = Math.min(r, g, b) / 255;
  const lightness = Number(((max + min) / 2).toFixed(3));
  const chroma = Number((max - min).toFixed(3));
  let hue = 0;
  if (chroma > 0) {
    if (max === r / 255) hue = ((g - b) / 255 / chroma) % 6;
    else if (max === g / 255) hue = (b - r) / 255 / chroma + 2;
    else hue = (r - g) / 255 / chroma + 4;
    hue = Math.round(hue * 60);
    if (hue < 0) hue += 360;
  }
  return { lightness, chroma, hue };
}

async function extractPalette(filepath) {
  const { dominant } = await sharp(filepath).stats();
  const stats = await sharp(filepath).resize(60, 60, { fit: 'cover' }).raw().toBuffer({ resolveWithObject: true });
  const { data, info } = stats;
  const colours = new Map();
  const step = Math.floor(info.width / 4);

  for (let y = 0; y < info.height; y += step) {
    for (let x = 0; x < info.width; x += step) {
      const idx = (y * info.width + x) * info.channels;
      const r = data[idx], g = data[idx+1], b = data[idx+2];
      const hex = `#${r.toString(16).padStart(2,'0')}${g.toString(16).padStart(2,'0')}${b.toString(16).padStart(2,'0')}`;
      colours.set(hex, { count: (colours.get(hex)?.count || 0) + 1, r, g, b });
    }
  }

  const sorted = [...colours.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 6);
  const total = sorted.reduce((s, e) => s + e[1].count, 0) || 1;

  return sorted.map(([hex, { count, r, g, b }]) => {
    const oklch = rgbToOklch(r, g, b);
    return {
      hex,
      weight: Number((count / total).toFixed(2)),
      hue: oklch.hue,
      chroma: oklch.chroma,
      lightness: oklch.lightness,
    };
  });
}

async function generateLQIP(filepath) {
  const buf = await sharp(filepath)
    .resize(20, 20, { fit: 'inside' })
    .jpeg({ quality: 30 })
    .toBuffer();
  return `data:image/jpeg;base64,${buf.toString('base64')}`;
}

async function run() {
  console.log('Generating responsive uncropped derivatives...');
  const manifestArtworks = [];
  const editorialWorks = {};

  for (const art of ARTWORKS) {
    const srcPath = path.join(RAW_DIR, art.file);
    if (!existsSync(srcPath)) {
      console.warn(`Missing: ${art.file}`);
      continue;
    }

    const outDir = path.join(ARTWORK_DIR, art.slug);
    await mkdir(outDir, { recursive: true });

    const meta = await sharp(srcPath).metadata();
    const aspect = meta.width / meta.height;

    // Physical sizes in cm:
    // Portrait / Square: 70cm tall, width = round(70 * aspect)
    // Landscape: 80cm wide, height = round(80 / aspect)
    let widthCm, heightCm;
    if (aspect <= 1.05) {
      heightCm = 70;
      widthCm = Math.round(70 * aspect);
    } else {
      widthCm = 80;
      heightCm = Math.round(80 / aspect);
    }

    // Save full uncropped jpeg
    const fullPath = path.join(outDir, `${art.slug}-full.jpg`);
    await sharp(srcPath).jpeg({ quality: 95 }).toFile(fullPath);

    const files = [
      { file: `${art.slug}/${art.slug}-full.jpg`, bytes: statSync(fullPath).size, width: meta.width, height: meta.height }
    ];

    // Responsive derivatives (320, 640, 960)
    const derivativeWidths = [320, 640, 960];
    for (const w of derivativeWidths) {
      const h = Math.round(w / aspect);
      
      const avifPath = path.join(outDir, `${art.slug}-${w}.avif`);
      await sharp(srcPath).resize(w, h).avif({ quality: 65 }).toFile(avifPath);
      files.push({ file: `${art.slug}/${art.slug}-${w}.avif`, bytes: statSync(avifPath).size, width: w, height: h });

      const webpPath = path.join(outDir, `${art.slug}-${w}.webp`);
      await sharp(srcPath).resize(w, h).webp({ quality: 80 }).toFile(webpPath);
      files.push({ file: `${art.slug}/${art.slug}-${w}.webp`, bytes: statSync(webpPath).size, width: w, height: h });

      const jpgPath = path.join(outDir, `${art.slug}-${w}.jpg`);
      await sharp(srcPath).resize(w, h).jpeg({ quality: 85 }).toFile(jpgPath);
      files.push({ file: `${art.slug}/${art.slug}-${w}.jpg`, bytes: statSync(jpgPath).size, width: w, height: h });
    }

    const palette = await extractPalette(srcPath);
    const lqip = await generateLQIP(srcPath);

    manifestArtworks.push({
      slug: art.slug,
      seriesId: art.seriesId,
      title: art.title,
      width: meta.width,
      height: meta.height,
      aspectRatio: Number(aspect.toFixed(4)),
      palette,
      lqip,
      files,
    });

    editorialWorks[art.slug] = {
      title: art.title,
      year: art.year,
      note: art.note,
      dimensionsCm: { width: widthCm, height: heightCm },
      originalMinor: art.seriesId === 'canvas-painting' ? 550_000 : 380_000,
      originalAvailable: true,
      rooms: [art.seriesId],
    };

    console.log(`✓ ${art.slug}: ${meta.width}×${meta.height} -> ${widthCm}×${heightCm}cm (aspect: ${aspect.toFixed(2)})`);
  }

  // 2. Write manifest.json with ONLY Saksham's 22 artworks
  const manifest = {
    generated: new Date().toISOString(),
    fixture: false,
    masterLongEdge: 3600,
    preview: false,
    series: NEW_SERIES,
    artworks: manifestArtworks,
  };
  await writeFile(MANIFEST_PATH, JSON.stringify(manifest, null, 2));
  console.log(`Wrote ${MANIFEST_PATH} with ${manifestArtworks.length} artworks`);

  // 3. Write content/works.json
  const oldWorksJson = JSON.parse(await readFile(WORKS_JSON_PATH, 'utf8'));
  const seriesRooms = NEW_SERIES.map((s) => ({
    slug: s.id,
    name: s.name,
    kind: 'series',
    note: s.statement,
    scaleNote: `${s.name} at true scale.`,
    works: manifestArtworks.filter((w) => w.seriesId === s.id).map((w) => w.slug),
  }));

  const newWorksJson = {
    _comment: oldWorksJson._comment,
    artist: oldWorksJson.artist,
    rooms: seriesRooms,
    works: editorialWorks,
  };
  await writeFile(WORKS_JSON_PATH, JSON.stringify(newWorksJson, null, 2));
  console.log(`Wrote ${WORKS_JSON_PATH}`);
}

run().catch(console.error);
