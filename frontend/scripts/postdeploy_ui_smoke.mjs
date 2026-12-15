#!/usr/bin/env node
/**
 * N2 read-only rendered-route smoke test.
 * Local mode: start compiled Vite preview and use synthetic, intercepted API data
 * to verify the actual protected Not İste / Talep Panosu screens.
 * URL mode: check deployed HTML/assets and either the target screen or the
 * expected student sign-in gate. No credentials or write requests are sent.
 *
 * Commands (both executed from frontend/):
 *   npm run smoke:routes -- --local
 *   npm run smoke:routes -- https://frontend.example.com
 */
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';


const APP_ROOT = fileURLToPath(new URL('../', import.meta.url));
const fixtureVerification = {
  id: '22222222-2222-4222-8222-222222222222',
  status: 'Approved', universityName: 'Test Üniversitesi',
  facultyName: 'Fen Fakültesi', departmentName: 'Matematik',
  expiresAt: null, createdAt: '2026-12-07T12:00:00Z',
};
const fixtureRequest = {
  id: '11111111-1111-4111-8111-111111111111',
  universityName: 'Test Üniversitesi',
  departmentName: 'Matematik',
  courseName: 'Smoke Analiz',
  classLevel: 2,
  topic: 'Türev',
  contentType: 'NoteOnly',
  suggestedMinPrice: 90,
  suggestedMaxPrice: 140,
  lifecycleStatus: 'Active',
  priority: 'Normal',
  hasActiveSubmission: false,
  createdAt: '2026-12-07T12:00:00Z',
  expiresAt: '2099-01-01T12:00:00Z',
};
const routes = [
  { path: '/student/note-requests/new', heading: 'Not İste' },
  { path: '/student/marketplace', heading: 'Talep Panosu' },
];

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function startLocalPreview() {
  await access(fileURLToPath(new URL('../dist/index.html', import.meta.url)));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  // Direct child process: SIGTERM cleans it up without leaving `npm run` grandchildren.
  const viteCli = fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url));
  const child = spawn(process.execPath, [viteCli, 'preview', '--host', '127.0.0.1',
    '--port', String(port), '--strictPort'], { cwd: APP_ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', data => { output = (output + data).slice(-2000); });
  child.stderr.on('data', data => { output = (output + data).slice(-2000); });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null) break;
    try {
      const response = await fetch(base, { signal: AbortSignal.timeout(750) });
      if (response.status === 200) return { base, child };
    } catch { /* local preview has not bound its port yet */ }
    await sleep(200);
  }
  child.kill('SIGTERM');
  throw new Error(`Local Vite preview did not start. ${output}`);
}

async function addLocalFixture(page, origin) {
  // Synthetic session exists exclusively in this temporary Chromium context.
  await page.addInitScript(() => {
    localStorage.setItem('notmarket_student_token', 'smoke-local-only');
    localStorage.setItem('notmarket_student_profile', JSON.stringify({
      id: '44444444-4444-4444-8444-444444444444',
      email: 'smoke@example.invalid', displayName: 'Smoke Student', role: 'Student',
    }));
  });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith('/api/')) {
      return url.origin === origin ? route.continue() : route.abort('blockedbyclient');
    }
    // Never contact a real backend in local smoke mode, even when the build has
    // an externally configured VITE_API_BASE_URL.
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'authorization,content-type',
    };
    if (route.request().method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers });
    }
    const data = url.pathname.endsWith('/student/note-requests/marketplace')
      ? [fixtureRequest]
      : url.pathname.endsWith('/student/verifications') ? [fixtureVerification] : [];
    return route.fulfill({ status: 200, contentType: 'application/json',
      headers, body: JSON.stringify(data) });
  });
}

async function verifyAssets(page) {
  return page.evaluate(async () => {
    const scripts = [...document.querySelectorAll('script[src]')].map(node => node.src);
    const styles = [...document.querySelectorAll('link[rel="stylesheet"][href]')].map(node => node.href);
    if (scripts.length === 0 || styles.length === 0) {
      throw new Error(`JS/CSS references missing (JS=${scripts.length}, CSS=${styles.length})`);
    }
    for (const [kind, entries] of [['JS', scripts], ['CSS', styles]]) {
      for (const url of entries) {
        const response = await fetch(url, { cache: 'no-store' });
        if (!response.ok) throw new Error(`${kind}: HTTP ${response.status}: ${url}`);
        const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
        const expected = kind === 'JS' ? /javascript|ecmascript/ : /text\/css/;
        if (!expected.test(contentType)) throw new Error(`${kind}: wrong MIME ${contentType}: ${url}`);
        if ((await response.arrayBuffer()).byteLength === 0) throw new Error(`${kind}: empty asset: ${url}`);
      }
    }
    return { js: scripts.length, css: styles.length };
  });
}

export function assertFinalUrl(actual, base, route, screen) {
  const expected = new URL(screen === 'login-gate' ? '/login?role=student' : route.path, base);
  if (new URL(actual).href !== expected.href) {
    throw new Error(`${route.path}: unexpected final URL; expected ${expected.href}, got ${actual}`);
  }
}

export async function verifyRoute(browser, base, route, {
  local = false,
  attempts = local ? 1 : 6,
  retryDelayMs = 9_000,
  headingTimeoutMs = 15_000,
} = {}) {
  // Production keeps six attempts; tests may shorten delay without changing the checks.
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const page = await browser.newPage();
    const badAssets = [];
    const runtimeErrors = [];
    page.on('response', response => {
      if (/\.(js|css)(?:\?|$)/i.test(response.url()) && response.status() >= 400) {
        badAssets.push(`${response.status()} ${response.url()}`);
      }
    });
    page.on('pageerror', error => runtimeErrors.push(error.message));
    try {
      if (local) await addLocalFixture(page, new URL(base).origin);
      const response = await page.goto(`${base}${route.path}`, {
        waitUntil: 'domcontentloaded', timeout: 30_000,
      });
      if (response?.status() !== 200) throw new Error(`HTML HTTP ${response?.status() ?? 'no response'}`);
      await page.locator('#root').waitFor({ state: 'visible', timeout: 15_000 });
      const heading = page.getByRole('heading', { level: 1, name: route.heading, exact: true });
      let screen = 'target';
      try {
        await heading.waitFor({ state: 'visible', timeout: headingTimeoutMs });
      } catch (error) {
        if (local) throw error; // never accept login as a passing protected route in local mode
        // Live/prod URLs may require authentication: check the actual sign-in form,
        // not simply a generic body substring. This is access-gate verification.
        assertFinalUrl(page.url(), base, route, 'login-gate');
        await page.getByRole('button', { name: 'Giriş Yap', exact: true }).waitFor({ state: 'visible', timeout: 8_000 });
        await page.locator('input[type="email"]').waitFor({ state: 'visible', timeout: 8_000 });
        screen = 'login-gate';
      }
      assertFinalUrl(page.url(), base, route, screen);
      if (local) {
        if (route.path.endsWith('/marketplace')) {
          await page.getByRole('heading', { name: 'Smoke Analiz', exact: true }).waitFor({ state: 'visible' });
        } else {
          await page.getByPlaceholder('Örn. Analiz II').waitFor({ state: 'visible' });
        }
      }
      const assets = await verifyAssets(page);
      if (badAssets.length) throw new Error(`Asset HTTP errors: ${badAssets.join(', ')}`);
      if (runtimeErrors.length) throw new Error(`Runtime errors: ${runtimeErrors.join(', ')}`);
      assertFinalUrl(page.url(), base, route, screen);
      console.log(`PASS ${route.path}: HTTP 200, ${screen} DOM, JS=${assets.js} CSS=${assets.css}`);
      return;
    } catch (error) {
      lastError = error;
      console.error(`Attempt ${attempt}/${attempts} ${route.path}: ${error.message}`);
    } finally {
      await page.close();
    }
    if (attempt < attempts) await sleep(retryDelayMs);
  }
  throw new Error(`${route.path}: ${lastError?.message ?? 'unknown route error'}`);
}

async function main() {
  const LOCAL = process.argv[2] === '--local';
  const TARGET = process.argv[2];
  if (!LOCAL && (!TARGET || !/^https:\/\/[^/]+/.test(TARGET))) {
    throw new Error('Usage: npm run smoke:routes -- (--local | https://frontend.example.com)');
  }
  if (LOCAL && process.argv.length !== 3) throw new Error('--local does not accept a second argument');
  let preview;
  let browser;
  try {
    preview = LOCAL ? await startLocalPreview() : null;
    const base = (preview?.base ?? TARGET).replace(/\/+$/, '');
    browser = await chromium.launch({ headless: true });
    for (const route of routes) await verifyRoute(browser, base, route, { local: LOCAL });
    console.log(`N2 Chromium smoke PASS: ${routes.length}/${routes.length} routes (${LOCAL ? 'local preview' : 'remote access-gate check'})`);
  } finally {
    await browser?.close();
    preview?.child.kill('SIGTERM');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch(error => { console.error(`N2 smoke FAIL: ${error.stack ?? error}`); process.exitCode = 1; });
}
