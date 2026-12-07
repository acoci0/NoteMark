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
  'access-control-allow-headers': 'authorization, content-type, accept',
};
const body = (route, json, status = 200) => route.fulfill({
  status, contentType: 'application/json', headers: corsHeaders,
  body: JSON.stringify(json),
});

async function setup(page, { board, upload, create } = {}) {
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
    if (pathname.endsWith('/student/note-submissions') && method === 'POST') {
      return upload ? upload(route) : body(route, { id: '5', status: 'Uploaded' }, 201);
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

test('D1: filtre korunarak 503 -> Tekrar dene -> başarı', async ({ page }) => {
  let failedOnUrgent = false;
  await setup(page, { board: route => {
    const priority = new URL(route.request().url()).searchParams.get('priority');
    if (priority !== 'Urgent') return body(route, []);
    if (!failedOnUrgent) {
      failedOnUrgent = true;
      return body(route, { message: 'Bağlantı kesildi' }, 503);
    }
    return body(route, [{ ...requestBase, priority: 'Urgent' }]);
  }});
  await page.goto('/student/marketplace');
  await page.getByRole('button', { name: 'Acil' }).click();
  await expect(page.getByRole('heading', { name: 'Pano yüklenemedi' })).toBeVisible();
  await page.getByRole('button', { name: 'Tekrar dene' }).click();
  await expect(page.getByText('Gösterilen talep: 1')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Acil' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('heading', { name: 'Analiz II' })).toBeVisible();
});

test('D1/D3: gerçek boş pano ve filtre boşluğu ayrımı', async ({ page }) => {
  await setup(page, { board: route => body(route, []) });
  await page.goto('/student/marketplace');
  await expect(page.getByRole('heading', { name: 'Henüz talep yok' })).toBeVisible();
  await page.getByRole('button', { name: 'Acil' }).click();
  await expect(page.getByRole('heading', { name: 'Bu filtrelere uygun talep yok' })).toBeVisible();
  await page.getByRole('button', { name: 'Filtreleri temizle' }).click();
  await expect(page.getByRole('heading', { name: 'Henüz talep yok' })).toBeVisible();
});

// NOTMARK_PILOT_E1_E2_STEPPED_V4
// NOTMARK_PILOT_E1_E2_STEPPED_V4
test('E1/E2: PDF kesintisinden sonra aynı dosyayla retry, yanlış dış tıklama taslağı silmez', async ({ page }) => {
  let calls = 0;
  await setup(page, { upload: route => {
    calls += 1;
    return calls === 1 ? body(route, { message: 'Yükleme kesildi' }, 503)
      : body(route, { status: 'Uploaded' }, 201);
  }});
  await page.goto('/student/marketplace');
  const modal = page.locator('.marketplace-upload-modal');
  const title = modal.locator('input[type=text]');
  const pdfInput = modal.locator('input[type=file]');
  const send = page.getByRole('button', { name: "PDF'yi Gönder" });

  await test.step('E1: yükleme taslağını oluştur', async () => {
    await page.getByRole('button', { name: 'Not Gönder' }).click();
    await expect(modal).toBeVisible();
    await title.fill('Pilot notu');
    await pdfInput.setInputFiles({
      name: 'not.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF'),
    });
    await expect(pdfInput).toHaveValue(/not\.pdf$/);
  });

  await test.step('E1: 503 yükleme hatası dosyanın yanında görünür', async () => {
    await send.click();
    await expect(modal).toBeVisible({ timeout: 8000 });
    await expect(page.locator('.marketplace-upload-file-error')).toContainText('Yükleme kesildi', { timeout: 8000 });
    expect(calls).toBe(1);
  });

  await test.step('E2: modal dışında dokunma taslağı silmez', async () => {
    // Click top-left viewport corner, safely outside the centered modal.
    // page.mouse.click avoids Playwright auto-scrolling a fixed backdrop locator.
    await page.mouse.click(4, 4);
    await expect(modal).toBeVisible({ timeout: 5000 });
    await expect(title).toHaveValue('Pilot notu');
    await expect(pdfInput).toHaveValue(/not\.pdf$/);
  });

  await test.step('E1: aynı dosya ile ikinci gönderim başarılı', async () => {
    await send.click();
    await expect(modal).toHaveCount(0, { timeout: 8000 });
    expect(calls).toBe(2);
  });
});

test('E2: başka hesaba geçince önceki File bellekte kalmaz', async ({ page }) => {
  await setup(page);
  await page.goto('/student/marketplace');
  await page.getByRole('button', { name: 'Not Gönder' }).click();
  await page.locator('.marketplace-upload-modal input[type=file]').setInputFiles({
    name: 'hesap-a.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF'),
  });
  await page.evaluate(() => {
    localStorage.setItem('notmarket_student_profile', JSON.stringify({
      id: '55555555-5555-4555-8555-555555555555', email: 'account-b@example.invalid', displayName: 'B', role: 'Student',
    }));
  });
  await page.reload();
  await page.getByRole('button', { name: 'Not Gönder' }).click();
  await expect(page.locator('.marketplace-upload-modal input[type=file]')).toHaveValue('');
});

test('A1: geciken talepte tekrar Enter/çift tıklama ikinci istek oluşturmaz', async ({ page }) => {
  let calls = 0;
  await setup(page, { create: async route => {
    calls++;
    await new Promise(resolve => setTimeout(resolve, 700));
    return body(route, created, 201);
  }});
  await page.goto('/student/note-requests/new');
  await page.getByPlaceholder('Örn. Analiz II').fill('Analiz II');
  await page.getByPlaceholder('Örn. İntegral Teknikleri').fill('İntegral Teknikleri');
  const button = page.getByRole('button', { name: 'Talebi Yayınla' });
  await expect(button).toBeEnabled();
  await button.evaluate(element => { element.click(); element.click(); });
  await expect(page.getByText('Talebiniz yayınlandı')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Talebi görüntüle' }))
    .toHaveAttribute('href', `/student/note-requests?talep=${created.id}`);
  await expect(page.getByText('Yayından kalkış:')).toBeVisible();
  expect(calls).toBe(1);
  // New Request is independent from the immutable success link.
  await expect(page.getByRole('button', { name: 'Yeni talep aç' })).toBeVisible();
  await page.getByRole('link', { name: 'Talebi görüntüle' }).click();
  await expect(page.getByRole('heading', { name: 'Talep Detayı' })).toBeVisible();

});

test('A1: başarısız talep formu korunur ve yeniden denenebilir', async ({ page }) => {
  let calls=0;
  await setup(page, { create: route => {
    calls++;
    return calls === 1 ? body(route, { message: 'Sunucu hatası' }, 503) : body(route, created, 201);
  }});
  await page.goto('/student/note-requests/new');
  await page.getByPlaceholder('Örn. Analiz II').fill('Analiz II');
  await page.getByPlaceholder('Örn. İntegral Teknikleri').fill('İntegral Teknikleri');
  await page.getByRole('button', { name: 'Talebi Yayınla' }).click();
  await expect(page.getByText('Sunucu hatası')).toBeVisible();
  await expect(page.getByPlaceholder('Örn. Analiz II')).toHaveValue('Analiz II');
  await page.getByRole('button', { name: 'Talebi Yayınla' }).click();
  await expect(page.getByText('Talebiniz yayınlandı')).toBeVisible();
  expect(calls).toBe(2);
});

test('A3: takvim üst kartı oynatmaz, tarihleri kaydeder ve odağı geri döndürür', async ({ page }) => {
  let submitted = null;
  await setup(page, { create: route => { submitted = route.request().postDataJSON(); return body(route,created,201); } });
  await page.goto('/student/note-requests/new');
  await page.getByLabel('Notu neye göre istiyorsunuz?').selectOption('date');
  await page.getByLabel('Tarih seçimi').selectOption('range');
  const cards = page.locator('.note-request-panel');
  // NOTMARK_PILOT_A3_DOCUMENT_COORDINATES_V4
  const documentRect = async locator => locator.evaluate(node => {
    const rect = node.getBoundingClientRect();
    return { height: rect.height, top: rect.top + window.scrollY };
  });
  const upperBefore = await documentRect(cards.first());
  const belowBefore = await documentRect(cards.nth(1));
  const trigger = page.getByRole('button', { name: 'Aralığı belirle' });
  await trigger.click();
  await expect(page.getByRole('dialog', { name: 'Ders tarihi aralığı' })).toBeVisible();
  const upperAfter = await documentRect(cards.first());
  const belowAfter = await documentRect(cards.nth(1));
  expect(Math.abs(upperAfter.height - upperBefore.height)).toBeLessThan(2);
  expect(Math.abs(belowAfter.top - belowBefore.top)).toBeLessThan(2);
  await page.locator('.lesson-range__grid button').nth(0).click();
  await page.locator('.lesson-range__grid button').nth(1).click();
  await expect(page.getByRole('dialog', { name: 'Ders tarihi aralığı' })).toHaveCount(0);
  await expect(page.locator('.lesson-range__trigger')).toBeFocused();
  await expect(page.locator('.lesson-range__trigger')).toContainText('–');
  await page.locator('.lesson-range__trigger').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.lesson-range__trigger')).toBeFocused();
  await page.getByPlaceholder('Örn. Analiz II').fill('Analiz II');
  await page.getByRole('button', { name: 'Talebi Yayınla' }).click();
  await expect(page.getByText('Talebiniz yayınlandı')).toBeVisible();
  expect(submitted.lessonDateFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(submitted.lessonDateTo > submitted.lessonDateFrom).toBe(true);
});

test('E2: başka talebe geçince önceki dosya aktarılmaz', async ({ page }) => {
  const second = { ...requestBase, id: '66666666-6666-4666-8666-666666666666', courseName: 'Lineer Cebir' };
  await setup(page, { board: route => body(route, [requestBase, second]) });
  await page.goto('/student/marketplace');
  await page.getByRole('button', { name: 'Not Gönder' }).first().click();
  await page.locator('.marketplace-upload-modal input[type=file]').setInputFiles({
    name: 'birinci-talep.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF'),
  });
  await page.getByRole('button', { name: 'Vazgeç' }).click();
  await page.getByRole('button', { name: 'Not Gönder' }).nth(1).click();
  await expect(page.locator('.marketplace-upload-modal input[type=file]')).toHaveValue('');
  await expect(page.locator('.marketplace-upload-modal input[type=text]')).toHaveValue('Lineer Cebir - İntegral Teknikleri');
});

test('C1/G2: süre metinleri 14 gün, 7 gün ve 72 saat; 49. saatte spotlight sürer', async ({ page }) => {
  await setup(page, { board: route => body(route, [{
    ...requestBase, priority: 'Priority',
    createdAt: '2026-12-07T00:00:00Z',
    expiresAt: '2026-12-10T00:00:00Z',
    spotlightUntil: '2026-12-10T00:00:00Z',
  }]) });
  await page.clock.install({ time: new Date('2026-12-09T01:00:00Z') });
  await page.goto('/student/marketplace');
  await expect(page.locator('.marketplace-card--spotlight')).toHaveCount(1);
  await page.clock.setFixedTime(new Date('2026-12-10T00:01:00Z'));
  await page.reload();
  await expect(page.locator('.marketplace-card')).toHaveCount(0);
  await page.goto('/student/note-requests/new');
  await expect(page.getByText('14 gün', { exact: false }).first()).toBeVisible();
  await expect(page.getByText('7 gün', { exact: false }).first()).toBeVisible();
  await expect(page.getByText('72 saat', { exact: false }).first()).toBeVisible();
});


test('A1: Yeni talep aç ayrı eylemdir, başarıdan sonra temiz form', async ({ page }) => {
  await setup(page);
  await page.goto('/student/note-requests/new');
  await page.getByPlaceholder('Örn. Analiz II').fill('Analiz II');
  await page.getByPlaceholder('Örn. İntegral Teknikleri').fill('İntegral Teknikleri');
  await page.getByRole('button', { name: 'Talebi Yayınla' }).click();
  await expect(page.getByRole('link', { name: 'Talebi görüntüle' })).toBeVisible();
  await page.getByRole('button', { name: 'Yeni talep aç' }).click();
  await expect(page.getByPlaceholder('Örn. Analiz II')).toHaveValue('');
  await expect(page.getByPlaceholder('Örn. İntegral Teknikleri')).toHaveValue('');
});
