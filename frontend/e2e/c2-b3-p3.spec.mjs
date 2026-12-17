import { test, expect } from '@playwright/test';

const sample = {
  id: '11111111-1111-4111-8111-111111111111',
  universityName: 'Test Üniversitesi', departmentName: 'Matematik',
  courseName: 'Analiz II', classLevel: 2, topic: 'İntegral',
  contentType: 'NoteOnly', priority: 'Normal', lifecycleStatus: 'Active',
  suggestedMinPrice: 90, suggestedMaxPrice: 140, hasActiveSubmission: false,
  createdAt: '2026-12-01T00:00:00Z', expiresAt: null,
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('notmarket_student_token', 'test-only');
    localStorage.setItem('notmarket_student_profile', JSON.stringify({
      id: '44444444-4444-4444-8444-444444444444', displayName: 'Test', role: 'Student',
    }));
  });
  await page.route(url => url.pathname.startsWith('/api/'), route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/verifications')) return route.fulfill({ json: [{ ...sample, status: 'Approved' }] });
    if (path.endsWith('/quote')) return route.fulfill({ json: { min: 90, max: 140, durationDays: 14, multiplier: 1 } });
    if (path.endsWith('/marketplace')) {
      const json = ['İlk not', '   ', null, 'İkinci not'].map((additionalNotes, i) => ({
        ...sample, additionalNotes, id: sample.id.slice(0, -1) + i, courseName: 'Ders ' + i,
      }));
      return route.fulfill({ json });
    }
    if (path.endsWith('/note-requests') && route.request().method() === 'POST') {
      return route.fulfill({ status: 201, json: { ...sample, ...route.request().postDataJSON() } });
    }
    return route.fulfill({ json: [] });
  });
});

test('C2: geciken tahminler son seçimi değiştirmez, tahminsiz yayın yapılamaz', async ({ page }) => {
  const posts = [];
  page.on('request', req => {
    if (req.method() === 'POST' && req.url().endsWith('/student/note-requests')) posts.push(req.postDataJSON());
  });
  await page.goto('/student/note-requests/new');
  await page.getByPlaceholder('Örn. Analiz II').fill('Analiz II');
  await page.getByPlaceholder('Örn. İntegral Teknikleri').fill('İntegral');
  const publish = page.locator('.note-request-submit');
  const amount = page.locator('.note-request-price-card strong').first();
  await expect(publish).toBeEnabled();
  // Simulate a transport that resolves stale promises even after abort.
  await page.evaluate(async () => {
    const { default: api } = await import('/src/api/studentClient.ts');
    const get = api.get.bind(api);
    window.quotes = {};
    api.get = (url, config) => {
      const n = config?.params?.questionCount;
      if (!url.endsWith('/quote') || !n) return get(url, config);
      return new Promise(resolve => {
        window.quotes[n] = () => resolve({ data: { min: n, max: n + 5, multiplier: 1, durationDays: 14 } });
      });
    };
  });
  await page.locator('.note-content-option').filter({ hasText: 'çalışma soruları' }).click();
  for (const n of [10, 20, 25]) {
    if (n !== 10) await page.getByRole('button', { name: String(n), exact: true }).click();
    await page.waitForFunction(count => !!window.quotes[count], n);
    await expect(amount).toHaveText('Hesaplanıyor…');
    await expect(publish).toBeDisabled();
  }
  await page.locator('.note-request-form').evaluate(form => form.requestSubmit());
  await page.getByPlaceholder('Örn. Analiz II').press('Enter');
  expect(posts).toHaveLength(0);
  for (const n of [25, 20, 10]) {
    await page.evaluate(async count => {
      window.quotes[count]();
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    }, n);
    await expect(amount).toHaveText('25,00–30,00 TL');
    await expect(publish).toBeEnabled();
  }
  await publish.click();
  await expect(page.getByText('Talebiniz yayınlandı')).toBeVisible();
  expect(posts.map(post => post.questionCount)).toEqual([25]);
});

test('B3: yarım seçimde aralık ve odak korunur', async ({ page }) => {
  await page.goto('/student/note-requests/new');
  await page.getByLabel('Notu neye göre istiyorsunuz?').selectOption('date');
  await page.getByLabel('Tarih seçimi').selectOption('range');
  const picker = page.locator('.lesson-range');
  const trigger = picker.locator('.lesson-range__trigger');
  const days = picker.locator('.lesson-range__grid button');
  for (const previous of [false, true]) {
    if (previous) {
      await trigger.click();
      await days.nth(2).click();
      await days.nth(5).click();
      await expect(trigger).not.toHaveText('Aralığı belirle');
      await expect(picker.getByRole('status')).toHaveCount(0);
    }
    const label = await trigger.textContent();
    await trigger.click();
    await days.nth(7).click();
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveText(label);
    await expect(picker.getByRole('status')).toHaveText(previous ? 'Aralık değişmedi.' : 'Aralık seçilmedi.');
  }
});

test('P3: gönderim penceresi sadece seçili talebin dolu ek isteğini gösterir', async ({ page }) => {
  await page.goto('/student/marketplace');
  const modal = page.locator('.marketplace-upload-modal');
  const note = modal.locator('.marketplace-listing__note');
  for (const [i, expected] of ['İlk not', '', '', 'İkinci not'].entries()) {
    const card = page.locator('.marketplace-card').filter({ hasText: 'Ders ' + i });
    await card.getByRole('button', { name: 'Not Gönder' }).click();
    await expect(modal).toBeVisible();
    if (expected) await expect(note).toHaveText('Ek istek ' + expected);
    else await expect(note).toHaveCount(0);
    await modal.getByRole('button', { name: 'Kapat' }).click();
    await expect(modal).toBeHidden();
  }
});
