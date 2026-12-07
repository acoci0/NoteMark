#!/usr/bin/env node
/** Read-only post-deploy DOM smoke: verifies that each protected route renders
 * the intended page or redirects to a working login screen, and that all
 * emitted JS/CSS assets load successfully. Never authenticates/writes data. */
import { chromium } from '@playwright/test';

const base = process.argv[2]?.replace(/\/+$/, '');
if (!base || !base.startsWith('https://')) {
  throw new Error('Usage: node postdeploy_ui_smoke.mjs https://your-production-frontend');
}
const browser = await chromium.launch({ headless: true });
const cases = [
  ['/student/note-requests/new', 'Not İste'],
  ['/student/marketplace', 'Talep Panosu'],
];
let passed = 0;
try {
  for (const [path, expected] of cases) {
    let lastError;
    for (let attempt = 0; attempt < 6; attempt++) {
      const page = await browser.newPage();
      try {
        const assetErrors = [];
        page.on('response', (response) => {
          if (/\.(js|css)(?:\?|$)/i.test(response.url()) && response.status() >= 400) {
            assetErrors.push(`${response.status()} ${response.url()}`);
          }
        });
        const response = await page.goto(`${base}${path}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
        if (!response || response.status() !== 200) throw new Error(`${path}: HTML HTTP ${response?.status()}`);
        await page.waitForFunction(({ expected }) => {
          const text = document.body?.innerText ?? '';
          return text.includes(expected) || text.includes('Giriş Yap') || text.includes('Öğrenci Girişi');
        }, { expected }, { timeout: 15000 });
        const loaded = await page.evaluate(async () => {
          const links = [
            ...Array.from(document.querySelectorAll('script[src]')).map(e => e.src),
            ...Array.from(document.querySelectorAll('link[rel="stylesheet"][href]')).map(e => e.href),
          ];
          if (!links.length) return { good: false, failures: ['No JS/CSS links'] };
          const results = await Promise.all(links.map(async url => {
            try {
              const response = await fetch(url, { cache: 'no-store' });
              return response.ok ? null : `${response.status} ${url}`;
            } catch (error) { return `${url}: ${error.message}`; }
          }));
          return { good: results.every(v => v === null), failures: results.filter(Boolean) };
        });
        if (!loaded.good || assetErrors.length) {
          throw new Error(`Asset failures: ${[...loaded.failures, ...assetErrors].join(', ')}`);
        }
        console.log(`PASS ${path}: HTML 200 + working SPA/login DOM + JS/CSS loaded (${await page.title()})`);
        passed++;
        lastError = null;
        break;
      } catch (error) {
        lastError = error;
        console.error(`Attempt ${attempt + 1}/6 ${path}: ${error.message}`);
      } finally {
        await page.close();
      }
      if (lastError && attempt < 5) await new Promise(resolve => setTimeout(resolve, 9000));
    }
    if (lastError) throw new Error(`${path}: ${lastError.message}`);
  }
  console.log(`Postdeploy browser checks: ${passed}/${cases.length} passed`);
} finally {
  await browser.close();
}
