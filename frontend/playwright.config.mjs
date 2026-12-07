import { defineConfig, devices } from '@playwright/test';

// Use a test-only origin and a free port; never contact the production API.
const testPort = Number(process.env.NOTMARK_TEST_PORT || '4173');
const testOrigin = `http://127.0.0.1:${testPort}`;

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  expect: { timeout: 10_000 },
  retries: 1,
  reporter: 'list',
  use: { baseURL: testOrigin, trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile-webkit', use: { ...devices['iPhone 13'], browserName: 'webkit' } },
  ],
  webServer: {
    command: `VITE_API_BASE_URL=${testOrigin}/api npm run dev -- --host 127.0.0.1 --port ${testPort} --strictPort`,
    url: testOrigin,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
