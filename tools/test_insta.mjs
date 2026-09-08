import { writeFile } from 'node:fs/promises';

async function test() {
  const url = 'https://www.instagram.com/p/DYKP0dCjWpX/';
  // Try with Googlebot
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'
    }
  });
  const text = await res.text();
  console.log('Googlebot status:', res.status, 'length:', text.length);
  await writeFile('C:/Users/Shivani/.gemini/antigravity-ide/brain/1ebf85cf-6b26-4519-8397-aecd36f6a088/scratch/googlebot.html', text);

  // Try with regular browser
  const res2 = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
    }
  });
  const text2 = await res2.text();
  console.log('Browser status:', res2.status, 'length:', text2.length);
  await writeFile('C:/Users/Shivani/.gemini/antigravity-ide/brain/1ebf85cf-6b26-4519-8397-aecd36f6a088/scratch/browser.html', text2);
}

test().catch(console.error);
