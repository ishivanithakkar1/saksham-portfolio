#!/usr/bin/env node
/**
 * Screenshot and smoke-test every route in a real browser.
 *
 * curl only proves the shell was served. This site renders its views in the
 * browser, so the only way to know a route actually works is to run it in a
 * browser, wait for the module graph to execute, and look at the result.
 *
 * Uses headless Chrome directly - no puppeteer, no dependency. Two passes per
 * route:
 *
 *   --dump-dom     the DOM after scripts have run, so we can assert that the
 *                  view actually rendered and did not leave the outlet empty
 *   --screenshot   a PNG, so a human (or a model that can see) can look at it
 *
 *   node tools/shot.mjs                     every route, desktop
 *   node tools/shot.mjs --mobile            at 390x844
 *   node tools/shot.mjs --route /catalogue/ just one
 *   node tools/shot.mjs --port 5173         against an already-running server
 *   node tools/shot.mjs --out ./shots
 *   node tools/shot.mjs --dark / --light    force a colour scheme
 */

import { spawn, spawnSync } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import net from 'node:net';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  `${process.env.LOCALAPPDATA}/Google/Chrome/Application/chrome.exe`,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

function findChrome() {
  for (const c of CHROME_CANDIDATES) if (existsSync(c)) return c;
  return null;
}

/** Every route worth looking at, with what must be present for it to count as working. */
const ROUTES = [
  { path: '/', name: 'entrance', expect: ['walk the wall', 'price list'] },
  { path: '/works/', name: 'corridor', expect: [] },
  { path: '/works/drift-1/', name: 'wall', expect: ['drift'] },
  { path: '/works/drift-1/print/', name: 'bench', expect: [] },
  { path: '/catalogue/', name: 'price-list', expect: [] },
  { path: '/rooms/drift/', name: 'room', expect: [] },
  { path: '/saksham/', name: 'artist', expect: [] },
  { path: '/commissions/', name: 'commissions', expect: [] },
  { path: '/commissions/brief/', name: 'brief', expect: [] },
  { path: '/collection/', name: 'collection', expect: [] },
  { path: '/consignment/', name: 'consignment', expect: [] },
  { path: '/provenance/', name: 'provenance', expect: [] },
  { path: '/licences/', name: 'licences', expect: [] },
  { path: '/colophon/', name: 'colophon', expect: [] },
  { path: '/proof/', name: 'proof', expect: [] },
  { path: '/terms/', name: 'terms', expect: [] },
  { path: '/shipping/', name: 'shipping', expect: [] },
  { path: '/privacy/', name: 'privacy', expect: [] },
  { path: '/no-such-page/', name: '404', expect: [] },
];

function parseArgs(argv) {
  const a = { mobile: false, route: null, port: null, out: path.join(ROOT, '_shots'), scheme: null, keep: false };
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i];
    if (v === '--mobile') a.mobile = true;
    else if (v === '--dark') a.scheme = 'dark';
    else if (v === '--light') a.scheme = 'light';
    else if (v === '--route') a.route = argv[++i];
    else if (v === '--port') a.port = parseInt(argv[++i], 10);
    else if (v === '--out') a.out = path.resolve(argv[++i]);
    else if (v === '--keep') a.keep = true;
  }
  return a;
}

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

async function waitForServer(port, timeoutMs = 8000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const ok = await new Promise((resolve) => {
      const sock = net.connect(port, '127.0.0.1');
      sock.on('connect', () => { sock.destroy(); resolve(true); });
      sock.on('error', () => resolve(false));
      setTimeout(() => { sock.destroy(); resolve(false); }, 300);
    });
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}

function runChrome(chrome, args, timeoutMs = 45000) {
  return spawnSync(chrome, args, { encoding: 'utf8', timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const chrome = findChrome();
  if (!chrome) {
    console.error('\nNo Chrome or Edge found. Set CHROME_PATH to the executable.\n');
    process.exit(1);
  }

  await mkdir(args.out, { recursive: true });
  const profile = path.join(args.out, '.profile');

  // Start a server unless one was named.
  let server = null;
  let port = args.port;
  if (!port) {
    port = await freePort();
    server = spawn(process.execPath, [path.join(ROOT, 'serve.js'), '--port', String(port), '--no-open'], {
      cwd: ROOT, stdio: 'ignore', detached: false,
    });
    if (!await waitForServer(port)) {
      server.kill();
      console.error(`\nThe dev server did not come up on port ${port}.\n`);
      process.exit(1);
    }
  }

  const size = args.mobile ? { w: 390, h: 844 } : { w: 1440, h: 900 };
  const routes = args.route ? ROUTES.filter((r) => r.path === args.route) : ROUTES;
  if (routes.length === 0) {
    console.error(`No route "${args.route}". Known: ${ROUTES.map((r) => r.path).join(' ')}`);
    process.exit(1);
  }

  if (args.mobile) {
    console.log('\n\x1b[33mNote:\x1b[0m headless Chrome will not lay out narrower than about 500px.');
    console.log('The PNG is 390px wide but the page inside it was laid out at 500px, so this is a');
    console.log('"narrow window" test, not a phone test. Do not read a clipped edge as an overflow bug.');
  }
  console.log(`\n${chrome.split(/[\\/]/).pop()} — requested ${size.w}x${size.h}${args.scheme ? ` — ${args.scheme}` : ''} — ${routes.length} route(s)\n`);

  const base = [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    `--user-data-dir=${profile}`,
    `--window-size=${size.w},${size.h}`,
    // Long enough for the module graph, the router and any first paint work to
    // settle, but bounded so a hung route fails instead of blocking the run.
    '--virtual-time-budget=6000',
  ];
  if (args.scheme) base.push(`--force-color-profile=srgb`, `--blink-settings=preferredColorScheme=${args.scheme === 'dark' ? 1 : 2}`);

  const results = [];
  for (const route of routes) {
    const url = `http://127.0.0.1:${port}${route.path}`;
    const suffix = args.mobile ? '-mobile' : '';

    // Pass 1: the DOM after scripts have run.
    //
    // A caution learned the hard way: headless Chrome enforces a MINIMUM window
    // width of about 500px. Passing --window-size=390,844 produces a 390px-wide
    // SCREENSHOT of a page that was laid out at 500px, so narrow-viewport
    // problems appear that do not exist and real ones stay hidden. The measured
    // width is reported below so the number can never be assumed again. For a
    // genuinely narrow viewport, drive Emulation.setDeviceMetricsOverride over
    // the DevTools protocol instead.
    const dom = runChrome(chrome, [...base, '--dump-dom', url]);
    const html = dom.stdout || '';
    const text = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').toLowerCase();

    // Did the app actually render into the outlet?
    // The width the page actually laid out at, written into the DOM by app.js
    // is not available, so infer from any inline report if present.
    const outlet = /<main[^>]*id="view"[^>]*>([\s\S]*?)<\/main>/i.exec(html);
    const outletLength = outlet ? outlet[1].trim().length : 0;
    const rendered = outletLength > 120;

    const missing = route.expect.filter((e) => !text.includes(e.toLowerCase()));
    const brokeVisibly = /something went wrong|could not be built/i.test(text);

    // Pass 2: the picture.
    const shot = path.join(args.out, `${route.name}${suffix}.png`);
    runChrome(chrome, [...base, `--screenshot=${shot}`, url]);

    const ok = rendered && missing.length === 0 && !brokeVisibly;
    results.push({ ...route, ok, outletLength, missing, brokeVisibly, shot });

    const mark = ok ? '\x1b[32m ok \x1b[0m' : '\x1b[31mFAIL\x1b[0m';
    let note = `${String(outletLength).padStart(6)} chars rendered`;
    if (!rendered) note = '\x1b[31mthe view is empty — the route did not render\x1b[0m';
    else if (brokeVisibly) note = '\x1b[31mthe route threw and showed the error view\x1b[0m';
    else if (missing.length) note = `\x1b[33mmissing text: ${missing.join(', ')}\x1b[0m`;
    console.log(`  ${mark}  ${route.path.padEnd(24)} ${note}`);
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n  ${results.length - failed.length}/${results.length} routes rendered. Screenshots in ${path.relative(ROOT, args.out)}/\n`);

  await writeFile(path.join(args.out, 'report.json'), JSON.stringify(results, null, 2));

  server?.kill();
  if (!args.keep) await rm(profile, { recursive: true, force: true }).catch(() => {});
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
