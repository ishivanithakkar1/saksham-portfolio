import { readFile, writeFile } from 'node:fs/promises';
import sharp from 'sharp';

async function fetchAllExactUncropped() {
  const imageUrls = JSON.parse(await readFile('C:/Users/Shivani/.gemini/antigravity-ide/brain/1ebf85cf-6b26-4519-8397-aecd36f6a088/scratch/image_urls.json', 'utf8'));
  const rawDir = 'assets/artwork/instagram-raw';

  console.log(`Processing ${imageUrls.length} posts for exact uncropped images...`);

  for (let i = 0; i < imageUrls.length; i++) {
    const post = imageUrls[i];
    // Extract image ID (e.g. 687814283 from .../687814283_...)
    const idMatch = post.imageUrl.match(/\/(\d+)_/);
    if (!idMatch) {
      console.log(`[${post.index}] Could not extract image ID from ${post.imageUrl}`);
      continue;
    }
    const imageId = idMatch[1];
    const postUrl = `https://www.instagram.com/p/${post.shortcode}/`;

    console.log(`[${post.index}] Fetching ${post.shortcode} (Image ID: ${imageId})...`);
    
    let uncroppedUrl = null;
    try {
      const res = await fetch(postUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' }
      });
      const html = await res.text();
      const scontent = [...html.matchAll(/(https?:\\\/\\\/[^\s"'>]+scontent[^\s"'>]+|https?:\/\/[^\s"'>]+scontent[^\s"'>]+)/g)]
        .map(m => m[1].replace(/\\\//g, '/').replace(/\\u0026/g, '&').replace(/&amp;/g, '&'));
      
      const idMatches = scontent.filter(u => u.includes(imageId));
      const uncropped = idMatches.filter(u => !u.includes('stp=c'));
      uncroppedUrl = uncropped[0] || idMatches[0];
    } catch (e) {
      console.error(`  Fetch error:`, e.message);
    }

    if (!uncroppedUrl) {
      console.log(`  ⚠ Fallback to original url`);
      uncroppedUrl = post.imageUrl.replace(/&amp;/g, '&');
    }

    // Download image
    const filename = `post-${String(post.index).padStart(2, '0')}-${post.shortcode}.jpg`;
    const targetPath = `${rawDir}/${filename}`;

    try {
      const dl = await fetch(uncroppedUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (dl.ok) {
        const buf = Buffer.from(await dl.arrayBuffer());
        await writeFile(targetPath, buf);
        const meta = await sharp(targetPath).metadata();
        const aspect = (meta.width / meta.height).toFixed(3);
        console.log(`  ✓ Downloaded ${filename}: ${meta.width}×${meta.height} (aspect: ${aspect}, ${buf.length} bytes)`);
      } else {
        console.error(`  ✗ Download failed: HTTP ${dl.status}`);
      }
    } catch (e) {
      console.error(`  ✗ Download error:`, e.message);
    }

    await new Promise(r => setTimeout(r, 600));
  }
}

fetchAllExactUncropped().catch(console.error);
