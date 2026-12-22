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


async function checkAction(page, locator) {
  await expect(locator).toBeVisible();

  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width)
    .toBeLessThanOrEqual(page.viewportSize().width + 1);

  await page.keyboard.press('Tab');
  await locator.focus();
  await expect(locator).toBeFocused();

  const style = await locator.evaluate(el => {
    const s = getComputedStyle(el);
    return {
      background: s.backgroundColor,
      color: s.color,
      border: s.borderTopColor,
      borderWidth: parseFloat(s.borderTopWidth),
      radius: parseFloat(s.borderTopLeftRadius),
      outline: s.outlineStyle,
      outlineWidth: parseFloat(s.outlineWidth)
    };
  });

  expect(style.borderWidth).toBeGreaterThan(0);
  expect(style.radius).toBeGreaterThanOrEqual(8);
  expect(style.outline).not.toBe('none');
  expect(style.outlineWidth).toBeGreaterThanOrEqual(2);

  return style;
}

for (const theme of ['light', 'dark']) {
  for (const accent of ['blue', 'pink', 'purple', 'yellow']) {
    for (const width of [320, 375, 390, 1440]) {

      test(`UI-03/UI-04 ${theme}/${accent}/${width}`,
        async ({ page }, testInfo) => {

        await page.setViewportSize({
          width,
          height: 900
        });

        await setup(page);

        await page.addInitScript(({ theme, accent }) => {
          localStorage.setItem(
            'notmark_student_appearance_v1',
            JSON.stringify({
              theme,
              accent,
              motion: 'off'
            })
          );
        }, { theme, accent });

        await page.goto('/student/note-requests/new');

        const shell = page.locator('.student-app-shell');

        await expect(shell).toHaveAttribute('data-theme', theme);
        await expect(shell).toHaveAttribute('data-accent', accent);

        async function publish() {
          await page.getByPlaceholder('Örn. Analiz II')
            .fill('Analiz II');

          await page.getByPlaceholder('Örn. İntegral Teknikleri')
            .fill('İntegral Teknikleri');

          await page.getByRole('button', {
            name: 'Talebi Yayınla'
          }).click();

          await expect(page.getByText('Talebiniz yayınlandı'))
            .toBeVisible();
        }

        await publish();

        const newRequest = page.getByRole('button', {
          name: 'Yeni talep aç'
        });

        const viewRequest = page.getByRole('link', {
          name: 'Talebi görüntüle'
        });

        const green = await checkAction(page, newRequest);

        const rgb = green.background.match(/[0-9.]+/g).map(Number);

        expect(rgb[1]).toBeGreaterThan(rgb[0]);
        expect(rgb[1]).toBeGreaterThan(rgb[2]);

        const viewStyle = await viewRequest.evaluate(el =>
          getComputedStyle(el).backgroundColor
        );

        expect(green.background).not.toBe(viewStyle);

        const newBox = await newRequest.boundingBox();
        const viewBox = await viewRequest.boundingBox();

        expect(Math.abs(newBox.height - viewBox.height))
          .toBeLessThanOrEqual(2);

        await testInfo.attach('UI-03', {
          body: await page.screenshot({ path: testInfo.outputPath('UI-03.png') }),
          contentType: 'image/png'
        });

        await newRequest.click();

        await expect(page.getByPlaceholder('Örn. Analiz II'))
          .toHaveValue('');

        await expect(
          page.getByPlaceholder('Örn. İntegral Teknikleri')
        ).toHaveValue('');

        await publish();

        await viewRequest.click();

        await expect(page.getByRole('heading', {
          name: 'Talep Detayı'
        })).toBeVisible();

        await expect(page.getByText('Tüm taleplerime dön')).toHaveCount(0);
        await expect(page.locator('.student-request-count')).toHaveCount(0);
        await expect(page.locator('.student-requests-header p')).toHaveText('Yeni talep kartınız oluşturuldu.');

        await testInfo.attach('UI-04', {
          body: await page.screenshot({ path: testInfo.outputPath('UI-04.png') }),
          contentType: 'image/png'
        });

        await page.getByRole('button', { name: 'Pano', exact: true }).click();
        await page.getByRole('link', { name: 'Taleplerim', exact: true }).click();

        await expect(page).toHaveURL(
          new RegExp("/student/note-requests$")
        );
      });
    }
  }
}
