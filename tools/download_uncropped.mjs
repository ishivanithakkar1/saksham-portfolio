import { readFile, writeFile } from 'node:fs/promises';
import { existsSync, mkdirSync } from 'node:fs';
import sharp from 'sharp';

async function downloadAll() {
  const list = JSON.parse(await readFile('tools/uncropped_urls.json', 'utf8'));
  const rawDir = 'assets/artwork/instagram-raw';
  
  console.log(`Downloading ${list.length} uncropped images...`);
  const results = [];

  for (const item of list) {
    if (!item.chosenUrl) {
      console.log(`[${item.id}] No URL for ${item.slug}`);
      continue;
    }
    const filename = `post-${String(item.id).padStart(2, '0')}-${item.shortcode}.jpg`;
    const targetPath = `${rawDir}/${filename}`;
    
    try {
      const res = await fetch(item.chosenUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0' }
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      await writeFile(targetPath, buf);

      const meta = await sharp(targetPath).metadata();
      const aspect = (meta.width / meta.height).toFixed(3);
      console.log(`[${item.id}] ${item.slug}: ${meta.width}×${meta.height} (aspect: ${aspect}) -> ${filename}`);
      results.push({
        ...item,
        filename,
        width: meta.width,
        height: meta.height,
        aspect: Number(aspect)
      });
    } catch (e) {
      console.error(`[${item.id}] Error downloading ${item.slug}:`, e.message);
    }
  }

  await writeFile('tools/downloaded_metadata.json', JSON.stringify(results, null, 2));
  console.log('Done downloading uncropped images.');
}

downloadAll().catch(console.error);
