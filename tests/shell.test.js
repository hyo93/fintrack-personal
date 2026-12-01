import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const shellFiles = [...walk(join(ROOT, 'src')), ...walk(join(ROOT, 'icons'))]
  .map((p) => relative(ROOT, p))
  .filter((p) => !p.endsWith('.DS_Store'));

test('service worker precaches every app file, so the app works offline (AC-2.2)', () => {
  const sw = readFileSync(join(ROOT, 'service-worker.js'), 'utf8');
  const listed = new Set([...sw.matchAll(/'([^']+)'/g)].map((m) => m[1]));
  for (const f of [...shellFiles, 'index.html', 'manifest.json']) {
    assert.ok(listed.has(f), `service-worker.js SHELL is missing ${f}`);
  }
});

test('service worker version matches package.json and app.js', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
  const sw = readFileSync(join(ROOT, 'service-worker.js'), 'utf8');
  const app = readFileSync(join(ROOT, 'src/app.js'), 'utf8');
  assert.match(sw, new RegExp(`VERSION = '${pkg}'`));
  assert.match(app, new RegExp(`APP_VERSION = '${pkg}'`));
});

test('every JS module parses', () => {
  for (const f of shellFiles.filter((p) => p.endsWith('.js')).concat('service-worker.js')) {
    execFileSync(process.execPath, ['--check', join(ROOT, f)]);
  }
});

test('no innerHTML with dynamic data outside the static icon helper (SEC-09)', () => {
  for (const f of shellFiles.filter((p) => p.endsWith('.js'))) {
    const src = readFileSync(join(ROOT, f), 'utf8');
    const uses = [...src.matchAll(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/g)];
    if (f === 'src/components/dom.js') assert.equal(uses.length, 1, 'only icon() may use innerHTML');
    else assert.equal(uses.length, 0, `${f} uses an HTML sink`);
  }
});

test('index.html has a strict CSP and no inline scripts', () => {
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /script-src 'self'/);
  assert.doesNotMatch(html, /<script>(?!<\/script>)/);
  // The only outside address: GitHub's API, for opt-in encrypted sync to the owner's private repo.
  assert.match(html, /connect-src 'self' https:\/\/api\.github\.com;/);
  assert.doesNotMatch(html.replace("connect-src 'self' https://api.github.com;", ''), /https?:\/\/(?!www\.w3\.org)/, 'no other external URLs');
});

test('gitignore keeps backups out of the repo (AC-8.3)', () => {
  const gi = readFileSync(join(ROOT, '.gitignore'), 'utf8');
  assert.match(gi, /\*\.fintrack\.json/);
});

test('only the deploy job can publish (S1: least-privilege workflow)', () => {
  const wf = readFileSync(join(ROOT, '.github/workflows/pages.yml'), 'utf8');
  assert.match(wf, /^permissions: \{\}/m);
  const testJob = wf.split(/\n  build:/)[0].split(/\n  test:/)[1];
  assert.doesNotMatch(testJob, /pages: write|id-token: write/);
  const deploy = wf.split(/\n  deploy:/)[1];
  assert.match(deploy, /pages: write/);
  assert.match(deploy, /id-token: write/);
});

test('app refuses to run inside a frame (S2)', () => {
  assert.match(readFileSync(join(ROOT, 'src/app.js'), 'utf8'), /window\.top !== window\.self/);
});

test('service worker precaches fresh copies, bypassing the HTTP cache', () => {
  assert.match(readFileSync(join(ROOT, 'service-worker.js'), 'utf8'), /cache: 'reload'/);
});
