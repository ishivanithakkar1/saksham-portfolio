#!/usr/bin/env node
/**
 * Run every test suite in the project.
 *
 *   node tools/test.mjs           run everything
 *   node tools/test.mjs pricing   run only suites whose name matches
 *
 * There is no test framework here. Each suite is a plain Node script that
 * asserts and exits non-zero on failure, which means the whole thing runs with
 * no dependencies, starts instantly, and will still work in five years. This
 * script just runs them all and summarises.
 */

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { existsSync } from 'node:fs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const SUITES = [
  { name: 'artgen', file: 'tools/artgen/test.js', about: 'seeded noise, colour science, the painting surface' },
  { name: 'resample', file: 'scripts/lib/resample.test.js', about: 'the quality-preserving image resampler' },
  { name: 'pricing', file: 'scripts/lib/pricing.test.js', about: 'money, licences, prints, commissions, carts' },
  { name: 'state', file: 'scripts/lib/state.test.js', about: 'the store, persistence, orders, validation' },
];

const filter = process.argv[2];
const selected = SUITES.filter((s) => !filter || s.name.includes(filter.toLowerCase()));

if (selected.length === 0) {
  console.error(`No suite matches "${filter}". Available: ${SUITES.map((s) => s.name).join(', ')}`);
  process.exit(1);
}

function run(suite) {
  return new Promise((resolve) => {
    const file = path.join(ROOT, suite.file);
    if (!existsSync(file)) {
      resolve({ ...suite, missing: true, code: 1, passed: 0, failed: 0 });
      return;
    }
    const started = Date.now();
    const child = spawn(process.execPath, [file], { cwd: path.dirname(file), stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => {
      // The suites all print "N passed, M failed" as their last meaningful line.
      const m = /(\d+) passed, (\d+) failed/.exec(out.replace(/\x1b\[[0-9;]*m/g, ''));
      resolve({
        ...suite,
        code,
        out,
        ms: Date.now() - started,
        passed: m ? Number(m[1]) : 0,
        failed: m ? Number(m[2]) : (code === 0 ? 0 : 1),
      });
    });
  });
}

const results = [];
for (const suite of selected) {
  process.stdout.write(`\x1b[2m running ${suite.name}...\x1b[0m\r`);
  results.push(await run(suite));
}

console.log('');
let totalPassed = 0, totalFailed = 0, anyFailed = false;

for (const r of results) {
  if (r.missing) {
    console.log(`  \x1b[33mSKIP\x1b[0m  ${r.name.padEnd(10)} ${r.file} does not exist`);
    continue;
  }
  totalPassed += r.passed;
  totalFailed += r.failed;
  const ok = r.code === 0;
  if (!ok) anyFailed = true;
  const mark = ok ? '\x1b[32m PASS\x1b[0m' : '\x1b[31m FAIL\x1b[0m';
  console.log(`  ${mark}  ${r.name.padEnd(10)} ${String(r.passed).padStart(3)} assertions  ${String(r.ms + 'ms').padStart(7)}   \x1b[2m${r.about}\x1b[0m`);
  if (!ok) {
    // Only the failures are worth the screen space.
    const lines = r.out.split('\n').filter((l) => /FAIL/.test(l) || /^\s{5,}\S/.test(l));
    for (const l of lines.slice(0, 40)) console.log(`        ${l.trim()}`);
  }
}

console.log('');
const colour = anyFailed ? '\x1b[31m' : '\x1b[32m';
console.log(`${colour}  ${totalPassed} assertions passed, ${totalFailed} failed, across ${results.filter((r) => !r.missing).length} suites\x1b[0m\n`);
process.exit(anyFailed ? 1 : 0);
