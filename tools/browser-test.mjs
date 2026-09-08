#!/usr/bin/env node
/**
 * Run tests/browser.html in a real headless browser and report the result.
 *
 * WHY THIS IS NOT JUST `chrome --dump-dom`
 *
 * --dump-dom snapshots the DOM at the load event, and these tests are async and
 * finish long after it. The obvious fix, --virtual-time-budget, makes it worse:
 * it advances the clock as fast as the page is idle, so an in-page
 * `setTimeout(..., 20000)` guard fires almost immediately in wall-clock terms
 * while a Web Worker is still doing real CPU work. The test then "times out"
 * having waited no time at all.
 *
 * So the page reports completion out of band: when it is finished it fetches a
 * sentinel URL with the counts in the query string. The dev server logs every
 * request, and this runner watches that log. Real time, no polling of a
 * moving DOM, and no debugging-protocol client to maintain.
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import net from 'node:net';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SENTINEL = '/__tests-complete';

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  `${process.env.LOCALAPPDATA}/Google/Chrome/Application/chrome.exe`,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

const chrome = CHROME_CANDIDATES.find((c) => existsSync(c));
if (!chrome) {
  console.error('\nNo Chrome or Edge found. Set CHROME_PATH.\n');
  process.exit(1);
}

const freePort = () => new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});

const port = await freePort();
const profile = path.join(ROOT, '_shots', '.testprofile');

const server = spawn(process.execPath, [path.join(ROOT, 'serve.js'), '--port', String(port), '--no-open'], {
  cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
});

let log = '';
const done = new Promise((resolve) => {
  const check = (chunk) => {
    log += chunk;
    const m = new RegExp(`${SENTINEL}\\?passed=(\\d+)&failed=(\\d+)&why=(\\S*)`).exec(log);
    if (m) resolve({ passed: Number(m[1]), failed: Number(m[2]), why: decodeURIComponent(m[3] || '') });
  };
  server.stdout.on('data', (d) => check(String(d)));
  server.stderr.on('data', (d) => check(String(d)));
});

// Wait for the server to accept connections.
for (let i = 0; i < 40; i++) {
  const up = await new Promise((r) => {
    const s = net.connect(port, '127.0.0.1');
    s.on('connect', () => { s.destroy(); r(true); });
    s.on('error', () => r(false));
    setTimeout(() => { s.destroy(); r(false); }, 250);
  });
  if (up) break;
  await new Promise((r) => setTimeout(r, 150));
}

const url = `http://127.0.0.1:${port}/tests/browser.html`;
console.log(`\nRunning ${path.basename(url)} in ${path.basename(chrome)}…\n`);

const browser = spawn(chrome, [
  '--headless=new',
  '--disable-gpu',
  '--no-sandbox',
  '--disable-dev-shm-usage',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  `--user-data-dir=${profile}`,
  '--window-size=1200,900',
  // Deliberately NO --virtual-time-budget. These tests need real time.
  url,
], { stdio: 'ignore' });

const TIMEOUT_MS = 180_000;
const result = await Promise.race([
  done,
  new Promise((resolve) => setTimeout(() => resolve(null), TIMEOUT_MS)),
]);

browser.kill();
server.kill();
await rm(profile, { recursive: true, force: true }).catch(() => {});

if (!result) {
  console.error(`\x1b[31mThe page never reported a result within ${TIMEOUT_MS / 1000}s.\x1b[0m`);
  console.error('Requests the server saw:\n');
  console.error(log.split('\n').filter((l) => l.includes('GET')).slice(0, 40).join('\n'));
  process.exit(1);
}

const colour = result.failed === 0 ? '\x1b[32m' : '\x1b[31m';
console.log(`${colour}  ${result.passed} passed, ${result.failed} failed\x1b[0m`);
if (result.why) {
  console.log('');
  for (const f of result.why.split(' ||| ').filter(Boolean)) console.log(`  \x1b[31mFAIL\x1b[0m ${f}`);
}
console.log(`\n  For detail, run the server and open ${SENTINEL.replace(SENTINEL, '/tests/browser.html')} in a browser.\n`);
process.exit(result.failed === 0 ? 0 : 1);
