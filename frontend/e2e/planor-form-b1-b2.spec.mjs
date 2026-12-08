import { test, expect } from '@playwright/test';

const requestId = '33333333-3333-4333-8333-333333333333';
const userId = '44444444-4444-4444-8444-444444444444';
const verificationId = '22222222-2222-4222-8222-222222222222';
const verified = [{
  id: verificationId, status: 'Approved', universityName: 'Test Üniversitesi',
  facultyName: 'Fen Fakültesi', departmentName: 'Matematik',
  expiresAt: null, createdAt: '2026-12-01T00:00:00Z',
}];
const success = {
  id: requestId, universityName: 'Test Üniversitesi', departmentName: 'Matematik',
  courseName: 'Analiz II', classLevel: 2, topic: 'İntegral', contentType: 'NoteOnly',
  priority: 'Normal', createdAt: '2026-12-07T12:00:00Z', expiresAt: '2026-12-21T12:00:00Z',
};

async function setup(page, onSubmit) {
  await page.addInitScript(({ userId }) => {
    localStorage.setItem('notmarket_student_token', 'planor-frontend-only');
    localStorage.setItem('notmarket_student_profile', JSON.stringify({
      id: userId, email: 'planor@example.invalid', displayName: 'Planör', role: 'Student',
    }));
  }, { userId });
  await page.route(url => url.pathname.startsWith('/api/'), async (route) => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    const send = (data, status = 200) => route.fulfill({
      status, contentType: 'application/json', body: JSON.stringify(data),
      headers: { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS',
        'access-control-allow-headers': 'authorization,content-type' },
    });
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: {
      'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'authorization,content-type' } });
    if (path.endsWith('/student/verifications')) return send(verified);
    if (path.endsWith('/student/note-requests/quote')) return send({
      min: 90, max: 140, multiplier: 1, durationDays: 14,
    });
    if (path.endsWith('/student/note-requests') && method === 'POST') {
      return onSubmit(route, send);
    }
    if (path.includes('/analytics/visits')) return send({ ok: true });
    return send([]);
  });
}

async function readyForm(page) {
  await page.goto('/student/note-requests/new');
  await page.getByPlaceholder('Örn. Analiz II').fill('Analiz II');
  await page.getByLabel('Notu neye göre istiyorsunuz?').selectOption('date');
  await page.getByLabel('Tarih seçimi').selectOption('range');
  await expect(page.getByRole('button', { name: 'Talebi Yayınla' })).toBeEnabled();
}

test('B1: eksik tarih araligi yerel hata ve odak, iki tarih sonrasi basarili POST', async ({ page }) => {
  const posts = [];
  await setup(page, (route, send) => { posts.push(route.request().postDataJSON()); return send(success, 201); });
  await readyForm(page);
  await page.getByRole('button', { name: 'Talebi Yayınla' }).click();
  const picker = page.locator('.lesson-range');
  const trigger = picker.locator('button.lesson-range__trigger');
  await expect(picker.getByRole('alert')).toContainText('başlangıç ve bitiş');
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute('aria-invalid', 'true');
  await expect(trigger).toHaveAttribute('aria-describedby', /-error$/);
  expect(posts).toHaveLength(0);
  await trigger.click();
  const days = picker.locator('.lesson-range__grid button');
  await days.nth(4).click();
  await days.nth(8).click();
  await expect(picker.getByRole('alert')).toHaveCount(0);
  await expect(trigger).toHaveAttribute('aria-invalid', 'false');
  await page.getByRole('button', { name: 'Talebi Yayınla' }).click();
  await expect(page.getByText('Talebiniz yayınlandı')).toBeVisible();
  expect(posts).toHaveLength(1);
  expect(posts[0].lessonDateFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(posts[0].lessonDateTo > posts[0].lessonDateFrom).toBeTruthy();
});

test('B2: ilk gün tek kez canlı bölgede bildirilir, ay degisse görünür, yeniden sec temizler', async ({ page }) => {
  const posts = [];
  await setup(page, (route, send) => { posts.push(route.request().postDataJSON()); return send(success, 201); });
  await readyForm(page);
  const picker = page.locator('.lesson-range');
  await picker.locator('.lesson-range__trigger').click();
  const day = picker.locator('.lesson-range__grid button').nth(19);
  const dateText = await day.getAttribute('aria-label');
  await day.click();
  const announcement = picker.locator('.lesson-range__footer [role="status"]');
  await expect(announcement).toContainText(`Başlangıç: ${dateText}`);
  await expect(announcement).toHaveAttribute('aria-atomic', 'true');
  await picker.getByRole('button', { name: 'Sonraki ay' }).click();
  await expect(announcement).toContainText(`Başlangıç: ${dateText}`);
  await picker.getByRole('button', { name: 'Yeniden seç' }).click();
  await expect(announcement).not.toContainText('Başlangıç:');
  const days = picker.locator('.lesson-range__grid button');
  await days.nth(5).click();
  await days.nth(8).click();
  await page.getByRole('button', { name: 'Talebi Yayınla' }).click();
  await expect(page.getByText('Talebiniz yayınlandı')).toBeVisible();
  expect(posts).toHaveLength(1);
  expect(posts[0].lessonDateTo > posts[0].lessonDateFrom).toBeTruthy();
});

test('B1: tek-gün ve konu akışları değişmedi', async ({ page }) => {
  const posts = [];
  await setup(page, (route, send) => { posts.push(route.request().postDataJSON()); return send(success, 201); });
  await page.goto('/student/note-requests/new');
  await page.getByPlaceholder('Örn. Analiz II').fill('Analiz II');
  await page.getByLabel('Notu neye göre istiyorsunuz?').selectOption('date');
  await page.getByLabel('Tarih seçimi').selectOption('single');
  await page.locator('input[type="date"]').fill('2026-12-01');
  await expect(page.getByRole('button', { name: 'Talebi Yayınla' })).toBeEnabled();
  await page.getByRole('button', { name: 'Talebi Yayınla' }).click();
  await expect(page.getByText('Talebiniz yayınlandı')).toBeVisible();
  expect(posts).toHaveLength(1);
  expect(posts[0].lessonDateFrom).toBe('2026-12-01');
  expect(posts[0].lessonDateTo).toBeNull();
  await page.getByRole('button', { name: 'Yeni talep aç' }).click();
  await page.getByPlaceholder('Örn. Analiz II').fill('Analiz II');
  await page.getByPlaceholder('Örn. İntegral Teknikleri').fill('İntegral');
  await page.getByRole('button', { name: 'Talebi Yayınla' }).click();
  await expect(page.getByText('Talebiniz yayınlandı')).toBeVisible();
  expect(posts).toHaveLength(2);
  expect(posts[1].topic).toBe('İntegral');
  expect(posts[1].lessonDateFrom).toBeNull();
});

test('B1/B2: keyboard range and preserved form', async ({ page }) => {
  const posts = [];

  await page.clock.setFixedTime(
    new Date('2026-12-08T12:00:00Z')
  );

  await setup(page, (route, send) => {
    posts.push(route.request().postDataJSON());
    return send(success, 201);
  });

  await page.goto('/student/note-requests/new');

  const course = page.getByPlaceholder('Örn. Analiz II');
  const topic = page.getByPlaceholder('Örn. İntegral Teknikleri');
  const scope = page.getByLabel('Notu neye göre istiyorsunuz?');
  const publish = page.getByRole('button', { name: 'Talebi Yayınla' });
  const notes = page.locator('textarea').first();

  await course.fill('Analiz II');
  await topic.fill('İntegral Teknikleri');
  await notes.fill('Örnek çözümler de eklensin.');

  await scope.selectOption('date');
  await page.getByLabel('Tarih seçimi').selectOption('range');

  const picker = page.locator('.lesson-range');
  const trigger = picker.locator('.lesson-range__trigger');
  const activeDay = picker.locator('.lesson-range__grid button[tabindex="0"]');

  await expect(publish).toBeEnabled();
  await publish.click();

  await expect(picker.getByRole('alert')).toBeVisible();
  await expect(trigger).toBeFocused();
  expect(posts).toHaveLength(0);

  // Open and select the first day using only the keyboard.
  await page.keyboard.press('Enter');
  await expect(activeDay).toBeFocused();
  const startLabel = await activeDay.getAttribute('aria-label');

  await page.keyboard.press('Enter');

  const announcement = picker.locator('.lesson-range__footer [role="status"]');
  await expect(announcement).toContainText(`Başlangıç: ${startLabel}`);

  // A partially selected range must not be submitted.
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();

  await publish.click();
  await expect(picker.getByRole('alert')).toBeVisible();
  expect(posts).toHaveLength(0);

  // Reopen, select start and end using Enter and arrow navigation.
  await page.keyboard.press('Enter');
  await expect(activeDay).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(activeDay).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(activeDay).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(trigger).toBeFocused();
  await expect(picker.getByRole('alert')).toHaveCount(0);
  await expect(trigger).toHaveAttribute('aria-invalid', 'false');

  // Existing form fields must survive the validation flow.
  await expect(course).toHaveValue('Analiz II');
  await expect(notes).toHaveValue('Örnek çözümler de eklensin.');

  await scope.selectOption('topic');
  await expect(topic).toHaveValue('İntegral Teknikleri');

  await scope.selectOption('date');
  await expect(trigger).toContainText('8');

  await publish.click();
  await expect(page.getByText('Talebiniz yayınlandı')).toBeVisible();

  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({
    courseName: 'Analiz II',
    lessonDateFrom: '2026-12-08',
    lessonDateTo: '2026-12-10',
    additionalNotes: 'Örnek çözümler de eklensin.',
    topic: null,
  });
});
