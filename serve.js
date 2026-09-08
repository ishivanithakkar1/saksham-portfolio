#!/usr/bin/env node
/**
 * A zero-dependency static server for local development.
 *
 * WHY THIS EXISTS. The site is plain static files, so it is tempting to just open
 * index.html by double-clicking it. That will not work, and the reason is worth
 * knowing:
 *
 *   1. ES modules are fetched with CORS semantics. Over file:// every module has
 *      a null origin, so every import is blocked.
 *   2. More importantly, the Download Studio reads pixels back out of a canvas.
 *      An image loaded from file:// TAINTS the canvas, and getImageData() then
 *      throws a SecurityError. The entire resizing feature is dead over file://.
 *
 * So: serve over http. This script does that with nothing but Node built-ins.
 * In production the site is genuinely static - any host will do, and this file is
 * not deployed.
 *
 *   node serve.js                 http://localhost:5173
 *   node serve.js --port 8080
 *   node serve.js --host 0.0.0.0  expose on the LAN (to test on a real phone)
 *   node serve.js --no-open       do not launch a browser
 */

import { createServer } from 'node:http';
import { createReadStream, statSync, existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.map': 'application/json; charset=utf-8',
  '.pdf': 'application/pdf',
};

function parseArgs(argv) {
  const a = { port: 5173, host: '127.0.0.1', open: true };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--port' || argv[i] === '-p') a.port = parseInt(argv[++i], 10);
    else if (argv[i] === '--host') a.host = argv[++i];
    else if (argv[i] === '--no-open') a.open = false;
    else if (argv[i] === '--help' || argv[i] === '-h') {
      console.log('node serve.js [--port 5173] [--host 127.0.0.1] [--no-open]');
      process.exit(0);
    }
  }
  return a;
}

/**
 * Resolve a URL path to a file inside ROOT, refusing anything that escapes it.
 * Path traversal matters even on a dev server: this machine has the rest of the
 * user's home directory on it.
 */
function resolveSafe(urlPath) {
  let decoded;
  try { decoded = decodeURIComponent(urlPath.split('?')[0].split('#')[0]); }
  catch { return null; }

  // Reject dot-dot segments outright rather than normalising them away. Relying
  // on normalize() to collapse them is safe today only because join() re-anchors
  // the result at ROOT; an explicit refusal does not depend on that, and it also
  // means a request that TRIED to escape gets a 403 instead of silently being
  // served something else. Both separators are checked because %5c decodes to a
  // backslash, which is a path separator on Windows but not on POSIX.
  const segments = decoded.split(/[/\\]+/);
  if (segments.some((s) => s === '..')) return null;
  // A NUL byte can truncate a path inside some syscalls.
  if (decoded.includes('\0')) return null;

  const full = join(ROOT, normalize(decoded));
  // Compare with a trailing separator so a sibling directory such as
  // /srv/site-backup cannot pass a prefix test against /srv/site.
  if (full !== ROOT && !full.startsWith(ROOT + sep)) return null;
  return full;
}

/** Weak ETag from size and mtime - enough to make repeat loads instant. */
function etagFor(stat) {
  return `W/"${stat.size.toString(16)}-${stat.mtimeMs.toString(16)}"`;
}

const args = parseArgs(process.argv.slice(2));

const server = createServer(async (req, res) => {
  const started = Date.now();
  const method = req.method || 'GET';

  const send = (code, headers = {}, body = null) => {
    res.writeHead(code, {
      'Cache-Control': 'no-cache',
      // The site must work under a strict CSP in production; enforcing a
      // comparable one here means violations surface during development rather
      // than after deploy. Kept permissive enough for blob: URLs, which the
      // Download Studio uses to hand the finished render to the browser.
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; " +
        "script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
        "font-src 'self' data:; connect-src 'self' blob: data:; worker-src 'self' blob:; " +
        "frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      ...headers,
    });
    if (body === null || method === 'HEAD') res.end();
    else res.end(body);
    const ms = Date.now() - started;
    const colour = code >= 500 ? 31 : code >= 400 ? 33 : code >= 300 ? 36 : 32;
    console.log(`  \x1b[${colour}m${code}\x1b[0m ${method} ${req.url}  ${ms}ms`);
  };

  if (method !== 'GET' && method !== 'HEAD') return send(405, { Allow: 'GET, HEAD' }, 'Method Not Allowed');

  let filePath = resolveSafe(req.url || '/');
  if (!filePath) return send(403, { 'Content-Type': 'text/plain' }, 'Forbidden');

  // Directory -> index.html
  if (existsSync(filePath) && statSync(filePath).isDirectory()) {
    filePath = join(filePath, 'index.html');
  }

  // SPA fallback: a clean URL like /artwork/tidal-ledger has no file behind it.
  // Anything that is not a real file and does not look like an asset request gets
  // index.html, so the client-side router can take over. Requests that clearly
  // want an asset get a real 404 instead - silently returning HTML for a missing
  // image is how you end up debugging "unexpected token <" for an hour.
  if (!existsSync(filePath)) {
    const looksLikeAsset = extname(filePath) !== '';
    if (looksLikeAsset) {
      return send(404, { 'Content-Type': 'text/plain; charset=utf-8' }, `404 Not Found: ${req.url}`);
    }
    filePath = join(ROOT, 'index.html');
    if (!existsSync(filePath)) {
      return send(404, { 'Content-Type': 'text/html; charset=utf-8' },
        '<!doctype html><meta charset=utf-8><title>No index.html</title>' +
        '<body style="font:16px system-ui;padding:3rem;max-width:40rem">' +
        '<h1>No index.html yet</h1><p>The server is running, but there is nothing to serve from ' +
        `<code>${ROOT}</code>.</p>`);
    }
  }

  let stat;
  try { stat = statSync(filePath); } catch { return send(404, { 'Content-Type': 'text/plain' }, 'Not Found'); }

  const etag = etagFor(stat);
  if (req.headers['if-none-match'] === etag) return send(304, { ETag: etag });

  const type = MIME[extname(filePath).toLowerCase()] || 'application/octet-stream';
  const headers = {
    'Content-Type': type,
    'Content-Length': String(stat.size),
    'Cache-Control': 'no-cache',
    ETag: etag,
    'Last-Modified': new Date(stat.mtimeMs).toUTCString(),
  };

  // Range support, so large master images can be probed by the browser without a
  // full download.
  const range = req.headers.range;
  if (range && /^bytes=\d*-\d*$/.test(range)) {
    const [startStr, endStr] = range.replace('bytes=', '').split('-');
    const start = startStr === '' ? stat.size - parseInt(endStr, 10) : parseInt(startStr, 10);
    const end = endStr === '' || startStr === '' ? stat.size - 1 : Math.min(parseInt(endStr, 10), stat.size - 1);
    if (Number.isNaN(start) || start > end || start < 0) {
      return send(416, { 'Content-Range': `bytes */${stat.size}` }, 'Range Not Satisfiable');
    }
    res.writeHead(206, {
      ...headers,
      'Content-Length': String(end - start + 1),
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Accept-Ranges': 'bytes',
    });
    if (method === 'HEAD') return res.end();
    return createReadStream(filePath, { start, end }).pipe(res);
  }

  res.writeHead(200, { ...headers, 'Accept-Ranges': 'bytes' });
  if (method === 'HEAD') return res.end();
  createReadStream(filePath).pipe(res).on('error', () => res.end());
  console.log(`  \x1b[32m200\x1b[0m ${method} ${req.url}  ${Date.now() - started}ms`);
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\n\x1b[31mPort ${args.port} is already in use.\x1b[0m Try: node serve.js --port ${args.port + 1}\n`);
    process.exit(1);
  }
  throw err;
});

server.listen(args.port, args.host, () => {
  const shown = args.host === '0.0.0.0' ? 'localhost' : args.host;
  const url = `http://${shown}:${args.port}/`;
  console.log(`\n  \x1b[1mSaksham\x1b[0m - development server`);
  console.log(`  serving \x1b[2m${ROOT}\x1b[0m`);
  console.log(`  \x1b[36m${url}\x1b[0m`);
  if (args.host === '0.0.0.0') console.log('  \x1b[2m(also reachable on your LAN - useful for testing on a phone)\x1b[0m');
  console.log('  \x1b[2mCtrl+C to stop\x1b[0m\n');

  if (args.open) {
    const cmd = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
      : process.platform === 'darwin' ? ['open', [url]]
        : ['xdg-open', [url]];
    try { spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true }).unref(); } catch { /* not important */ }
  }
});

process.on('SIGINT', () => { console.log('\n  stopped\n'); process.exit(0); });
