import { writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import sharp from 'sharp';

const posts = [
  { id: 1, shortcode: 'DYKP0dCjWpX', slug: 'pencil-portrait-1' },
  { id: 2, shortcode: 'DUxoXUCjUHK', slug: 'canvas-painting-1' },
  { id: 3, shortcode: 'DLEH1S4SP-O', slug: 'canvas-painting-2' },
  { id: 4, shortcode: 'DDPi0o5TqZV', slug: 'pen-portrait-1' },
  { id: 5, shortcode: 'DDBwR7mtcTm', slug: 'canvas-painting-3' },
  { id: 6, shortcode: 'C7b0dAQIGE5', slug: 'canvas-painting-4' },
  { id: 7, shortcode: 'C2ZMZLnuSR9', slug: 'pencil-portrait-2' },
  { id: 8, shortcode: 'Cd2gizTojGk', slug: 'pencil-portrait-3' },
  { id: 9, shortcode: 'CWN2fQlIiNJ', slug: 'pen-portrait-2' },
  { id: 10, shortcode: 'CVaVWYuoxKw', slug: 'anime-art-1' },
  { id: 11, shortcode: 'B-JiL-_FIAx', slug: 'pen-art-1' },
  { id: 12, shortcode: 'CSJ7TR8oZqZ', slug: 'pencil-portrait-4' },
  { id: 13, shortcode: 'CE6ttOwlI3u', slug: 'pen-art-2' },
  { id: 14, shortcode: 'CVF8xnVo1Xi', slug: 'anime-art-2' },
  { id: 15, shortcode: 'CBQaPU1FCcq', slug: 'pen-art-3' },
  { id: 16, shortcode: 'B-sNNABFt54', slug: 'pen-art-4' },
  { id: 17, shortcode: 'CEqTeknlgLN', slug: 'other-art-1' },
  { id: 18, shortcode: 'B9zUsXflaXP', slug: 'pen-art-5' },
  { id: 19, shortcode: 'B5DZmOFF3YO', slug: 'pen-art-6' },
  { id: 20, shortcode: 'BvRdTPHFNx6', slug: 'pencil-portrait-5' },
  { id: 21, shortcode: 'BxiGj3SlSer', slug: 'pen-art-7' },
  { id: 22, shortcode: 'ByAD7drFcik', slug: 'pen-art-8' },
];

async function fetchUncroppedForPost(post) {
  const url = `https://www.instagram.com/p/${post.shortcode}/`;
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'
      }
    });
    if (!res.ok) return { ...post, error: `HTTP ${res.status}` };
    const html = await res.text();

    // Find all scontent URLs
    const scontent = [...html.matchAll(/(https?:\\\/\\\/[^\s"'>]+scontent[^\s"'>]+|https?:\/\/[^\s"'>]+scontent[^\s"'>]+)/g)]
      .map(m => m[1].replace(/\\\//g, '/').replace(/\\u0026/g, '&').replace(/&amp;/g, '&'))
      .filter(u => !u.includes('s150x150') && !u.includes('s34x34'));

    // Preferred: without stp=c (uncropped)
    const uncropped = scontent.filter(u => !u.includes('stp=c'));
    const chosen = uncropped[0] || scontent[0];

    return { ...post, chosenUrl: chosen, uncroppedCount: uncropped.length, totalCount: scontent.length };
  } catch (e) {
    return { ...post, error: e.message };
  }
}

async function run() {
  console.log('Fetching all 22 posts with Googlebot UA...');
  const results = [];
  for (const p of posts) {
    const r = await fetchUncroppedForPost(p);
    console.log(`[${r.id}] ${r.slug}: ${r.chosenUrl ? '✓ Found' : '✗ ' + r.error} (uncropped: ${r.uncroppedCount || 0})`);
    results.push(r);
    await new Promise(res => setTimeout(res, 600));
  }

  await writeFile('tools/uncropped_urls.json', JSON.stringify(results, null, 2));
  console.log('Saved tools/uncropped_urls.json');
}

run().catch(console.error);
