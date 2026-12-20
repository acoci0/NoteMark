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



async function checkBadge(badge, label) {
  await expect(badge).toBeVisible();
  await expect(badge).toHaveText(label);
  await expect(badge.locator('svg')).toBeVisible();

  const result = await badge.evaluate(el => {
    const s = getComputedStyle(el);
    const range = document.createRange();
    range.selectNodeContents(el);

    return {
      width: el.getBoundingClientRect().width,
      contentWidth: range.getBoundingClientRect().width,
      parentWidth: el.parentElement.clientWidth,
      overflow: el.scrollWidth > el.clientWidth + 1,
      borderLeft: parseFloat(s.borderLeftWidth),
      borderRight: parseFloat(s.borderRightWidth),
      paddingLeft: parseFloat(s.paddingLeft),
      paddingRight: parseFloat(s.paddingRight)
    };
  });

  expect(result.overflow).toBe(false);
  expect(result.width).toBeLessThan(result.parentWidth);
  expect(result.width - result.contentWidth)
    .toBeGreaterThanOrEqual(8);
  expect(result.borderLeft).toBeLessThanOrEqual(2);
  expect(result.borderLeft).toBe(result.borderRight);
  expect(result.paddingLeft).toBeGreaterThanOrEqual(5);
  expect(result.paddingRight).toBeGreaterThanOrEqual(5);
}

async function checkIcon(icon) {
  await expect(icon).toBeVisible();
  await expect(icon.locator('svg')).toBeVisible();

  const result = await icon.evaluate(el => {
    const s = getComputedStyle(el);
    const svg = getComputedStyle(el.querySelector('svg'));

    return {
      background: s.backgroundColor,
      color: s.color,
      iconColor: svg.color,
      width: el.getBoundingClientRect().width,
      height: el.getBoundingClientRect().height
    };
  });

  expect(result.width).toBeGreaterThan(0);
  expect(result.height).toBeGreaterThan(0);
  expect(result.background).not.toBe('rgba(0, 0, 0, 0)');
  expect(result.iconColor).toBe(result.color);

  return result;
}

for (const theme of ['light', 'dark']) {
  for (const accent of ['blue', 'green', 'purple', 'yellow']) {
    for (const width of [320, 375, 390, 414, 1440]) {

      test(`UI-01/UI-05/UI-06 ${theme}/${accent}/${width}`,
        async ({ page }, testInfo) => {

        await page.setViewportSize({ width, height: 900 });
        await setup(page);

        await page.addInitScript(({ theme, accent }) => {
          localStorage.setItem(
            'notmark_student_appearance_v1',
            JSON.stringify({ theme, accent, motion: 'off' })
          );
        }, { theme, accent });

        await page.route(
          url => url.pathname.startsWith('/api/') &&
                 url.pathname.endsWith('/student/verifications'),
          route => route.request().method() === 'OPTIONS'
            ? route.fulfill({
                status: 204,
                headers: corsHeaders
              })
            : body(route, [{
            ...verification[0],
            documentIssueDate: '2026-12-01T00:00:00Z',
            expiresAt: '2027-12-01T00:00:00Z'
          }])
        );

        await page.route(
          url => url.pathname.startsWith('/api/') &&
                 url.pathname.endsWith('/student/note-submissions'),
          route => route.request().method() === 'OPTIONS'
            ? route.fulfill({
                status: 204,
                headers: corsHeaders
              })
            : body(route, [{
            ...requestBase,
            id: '77777777-7777-4777-8777-777777777777',
            requestId: requestBase.id,
            title: 'Fonksiyonel Analiz Ders Notu',
            status: 'Approved',
            createdAt: '2026-12-19T12:00:00Z',
            updatedAt: '2026-12-20T12:00:00Z',
            salePrice: 100,
            overallScore: 92,
            reviewDecision: 'Approved',
            generatedPdfAvailable: false,
            pdfGenerationAttemptCount: 1,
            pdfGeneratedAt: null,
            pdfGenerationMessage: null,
            reviewedAt: '2026-12-20T12:00:00Z'
          }])
        );

        await page.goto('/student/profile');

        const shell = page.locator('.student-app-shell');

        await expect(shell).toHaveAttribute('data-theme', theme);
        await expect(shell).toHaveAttribute('data-accent', accent);

        const verificationCard =
          page.locator('.student-verification-card').first();

        if (!(await verificationCard.isVisible())) {
          const tab = page.getByText(
            'Üniversite Doğrulamalarım',
            { exact: true }
          ).first();

          await tab.click();
        }

        const badge = verificationCard.locator('.nm-compact-status--verified');
        const trigger = verificationCard.locator('.verification-toggle');
        const guidance = verificationCard.locator('.student-verification-next-step');
        if (width <= 650) {
          await expect(badge).toBeHidden();
          await expect(trigger).toBeVisible();
          await expect(trigger).toHaveAccessibleName(/Doğrulandı/);
          await expect(guidance).toBeHidden();
          await trigger.scrollIntoViewIfNeeded();
          const before = await verificationCard.boundingBox();
          const bubble = page.locator('.verification-bubble');
          for (const action of ['close', 'outside', 'escape']) {
            await trigger.click();
            await expect(bubble).toBeVisible();
            await expect(bubble).toHaveText('doğrulanmış belge');
            await expect(trigger).toHaveAttribute('aria-expanded', 'true');
            await expect(guidance).toBeHidden();
            const after = await verificationCard.boundingBox();
            expect(after.height).toBe(before.height);
            expect(after.width).toBe(before.width);
            const box = await bubble.boundingBox();
            expect(box.x).toBeGreaterThanOrEqual(0);
            expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
            expect(box.y).toBeGreaterThanOrEqual(0);
            expect(box.y + box.height).toBeLessThanOrEqual(901);
            if (action === 'close') {
              if (accent === 'green' && testInfo.project.name === 'mobile-webkit') {
                await page.screenshot({path:testInfo.outputPath('status-open.png')});
              }
              await bubble.click({position:{x:Math.floor(box.width)-18,y:15}});
            }
            if (action === 'outside') await verificationCard.locator('h3').click();
            if (action === 'escape') await page.keyboard.press('Escape');
            await expect(bubble).toHaveCount(0);
            await expect(trigger).toHaveAttribute('aria-expanded', 'false');
          }
          const dates = verificationCard.locator('.student-verification-meta > span');
          const first = await dates.first().boundingBox();
          const last = await dates.last().boundingBox();
          const faculty = await verificationCard.locator('.student-verification-title p').boundingBox();
          expect(Math.abs(first.x - faculty.x)).toBeLessThan(1);
          expect(Math.abs(first.y - last.y)).toBeLessThan(1);
          expect(first.x + first.width).toBeLessThanOrEqual(last.x + 1);
          const stats = page.locator('.student-profile-stat-card');
          await expect(stats).toHaveCount(3);
          if (accent === 'green' && testInfo.project.name === 'mobile-webkit') {
            await page.locator('.student-profile-stats').screenshot({path:testInfo.outputPath('stats.png')});
          }
          const positions = await stats.evaluateAll(nodes => nodes.map(node => {
            const icon = node.querySelector('svg').getBoundingClientRect();
            const label = node.querySelector('span');
            const text = label.getBoundingClientRect();
            const count = node.querySelector('strong');
            const value = count.getBoundingClientRect();
            return {
              size: getComputedStyle(label).fontSize, glow: getComputedStyle(count).textShadow,
              aligned: icon.right <= text.left + 1 && value.top >= text.bottom - 1 &&
                Math.abs(value.left - text.left) < 1 && icon.top < text.bottom && icon.bottom > text.top,
              fits: node.scrollWidth <= node.clientWidth + 1 && label.scrollWidth <= label.clientWidth + 1,
              y: value.top
            };
          }));
          expect(new Set(positions.map(p => p.size)).size).toBe(1);
          for (const stat of positions) {
            expect(stat.aligned && stat.fits).toBe(true);
            expect(stat.glow).not.toBe('none');
            expect(Math.abs(stat.y - positions[0].y)).toBeLessThan(1);
          }
          const tops = await stats.evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().top));
          expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(1);
          expect(await page.locator('html').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        } else {
          await checkBadge(badge, 'Doğrulandı');
          await expect(trigger).toBeHidden();
          await expect(guidance).toBeVisible();
        }

        await expect(verificationCard).toContainText(
          'Doğrulama onaylandı.'
        );

        await expect(verificationCard).toContainText('Belge tarihi:');
        await expect(verificationCard).toContainText('Geçerlilik:');

        await testInfo.attach('UI-01', {
          body: await page.screenshot({ path: testInfo.outputPath('UI-01.png') }),
          contentType: 'image/png'
        });

        await page.goto('/student/note-submissions');

        const submission = page.locator('.student-request-card').first();

        await checkBadge(
          submission.locator('.note-submission-status--approved'),
          'Onaylandı'
        );

        await checkIcon(
          submission.locator('.student-request-card__icon')
        );

        await testInfo.attach('UI-05', {
          body: await page.screenshot({ path: testInfo.outputPath('UI-05.png') }),
          contentType: 'image/png'
        });

        await page.goto('/student/note-requests');

        const request = page.locator('.student-request-card').first();

        const requestIcon = await checkIcon(
          request.locator('.student-request-card__icon')
        );

        if (width <= 650) {
          const title = await request.locator('.student-request-card__title').boundingBox();
          const icon = await request.locator('.student-request-card__icon').boundingBox();
          const price = await request.locator('.student-request-card__price').boundingBox();
          expect(Math.abs(title.y - icon.y)).toBeLessThan(4);
          expect(Math.abs(title.x - price.x)).toBeLessThan(1);
          expect(price.x + price.width).toBeLessThanOrEqual(width + 1);
        }
        await testInfo.attach('UI-06-requests', {
          body: await page.screenshot({ path: testInfo.outputPath('UI-06-requests.png') }),
          contentType: 'image/png'
        });

        await page.goto('/student/marketplace');

        const marketplaceIcon = await checkIcon(
          page.locator('.marketplace-card__icon').first()
        );

        expect(marketplaceIcon.background)
          .toBe(requestIcon.background);

        expect(marketplaceIcon.color)
          .toBe(requestIcon.color);

        await testInfo.attach('UI-06-marketplace', {
          body: await page.screenshot({ path: testInfo.outputPath('UI-06-marketplace.png') }),
          contentType: 'image/png'
        });

        expect(await page.evaluate(() =>
          document.documentElement.scrollWidth <=
          window.innerWidth + 1
        )).toBe(true);
      });
    }
  }
}
