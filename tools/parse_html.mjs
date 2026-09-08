import { readFile } from 'node:fs/promises';

async function parse() {
  for (const filename of ['googlebot.html', 'browser.html']) {
    const html = await readFile('C:/Users/Shivani/.gemini/antigravity-ide/brain/1ebf85cf-6b26-4519-8397-aecd36f6a088/scratch/' + filename, 'utf8');
    const scontent = [...html.matchAll(/(https?:\\\/\\\/[^\s"'>]+scontent[^\s"'>]+|https?:\/\/[^\s"'>]+scontent[^\s"'>]+)/g)].map(m => m[1].replace(/\\\//g, '/').replace(/\\u0026/g, '&').replace(/&amp;/g, '&'));
    console.log(filename, 'scontent URLs:', scontent.length);
    [...new Set(scontent)].forEach(u => console.log('  ->', u.substring(0, 130)));
  }
}

parse().catch(console.error);
