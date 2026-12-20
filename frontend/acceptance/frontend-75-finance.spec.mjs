import { test, expect } from '@playwright/test';

const requestBase = {
  id: '11111111-1111-4111-8111-111111111111', universityName: 'Test Üniversitesi',
  departmentName: 'Matematik', courseName: 'Analiz II', classLevel: 2,
  topic: 'İntegral Teknikleri', contentType: 'NoteOnly', questionCount: null,
  additionalNotes: '', suggestedMinPrice: 90, suggestedMaxPrice: 140,
  lifecycleStatus: 'Active', priority: 'Normal', hasActiveSubmission: false,
  createdAt: '2026-12-07T12:00:00Z', expiresAt: '2026-12-21T12:00:00Z',
  expiredAt: null, spotlightUntil: null,
};
const verification = [{
  id: '22222222-2222-4222-8222-222222222222', status: 'Approved',
  universityName: 'Test Üniversitesi', facultyName: 'Fen Fakültesi',
  departmentName: 'Matematik', expiresAt: null, createdAt: '2026-12-01T00:00:00Z',
}];
const created = { ...requestBase, id: '33333333-3333-4333-8333-333333333333' };
// Browser-originated cross-site API mocks must satisfy CORS (including OPTIONS preflight).
const corsHeaders = {
  'access-control-allow-origin': `http://127.0.0.1:${process.env.NOTMARK_TEST_PORT || '4173'}`,
  'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type, accept, idempotency-key',
};
const body = (route, json, status = 200) => route.fulfill({
  status, contentType: 'application/json', headers: corsHeaders,
  body: JSON.stringify(json),
});

async function setup(page, { board, upload, create, attempts } = {}) {
  await page.addInitScript(() => {
    localStorage.setItem('notmarket_student_token', 'pilot-test-only');
    localStorage.setItem('notmarket_student_profile', JSON.stringify({
      id: '44444444-4444-4444-8444-444444444444', email: 'pilot@example.invalid',
      displayName: 'Pilot Kullanıcı', role: 'Student',
    }));
  });
  await page.route(url => url.pathname.startsWith('/api/'), async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const method = route.request().method();
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: corsHeaders });
    if (pathname.endsWith('/student/note-requests/marketplace')) {
      return board ? board(route) : body(route, [requestBase]);
    }
    if (pathname.includes('/student/note-submissions/attempts/')) {
      return attempts ? attempts(route) : body(route, { state: 'unknown' });
    }
    if (pathname.endsWith('/student/note-submissions') && method === 'POST') {
      return upload ? upload(route) : body(route, { id: '5', requestId: requestBase.id, status: 'Uploaded' }, 201);
    }
    if (pathname.endsWith('/student/note-requests') && method === 'POST') {
      return create ? create(route) : body(route, created, 201);
    }
    if (pathname.endsWith('/student/verifications')) return body(route, verification);
    if (pathname.endsWith('/student/note-requests/quote')) return body(route, { min: 90, max: 140, multiplier: 1, durationDays: 14 });
    if (pathname.endsWith(`/student/note-requests/${created.id}`)) return body(route, created);
    if (pathname.includes('/student/note-requests/progress')) return body(route, []);
    if (pathname.endsWith('/student/note-requests/mine')) return body(route, [created]);
    if (pathname.endsWith('/analytics/visits')) return body(route, { ok: true });
    return body(route, []);
  });
}



const ranges = [
  ['week', 'Son 1 hafta'],
  ['month', 'Son 1 ay'],
  ['sixMonths', 'Son 6 ay'],
  ['year', 'Son 1 yıl'],
  ['all', 'Tüm zamanlar']
];

for (const theme of ['light', 'dark']) {
  for (const accent of ['blue', 'green', 'purple', 'yellow']) {
    for (const width of [320, 375, 390, 1440]) {

      test(`UI-02 ${theme}/${accent}/${width}`,
        async ({ page }, testInfo) => {

        await page.setViewportSize({ width, height: 900 });
        await setup(page);

        await page.addInitScript(({ theme, accent }) => {
          localStorage.setItem(
            'notmark_student_appearance_v1',
            JSON.stringify({ theme, accent, motion: 'off' })
          );
        }, { theme, accent });

        const received = [];

        await page.route('**/student/earnings?*', async route => {
          const url = new URL(route.request().url());
          const range = url.searchParams.get('range');

          received.push(range);

          const amount = range === 'all'
            ? 0
            : (ranges.findIndex(r => r[0] === range) + 1) * 100;

          await route.fulfill({
            status: 200,
            json: {
              totalSales: amount ? 1 : 0,
              totalPurchases: 0,
              salesIncome: amount,
              purchaseExpense: 0,
              netProfit: amount,
              pendingRevenue: 0,
              currency: 'TRY',
              recentSales: [],
              timeline: [
                {
                  date: '2026-12-19',
                  salesIncome: amount,
                  purchaseExpense: 0
                },
                {
                  date: '2026-12-20',
                  salesIncome: 0,
                  purchaseExpense: 0
                }
              ]
            }
          });
        });

        await page.goto('/student/earnings');

        const shell = page.locator('.student-app-shell');

        await expect(shell).toHaveAttribute('data-theme', theme);
        await expect(shell).toHaveAttribute('data-accent', accent);

        const panel = page.locator('.student-finance-chart-panel');
        const buttons = panel.locator('.student-finance-range-filter__button');
        const chart = panel.locator('.student-finance-chart__canvas svg');

        await expect(panel).toBeVisible();
        await expect(buttons).toHaveCount(5);
        await expect(chart).toBeVisible();

        for (const [range, label] of ranges) {
          const button = panel.getByRole('button', {
            name: label,
            exact: true
          });

          await button.click();

          await expect.poll(() => received.at(-1)).toBe(range);

          await expect(button).toHaveAttribute('aria-pressed', 'true');

          await expect(
            panel.locator('[aria-pressed="true"]')
          ).toHaveCount(1);

          await expect(
            panel.locator('.student-finance-chart-loading')
          ).toHaveCount(0);

          const selected = await button.evaluate(el => {
            const s = getComputedStyle(el);
            return {
              background: s.backgroundColor,
              border: s.borderTopColor
            };
          });

          const inactive = await panel
            .locator('[aria-pressed="false"]')
            .first()
            .evaluate(el => {
              const s = getComputedStyle(el);
              return {
                background: s.backgroundColor,
                border: s.borderTopColor
              };
            });

          expect(selected.background).not.toBe(inactive.background);
          expect(selected.border).not.toBe(inactive.border);

          const overflow = await panel.evaluate(el =>
            el.scrollWidth > el.clientWidth + 1
          );

          expect(overflow).toBe(false);

          for (const item of await buttons.all()) {
            const box = await item.boundingBox();

            expect(box).not.toBeNull();
            expect(box.height).toBeGreaterThanOrEqual(42);
            expect(box.x).toBeGreaterThanOrEqual(-1);
            expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
          }

          await expect(chart).toBeVisible();
        }

        await expect(
          panel.getByRole('button', { name: 'Tüm zamanlar' })
        ).toHaveAttribute('aria-pressed', 'true');

        const invalidGeometry = await chart.evaluate(el =>
          Array.from(el.querySelectorAll('path, polyline, circle'))
            .some(node =>
              ['d', 'points', 'cx', 'cy'].some(attr =>
                /NaN|Infinity/.test(node.getAttribute(attr) || '')
              )
            )
        );

        expect(invalidGeometry).toBe(false);

        await testInfo.attach('UI-02-zero-data', {
          body: await page.screenshot({ path: testInfo.outputPath('UI-02-zero-data.png') }),
          contentType: 'image/png'
        });

        await panel.getByRole('button', {
          name: 'Son 1 ay',
          exact: true
        }).click();

        await expect.poll(() => received.at(-1)).toBe('month');

        await expect(
          panel.locator('.student-finance-chart-loading')
        ).toHaveCount(0);

        await testInfo.attach('UI-02-finance', {
          body: await page.screenshot({ path: testInfo.outputPath('UI-02-finance.png') }),
          contentType: 'image/png'
        });
      });
    }
  }
}
