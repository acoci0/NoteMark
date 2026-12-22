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


for (const timezoneId of ['Europe/Istanbul', 'UTC', 'America/New_York']) {
  test.describe(`G2 deadline ${timezoneId}`, () => {
    test.use({ timezoneId });
    test('G2: result, detail and board show the same İstanbul date', async ({ page }) => {
      await page.clock.setFixedTime(new Date('2026-12-08T00:00:00Z'));
      await setup(page, { board: route => body(route, [created]) });
      const expected = '21/12/2026';
      const deadline = page.locator(`time[datetime="${created.expiresAt}"]`).filter({ hasText: expected });
      await page.goto('/student/note-requests/new');
      await page.getByPlaceholder('Örn. Analiz II').fill('Analiz II');
      await page.getByPlaceholder('Örn. İntegral Teknikleri').fill('İntegral Teknikleri');
      await page.getByRole('button', { name: 'Talebi Yayınla' }).click();
      await expect(deadline).toBeVisible();
      await page.getByRole('link', { name: 'Talebi görüntüle' }).click();
      await expect(page.getByRole('heading', { name: 'Talep Detayı' })).toBeVisible();
      await expect(deadline).toBeVisible();
      const academic = page.locator('.marketplace-listing__academic');
      await expect(academic).toHaveText('Test Üniversitesi · Matematik · 2. sınıf');
      await expect(page.locator('.marketplace-listing__header .notmark-request-state')).toHaveText('Aktif');
      await page.goto('/student/marketplace');
      await expect(deadline).toBeVisible();
      await expect(academic).toHaveText('Test Üniversitesi · Matematik · 2. sınıf');
      await expect(page.locator('.marketplace-listing__header .request-priority-badge')).toHaveText('Normal');
    });
  });
}

for (const buttonName of ['Kapat', 'Vazgeç']) {
  test(`E2: ${buttonName} cancel preserves draft; accept clears it`, async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-08T00:00:00Z'));
    const second = { ...requestBase, id: '66666666-6666-4666-8666-666666666666', courseName: 'Lineer Cebir' };
    await setup(page, { board: route => body(route, [requestBase, second]) });
    await page.goto('/student/marketplace');
    await page.getByRole('button', { name: 'Not Gönder' }).first().click();
    const modal = page.locator('.marketplace-upload-modal');
    const title = modal.locator('input[type=text]');
    const file = modal.locator('input[type=file]');
    await title.fill('E2 sentetik başlık');
    await file.setInputFiles({ name: 'e2.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF') });
    // Click the actual backdrop, not the form. No confirmation and no data loss.
    const backdrop = page.locator('.marketplace-modal-backdrop');
    await expect(backdrop).toBeVisible();

    // Find a genuinely hit-testable point outside the upload form.
    const point = await backdrop.evaluate(element => {
      const rect = element.getBoundingClientRect();
      const left = Math.max(1, Math.ceil(rect.left));
      const right = Math.min(innerWidth - 2, Math.floor(rect.right));
      const top = Math.max(1, Math.ceil(rect.top));
      const bottom = Math.min(innerHeight - 2, Math.floor(rect.bottom));

      for (let y = top; y <= bottom; y += 4) {
        for (let x = left; x <= right; x += 4) {
          if (document.elementFromPoint(x, y) === element) {
            return { x, y };
          }
        }
      }

      return null;
    });

    expect(point, 'A visible and clickable backdrop is required').not.toBeNull();

    let unexpectedDialogs = 0;
    const onUnexpectedDialog = async dialog => {
      unexpectedDialogs++;
      await dialog.dismiss();
    };

    page.on('dialog', onUnexpectedDialog);
    try {
      await page.mouse.click(point.x, point.y);
      await expect(title).toHaveValue('E2 sentetik başlık');
      await expect.poll(
        () => file.evaluate(input =>
          Array.from(input.files ?? [], item => item.name)
        )
      ).toEqual(['e2.pdf']);
      expect(unexpectedDialogs).toBe(0);
    } finally {
      page.off('dialog', onUnexpectedDialog);
    }
    await expect(title).toHaveValue('E2 sentetik başlık');
    await expect.poll(
        () => file.evaluate(input =>
          Array.from(input.files ?? [], item => item.name)
        )
      ).toEqual(['e2.pdf']);
    const cancel = modal.getByRole('button', { name: buttonName, exact: true });
    const dismissed = page.waitForEvent('dialog').then(async dialog => {
      try { expect(dialog.type()).toBe('confirm'); expect(dialog.message()).toContain('PDF'); }
      finally { await dialog.dismiss(); }
    });
    await Promise.all([dismissed, cancel.click()]);
    await expect(title).toHaveValue('E2 sentetik başlık');
    await expect.poll(
        () => file.evaluate(input =>
          Array.from(input.files ?? [], item => item.name)
        )
      ).toEqual(['e2.pdf']);
    const accepted = page.waitForEvent('dialog').then(dialog => dialog.accept());
    await Promise.all([accepted, cancel.click()]);
    await expect(modal).toHaveCount(0);
    await page.getByRole('button', { name: 'Not Gönder' }).nth(1).click();
    await expect(file).toHaveValue('');
    await expect(title).toHaveValue('Lineer Cebir - İntegral Teknikleri');
  });
}

for (const width of [320, 375, 390, 414]) {
  test(`Student date controls fit the form at ${width}px`, async ({ page }) => {
    await page.setViewportSize({width, height: 900});
    await setup(page);
    await page.goto('/student/note-requests/new');
    await page.locator('select').filter({hasText: 'Ders tarihine göre'}).selectOption('date');
    const mode = page.locator('select').filter({hasText: 'Tek gün'});
    const date = page.locator('.note-request-field input[type=date]');
    await date.fill('2026-12-16');
    const reference = await mode.boundingBox();
    for (const control of [date, page.locator('.lesson-range__trigger')]) {
      if (control !== date) await mode.selectOption('range');
      await expect(control).toBeVisible();
      const rect = await control.boundingBox();
      expect(Math.abs(rect.x - reference.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(rect.width - reference.width)).toBeLessThanOrEqual(1);
      if (control === date) expect(rect.height).toBe(reference.height);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
  });
}
