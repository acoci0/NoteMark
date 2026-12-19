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

async function setup(page, { board, upload, create, attempts, detail, mine, lifecycle } = {}) {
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
    if (pathname.endsWith(`/student/note-requests/${created.id}/lifecycle`) && method === 'PUT') return lifecycle ? lifecycle(route) : body(route, { lifecycleStatus: route.request().postDataJSON().status });
    if (pathname.endsWith(`/student/note-requests/${created.id}`)) return detail ? detail(route) : body(route, created);
    if (pathname.includes('/student/note-requests/progress')) return body(route, []);
    if (pathname.endsWith('/student/note-requests/mine')) return mine ? mine(route) : body(route, [created]);
    if (pathname.endsWith('/analytics/visits')) return body(route, { ok: true });
    return body(route, []);
  });
}


// These tests are acceptance evidence, separate from the three requested fixes.
const fixedTime = new Date('2026-12-08T00:00:00Z');

test('A1: real Enter during pending and after success creates exactly one request', async ({ page }) => {
  await page.clock.setFixedTime(fixedTime);
  let calls = 0;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await setup(page, { create: async route => {
    calls++;
    await gate;
    return body(route, created, 201);
  } });
  try {
    await page.goto('/student/note-requests/new');
    await page.getByPlaceholder('Örn. Analiz II').fill('Analiz II');
    const topic = page.getByPlaceholder('Örn. İntegral Teknikleri');
    await topic.fill('İntegral Teknikleri');
    await expect(page.getByRole('button', { name: 'Talebi Yayınla' })).toBeEnabled();
    await topic.press('Enter');
    await expect.poll(() => calls).toBe(1);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    release();
    await expect(page.getByText('Talebiniz yayınlandı')).toBeVisible();
    await page.keyboard.press('Enter');
    const link = page.getByRole('link', { name: 'Talebi görüntüle' });
    await expect(link).toHaveAttribute('href', `/student/note-requests?talep=${created.id}`);
    await link.click();
    await expect(page.getByRole('heading', { name: 'Talep Detayı' })).toBeVisible();
    expect(calls).toBe(1);
  } finally { release(); }
});

for (const eligible of [99,100,101]) {
  test(`D3 UI: ${eligible} eligible requests, API cap 100, count is displayed cards only`, async ({ page }) => {
    await page.clock.setFixedTime(fixedTime);
    // The separate real API test proves the limit, academic scope, expiry and ordering.
    // Here intentionally supply only the API's capped response, not all 101 rows.
    const rows = Array.from({ length: Math.min(100, eligible) }, (_, index) => ({
      ...requestBase,
      id: `00000000-0000-4000-8000-${String(index+1).padStart(12,'0')}`,
      courseName: `D3 QA ${index+1}`,
      priority: index < 33 ? 'Priority' : index < 66 ? 'Urgent' : 'Normal',
    }));
    await setup(page, { board: route => body(route, rows) });
    await page.goto('/student/marketplace');
    await expect(page.locator('article.marketplace-card')).toHaveCount(rows.length);
    await expect(page.locator('.board-result-status')).toHaveText(`Gösterilen talep: ${rows.length}`);
    await expect(page.locator('article.marketplace-card').first()).toContainText('D3 QA 1');
    await expect(page.locator('article.marketplace-card').last()).toContainText(`D3 QA ${rows.length}`);
  });
}

test('E1: 503 during concurrent board refresh preserves file title and error; no second POST', async ({ page }) => {
  await page.clock.setFixedTime(fixedTime);
  let boardCalls = 0, heldRefreshes = 0, posts = 0, releaseUpload, releaseBoard;
  let holdRefresh = false;
  const uploadGate = new Promise(resolve => { releaseUpload = resolve; });
  const boardGate = new Promise(resolve => { releaseBoard = resolve; });
  await setup(page, {
    board: async route => {
      boardCalls++;
      if (holdRefresh) {
        heldRefreshes++;
        await boardGate;
      }
      return body(route, [requestBase]);
    },
    upload: async route => {
      posts++;
      await uploadGate;
      return body(route, { message: 'Sentetik 503' }, 503);
    },
    attempts: route => body(route, { state: 'unknown' }),
  });
  try {
    await page.goto('/student/marketplace');
    await page.getByRole('button', { name: 'Not Gönder' }).click();
    const modal = page.locator('.marketplace-upload-modal');
    const title = modal.locator('input[type=text]'), file = modal.locator('input[type=file]');
    await title.fill('E1 sentetik başlık');
    await file.setInputFiles({ name:'e1.pdf', mimeType:'application/pdf', buffer:Buffer.from('%PDF-1.4\n%%EOF') });
    await page.getByRole('button', { name: "PDF'yi Gönder" }).click();
    await expect.poll(() => posts).toBe(1);
    holdRefresh = true;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect.poll(() => heldRefreshes).toBeGreaterThan(0);
    releaseUpload();
    const alert = modal.locator('.marketplace-upload-file-error');
    await expect(alert).toBeVisible();
    const error = await alert.innerText();
    expect(error.trim()).not.toBe('');
    const refreshed = page.waitForResponse(r => r.url().includes('/student/note-requests/marketplace') && r.status() === 200);
    releaseBoard();
    await refreshed;
    await expect(page.locator('.board-result-status')).toHaveText('Gösterilen talep: 1');
    await expect(title).toHaveValue('E1 sentetik başlık');
    await expect.poll(() => file.evaluate(input =>
      Array.from(input.files ?? [], item => item.name)
    )).toEqual(['e1.pdf']);
    await expect(alert).toHaveText(error);
    await expect(modal.getByRole('button', { name: "PDF'yi Gönder" })).toHaveCount(0);
    expect(posts).toBe(1);
  } finally { releaseUpload(); releaseBoard(); }
});

test.describe('G1 lifecycle acceptance', () => {
  test.use({ timezoneId: 'America/New_York' });

  for (const dated of [true, false]) {
    test(`G1 UI: ${dated ? 'dated' : 'undated'} request lifecycle preserves deadline and correct warning`, async ({ page }) => {
      await page.clock.setFixedTime(fixedTime);

      const expiry = dated ? created.expiresAt : null;
      let record = { ...created, expiresAt: expiry };
      const actions = [];

      await setup(page, {
        detail: route => body(route, record),
        mine: route => {
          const paused = new URL(route.request().url())
            .searchParams.get('status') === 'Paused';

          return body(route,
            (record.lifecycleStatus === 'Paused') === paused
              ? [record] : []);
        },
        lifecycle: route => {
          const payload = route.request().postDataJSON();

          actions.push(payload.status);

          record = {
            ...record,
            lifecycleStatus: payload.status
          };

          return body(route, {
            lifecycleStatus: payload.status
          });
        },
      });

      expect(await page.evaluate(() =>
        Intl.DateTimeFormat().resolvedOptions().timeZone
      )).toBe('America/New_York');

      const hint = page.locator('.notmark-pause-expiry-hint');
      const deadlineLabel = page.getByText('Son gün:', {
        exact: false
      });

      let original = '';

      async function verifyState(active) {
        const button = page.getByRole('button', {
          name: active ? 'Beklemeye Al' : 'Yeniden Aktif Et',
          exact: true
        });

        await expect(button).toBeVisible();

        if (dated) {
          const time = page.locator(`time[datetime="${expiry}"]`);

          await expect(time).toBeVisible();
          await expect(deadlineLabel).toBeVisible();

          const expected = await page.evaluate(value => {
            return new Intl.DateTimeFormat('tr-TR', {
              timeZone: 'Europe/Istanbul',
              hour: '2-digit',
              minute: '2-digit',
              hourCycle: 'h23'
            }).format(new Date(value));
          }, expiry);

          await expect(time).toContainText(expected);
          await expect(time).toContainText('TSİ');

          if (!original) original = await time.innerText();

          await expect(time).toHaveText(original);

          if (active) {
            await expect(hint).toBeVisible();
            await expect(hint).toHaveText(
              'Beklemede de yayın süresi işlemeye devam eder.'
            );
          } else {
            await expect(hint).toHaveCount(0);
          }
        } else {
          await expect(deadlineLabel).toHaveCount(0);
          await expect(hint).toHaveCount(0);
        }

        expect(record.expiresAt).toBe(expiry);
        expect(record.lifecycleStatus).toBe(
          active ? 'Active' : 'Paused'
        );
      }

      await page.goto('/student/note-requests');
      await verifyState(true);

      await page.getByRole('button', {
        name: 'Beklemeye Al', exact: true
      }).click();

      await expect.poll(() => actions.length).toBe(1);

      await page.goto('/student/note-requests/paused');
      await verifyState(false);

      await page.getByRole('button', {
        name: 'Yeniden Aktif Et', exact: true
      }).click();

      await expect.poll(() => actions.length).toBe(2);

      await page.goto('/student/note-requests');
      await verifyState(true);

      expect(actions).toEqual(['Paused', 'Active']);
    });
  }
});
