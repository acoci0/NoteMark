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

test('C2: hızlı klavye seçiminde yalnızca 25 için fiyat istenir', async ({ page }) => {
  const clock = new Date('2026-12-08T10:00:00Z');
  await page.clock.install({ time: clock });

  await page.goto('/student/note-requests/new');

  const publish = page.locator('.note-request-submit');
  await expect(publish).toBeEnabled();

  await page.clock.pauseAt(new Date(clock.getTime() + 60000));

  // Observe invocation synchronously, before network scheduling.
  await page.evaluate(async () => {
    const { default: api } = await import('/src/api/studentClient.ts');
    const get = api.get.bind(api);
    window.quoteCalls = [];

    api.get = (url, config) => {
      if (url.endsWith('/quote')) {
        window.quoteCalls.push({
          ...config.params,
          at: Date.now(),
        });
      }
      return get(url, config);
    };
  });

  const calls = () => page.evaluate(() => window.quoteCalls);

  const study = page.locator('.note-content-option').filter({ hasText: 'çalışma soruları' });
  await study.focus();
  await page.keyboard.press('Enter');

  // Initial StudyQuestions quote must start without advancing time.
  await expect.poll(async () => (await calls()).length).toBe(1);
  expect((await calls())[0].questionCount).toBe(10);
  await expect(publish).toBeEnabled();

  await page.evaluate(() => { window.quoteCalls = []; });

  for (const [n, key] of [[10, 'Space'], [20, 'Enter'], [25, 'Space']]) {
    const choice = page.getByRole('button', { name: String(n), exact: true });
    await choice.focus();
    await page.keyboard.press(key);
    await expect(choice).toHaveClass(/question-count-button--selected/);

    if (n !== 10) await expect(publish).toBeDisabled();
    if (n === 20) await page.clock.runFor(100);
  }

  const selectedAt = await page.evaluate(() => Date.now());

  expect(await calls()).toEqual([]);

  await page.clock.runFor(249);
  expect(await calls()).toEqual([]);
  await expect(publish).toBeDisabled();

  await page.clock.runFor(51);

  await expect.poll(async () => (await calls()).length).toBe(1);

  const result = (await calls())[0];
  expect(result.questionCount).toBe(25);
  expect(result.at - selectedAt).toBeGreaterThanOrEqual(250);
  expect(result.at - selectedAt).toBeLessThanOrEqual(300);

  await page.clock.runFor(500);
  expect(await calls()).toHaveLength(1);

  await page.clock.resume();
  await expect(publish).toBeEnabled();
  await expect(page.locator('.request-price-summary__details')).toContainText('25 soru');
  await expect(page.getByRole('button', { name: '2', exact: true })).toHaveCount(0);
});

test('C2: ilk fiyat, öncelik değişimi ve manuel tekrar gecikmesizdir', async ({ page }) => {
  const calls = [];
  const clock = new Date('2026-12-08T10:00:00Z');
  let failNext = false;

  await page.clock.install({ time: clock });
  await page.clock.pauseAt(new Date(clock.getTime() + 1000));

  await page.route(url => url.pathname.endsWith('/quote'), route => {
    const params = new URL(route.request().url()).searchParams;
    calls.push({
      count: params.get('questionCount'),
      priority: params.get('priority'),
    });

    if (failNext) {
      failNext = false;
      return route.fulfill({ status: 503, json: { message: 'Test' } });
    }

    return route.fulfill({
      json: { min: 120, max: 160, multiplier: 1, durationDays: 14 },
    });
  });

  await page.goto('/student/note-requests/new');

  const publish = page.locator('.note-request-submit');
  const initialTime = await page.evaluate(() => Date.now());

  await expect.poll(() => calls.length).toBe(1);
  expect(calls[0].count).toBeNull();
  await expect(publish).toBeEnabled();
  expect(await page.evaluate(() => Date.now())).toBe(initialTime);

  const study = page.locator('.note-content-option').filter({ hasText: 'çalışma soruları' });
  await study.focus();
  await page.keyboard.press('Enter');

  await expect.poll(() => calls.length).toBe(2);
  expect(calls[1].count).toBe('10');
  await expect(publish).toBeEnabled();

  const choice = page.getByRole('button', { name: '25', exact: true });
  await choice.focus();
  await page.keyboard.press('Enter');

  await expect(publish).toBeDisabled();
  expect(calls).toHaveLength(2);

  failNext = true;

  const priority = page.locator('input[name="request-priority"][value="Priority"]');
  await priority.focus();
  await page.keyboard.press('Space');

  const retry = page.getByRole('button', { name: 'Fiyatı tekrar hesapla' });

  await expect.poll(() => calls.length).toBe(3);
  expect(calls[2]).toEqual({ count: '25', priority: 'Priority' });
  await expect(retry).toBeVisible();
  await expect(publish).toBeDisabled();

  expect(await page.evaluate(() => Date.now())).toBe(initialTime);

  await retry.focus();
  await page.keyboard.press('Enter');

  await expect.poll(() => calls.length).toBe(4);
  expect(calls[3]).toEqual({ count: '25', priority: 'Priority' });
  await expect(publish).toBeEnabled();

  expect(await page.evaluate(() => Date.now())).toBe(initialTime);

  // The cancelled debounce must not generate another request.
  await page.clock.runFor(600);
  expect(calls).toHaveLength(4);

  await page.clock.resume();
});

test('C2: fiyat hatası formu korur ve aynı seçimle yeniden hesaplanır', async ({ page }) => {
  const calls = [];
  const posts = [];
  await page.route(url => url.pathname.endsWith('/quote') && url.searchParams.has('questionCount'), route => {
    calls.push(new URL(route.request().url()).searchParams.get('questionCount'));
    return calls.length === 1
      ? route.fulfill({ status: 503, json: { message: 'Test' } })
      : route.fulfill({ json: { min: 120, max: 160, multiplier: 1, durationDays: 14 } });
  });
  page.on('request', req => {
    if (req.method() === 'POST' && req.url().endsWith('/student/note-requests')) posts.push(req.postDataJSON());
  });
  await page.goto('/student/note-requests/new');
  const course = page.getByPlaceholder('Örn. Analiz II');
  const topic = page.getByPlaceholder('Örn. İntegral Teknikleri');
  const notes = page.locator('.note-request-form textarea');
  await course.fill('Analiz II');
  await topic.fill('İntegral');
  await notes.fill('Çözümleri de ekleyin.');
  await page.locator('.note-content-option').filter({ hasText: 'çalışma soruları' }).click();
  const retry = page.getByRole('button', { name: 'Fiyatı tekrar hesapla' });
  const publish = page.locator('.note-request-submit');
  await expect(retry).toBeVisible();
  await expect(publish).toBeDisabled();
  await page.locator('.note-request-form').evaluate(form => form.requestSubmit());
  await expect(course).toHaveValue('Analiz II');
  await expect(topic).toHaveValue('İntegral');
  await expect(notes).toHaveValue('Çözümleri de ekleyin.');
  await expect(page.locator('.question-count-button--selected')).toHaveText('10');
  await retry.click();
  await expect(page.locator('.note-request-price-card strong').first()).toHaveText('120,00–160,00 TL');
  expect(calls).toEqual(['10', '10']);
  expect(posts).toHaveLength(0);
  await publish.click();
  await expect(page.getByText('Talebiniz yayınlandı')).toBeVisible();
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({ courseName: 'Analiz II', topic: 'İntegral', questionCount: 10,
    additionalNotes: 'Çözümleri de ekleyin.', contentType: 'StudyQuestions' });
});

test('B3: klavyeyle iptal, eski aralık varken ve yokken odağı geri getirir', async ({ page }) => {
  await page.goto('/student/note-requests/new');
  await page.getByLabel('Notu neye göre istiyorsunuz?').selectOption('date');
  await page.getByLabel('Tarih seçimi').selectOption('range');
  const picker = page.locator('.lesson-range');
  const trigger = picker.locator('.lesson-range__trigger');
  const cancel = picker.getByRole('button', { name: 'Değişikliği iptal et' });
  for (const previous of [false, true]) {
    if (previous) {
      await trigger.click();
      const days = picker.locator('.lesson-range__grid button');
      await days.nth(2).click();
      await days.nth(5).click();
      await expect(trigger).not.toHaveText('Aralığı belirle');
    }
    const label = await trigger.textContent();
    await trigger.press('Enter');
    await expect(picker.locator('.lesson-range__grid button[tabindex="0"]')).toBeFocused();
    await expect(cancel).toHaveCount(0);
    await page.keyboard.press('Enter');
    await expect(cancel).toBeVisible();
    await cancel.focus();
    await expect(cancel).toBeFocused();
    await page.keyboard.press(previous ? 'Space' : 'Enter');
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveText(label);
    await expect(picker.getByRole('status')).toHaveText(previous ? 'Aralık değişmedi.' : 'Aralık seçilmedi.');
  }
});

test('P3: 320 px ekranda ek istek iki satır, genişletme ve tek PDF gönderimi', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const text = 'Tüm soruların çözümünü ekleyin. '.repeat(12) + 'Son örnek.';
  const uploads = [];
  await page.route(url => url.pathname.endsWith('/note-requests/marketplace'), route =>
    route.fulfill({ json: [{ ...sample, additionalNotes: text }] }));
  await page.route(url => url.pathname.endsWith('/student/note-submissions'), route => {
    if (route.request().method() !== 'POST') return route.fallback();
    uploads.push(route.request().headers()['content-type']);
    return route.fulfill({ status: 201, json: { id: '5', requestId: sample.id, status: 'Uploaded' } });
  });
  await page.goto('/student/marketplace');
  await page.getByRole('button', { name: 'Not Gönder' }).click();
  const modal = page.locator('.marketplace-upload-modal');
  // Inspect FormData before serialization. WebKit may omit multipart bodies in route metadata.
  await page.evaluate(async () => {
    const { default: api } = await import('/src/api/studentClient.ts');
    api.interceptors.request.use(config => {
      if (config.url === '/student/note-submissions' && config.method === 'post') {
        const file = config.data.get('Document');
        window.sentPdf = { id: config.data.get('RequestId'), name: file.name, type: file.type, size: file.size };
      }
      return config;
    });
  });
  const note = modal.locator('.marketplace-listing__note');
  const more = modal.getByRole('button', { name: 'Tamamını göster' });
  await expect(more).toBeVisible();
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  const height = await note.evaluate(el => {
    const css = getComputedStyle(el);
    return (el.clientHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom)) / parseFloat(css.lineHeight);
  });
  expect(Math.abs(height - 2)).toBeLessThan(0.1);
  await more.click();
  await expect(note).toContainText(text);
  await expect(modal.getByRole('button', { name: 'Daha az göster' })).toHaveAttribute('aria-expanded', 'true');
  expect(await note.evaluate(el => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  expect(await modal.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  expect(uploads).toHaveLength(0);
  await modal.locator('input[type=text]').fill('Pilot notu');
  await modal.locator('input[type=file]').setInputFiles({
    name: 'not.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF'),
  });
  await modal.getByRole('button', { name: "PDF'yi Gönder" }).click();
  await expect(modal).toBeHidden();
  await expect(page.locator('.marketplace-card')).toContainText('Not gönderildi');
  expect(uploads).toHaveLength(1);
  expect(uploads[0]).toContain('multipart/form-data');
  expect(await page.evaluate(() => window.sentPdf)).toEqual({
    id: sample.id, name: 'not.pdf', type: 'application/pdf', size: Buffer.byteLength('%PDF-1.4\n%%EOF'),
  });
});

for (const seconds of [25, 45]) {
  test('PDF upload waits for ' + seconds + 's without replay or early recovery', async ({ page }) => {
    test.setTimeout(85_000);
    let posts = 0;
    let checks = 0;
    await page.route(url => url.pathname.endsWith('/note-requests/marketplace'), route =>
      route.fulfill({ json: [sample] }));
    await page.route(url => url.pathname.includes('/student/note-submissions/attempts/'), route => {
      checks++;
      return route.fulfill({ json: { state: 'unknown' } });
    });
    await page.route(url => url.pathname.endsWith('/student/note-submissions'), async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      posts++;
      await new Promise(resolve => setTimeout(resolve, seconds * 1000));
      await route.fulfill({ status: 202, json: { id: '5', requestId: sample.id, status: 'Uploaded' } });
    });
    await page.goto('/student/marketplace');
    await page.getByRole('button', { name: 'Not Gönder' }).click();
    const modal = page.locator('.marketplace-upload-modal');
    await page.evaluate(async () => {
      const { default: api } = await import('/src/api/studentClient.ts');
      api.interceptors.request.use(config => {
        if (config.url === '/student/note-submissions') {
          window.pdfTimeouts = [api.defaults.timeout, config.timeout];
        }
        return config;
      });
    });
    await modal.locator('input[type=file]').setInputFiles({
      name: 'test.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF'),
    });
    const start = Date.now();
    await modal.getByRole('button', { name: "PDF'yi Gönder" }).click();
    await expect(page.locator('.marketplace-card')).toContainText('Not gönderildi', { timeout: 65_000 });
    expect(Date.now() - start).toBeGreaterThanOrEqual(seconds * 1000);
    expect(await page.evaluate(() => window.pdfTimeouts)).toEqual([15_000, 60_000]);
    expect(posts).toBe(1);
    expect(checks).toBe(0);
  });
}
