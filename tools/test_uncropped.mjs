import { readFile } from 'node:fs/promises';
import sharp from 'sharp';

async function testLine3() {
  const html = await readFile('C:/Users/Shivani/.gemini/antigravity-ide/brain/1ebf85cf-6b26-4519-8397-aecd36f6a088/scratch/googlebot.html', 'utf8');
  const scontent = [...html.matchAll(/(https?:\\\/\\\/[^\s"'>]+scontent[^\s"'>]+|https?:\/\/[^\s"'>]+scontent[^\s"'>]+)/g)]
    .map(m => m[1].replace(/\\\//g, '/').replace(/\\u0026/g, '&').replace(/&amp;/g, '&'));
  
  const uncropped = scontent.find(u => u.includes('687814283_18406479472148260_186117670060909236_n.jpg') && !u.includes('stp=c'));
  console.log('Uncropped candidate:', uncropped);
  if (uncropped) {
    const res = await fetch(uncropped, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    console.log('Status:', res.status);
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      const m = await sharp(buf).metadata();
      console.log('Metadata:', m.width, 'x', m.height, 'aspect:', (m.width / m.height).toFixed(3));
    }
  }
}

testLine3().catch(console.error);
