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


const records = [
  {
    ...requestBase,
    courseName: 'Analiz II',
    topic: 'İntegral Teknikleri',
    expiresAt: null,
    contentType: 'StudyQuestions',
    questionCount: 15,
  },
  {
    ...requestBase,
    id: '66666666-6666-4666-8666-666666666666',
    courseName: 'Lineer Cebir',
    topic: 'Matrisler',
    priority: 'Urgent',
    expiresAt: null,
    contentType: 'StudyQuestions',
    questionCount: 25,
  },
  {
    ...requestBase,
    id: '77777777-7777-4777-8777-777777777777',
    courseName: 'İntegral Uygulamaları',
    topic: 'Alan Hesabı',
    expiresAt: null,
  },
];

const searchField = page =>
  page.getByRole('searchbox', {
    name: 'Gösterilen taleplerde ara',
  });

const headings = page =>
  page.locator('.marketplace-card h2');

async function openBoard(page) {
  let calls = 0;

  await setup(page, {
    board: route => {
      calls++;
      const priority = new URL(
        route.request().url()
      ).searchParams.get('priority');

      return body(
        route,
        records.filter(
          item => !priority || item.priority === priority
        )
      );
    },
  });

  await page.goto('/student/marketplace');
  await expect(headings(page)).toHaveCount(3);

  return () => calls;
}

test('D2-01: Türkçe büyük küçük harf eşleşmesi', async ({ page }) => {
  await openBoard(page);

  await searchField(page).fill('İntegral');

  await expect(headings(page)).toHaveText([
    'Analiz II',
    'İntegral Uygulamaları',
  ]);

  await searchField(page).fill('integral');

  await expect(headings(page)).toHaveText([
    'Analiz II',
    'İntegral Uygulamaları',
  ]);
});

test('D2-02: ders ve konu alanlarında arama', async ({ page }) => {
  await openBoard(page);

  await searchField(page).fill('Lineer Cebir');
  await expect(headings(page)).toHaveText(['Lineer Cebir']);

  await searchField(page).fill('Matrisler');
  await expect(headings(page)).toHaveText(['Lineer Cebir']);
});

test('D2-03: öncelik filtresiyle birlikte çalışır', async ({ page }) => {
  await openBoard(page);

  await searchField(page).fill('Matrisler');
  await page.getByRole('button', { name: 'Acil', exact: true }).click();

  await expect(headings(page)).toHaveText(['Lineer Cebir']);

  await expect(
    page.getByRole('button', { name: 'Acil', exact: true })
  ).toHaveAttribute('aria-pressed', 'true');

  await searchField(page).fill('integral');

  await expect(
    page.getByRole('heading', {
      name: 'Gösterilen kartlarda eşleşme yok',
    })
  ).toBeVisible();
});

test('D2-04: arama ek API isteği oluşturmaz', async ({ page }) => {
  const calls = await openBoard(page);
  const before = calls();

  for (const value of ['İ', 'İn', 'İnt', 'integral']) {
    await searchField(page).fill(value);
  }

  await expect(headings(page)).toHaveCount(2);
  await page.waitForTimeout(800);

  expect(calls()).toBe(before);
});

test('D2-05: eşleşme yok mesajı ayrı gösterilir', async ({ page }) => {
  await openBoard(page);

  await searchField(page).fill('eşleşmeyen-ders');

  await expect(headings(page)).toHaveCount(0);

  await expect(
    page.getByRole('heading', {
      name: 'Gösterilen kartlarda eşleşme yok',
    })
  ).toBeVisible();

  await expect(
    page.getByRole('heading', { name: 'Henüz talep yok' })
  ).toHaveCount(0);

  await expect(
    page.getByRole('heading', { name: 'Pano yüklenemedi' })
  ).toHaveCount(0);

  await expect(
    page.getByRole('button', { name: 'Aramayı temizle' })
  ).toBeVisible();
});

test('D2-06: temizleme kart sırasını geri getirir', async ({ page }) => {
  await openBoard(page);

  const original = await headings(page).allTextContents();

  await searchField(page).fill('integral');
  await expect(headings(page)).toHaveCount(2);

  await page.getByRole('button', {
    name: 'Aramayı temizle',
  }).click();

  await expect(searchField(page)).toHaveValue('');
  await expect(headings(page)).toHaveText(original);

  await searchField(page).fill('integral');
  await page.reload();

  await expect(searchField(page)).toHaveValue('');
  await expect(headings(page)).toHaveText(original);
});

const topicExample =
  'Örn. Kısmi integrasyon ve bir çözümlü örnek';

const dateExample =
  'Örn. Seçtiğim derslerde çözülen örnekler de dahil olsun';

const scopeField = page =>
  page.getByLabel('Notu neye göre istiyorsunuz?');

const notesField = page => page.locator('textarea');

async function openRequest(page, options = {}) {
  await setup(page, options);
  await page.goto('/student/note-requests/new');
  await expect(notesField(page)).toBeVisible();
}

test('P1-01: konu örneği yardımcı metindir', async ({ page }) => {
  await openRequest(page);

  await expect(page.getByText(topicExample, {
    exact: true,
  })).toBeVisible();

  await expect(notesField(page)).toHaveValue('');
});

test('P1-02: tarih aralığı örneği doğru gösterilir', async ({ page }) => {
  await openRequest(page);

  await scopeField(page).selectOption('date');
  await page.getByLabel('Tarih seçimi').selectOption('range');

  await expect(page.getByText(dateExample, {
    exact: true,
  })).toBeVisible();

  await expect(page.getByText(topicExample, {
    exact: true,
  })).toHaveCount(0);

  await expect(notesField(page)).toHaveValue('');
});

test('P1-03: kapsam değişirken öğrenci metni korunur', async ({ page }) => {
  await openRequest(page);

  const custom = 'Öğrencinin kendi açıklaması';

  await notesField(page).fill(custom);
  await scopeField(page).selectOption('date');

  await expect(notesField(page)).toHaveValue(custom);

  await scopeField(page).selectOption('topic');

  await expect(notesField(page)).toHaveValue(custom);
});

test('P1-04: boş açıklamada örnek API payloadına girmez', async ({ page }) => {
  const payloads = [];

  await openRequest(page, {
    create: route => {
      payloads.push(route.request().postDataJSON());
      return body(route, created, 201);
    },
  });

  await page.getByPlaceholder('Örn. Analiz II').fill('Analiz II');

  await page.getByPlaceholder(
    'Örn. İntegral Teknikleri'
  ).fill('İntegral Teknikleri');

  await expect(notesField(page)).toHaveValue('');

  await page.getByRole('button', {
    name: 'Talebi Yayınla',
  }).click();

  await expect(
    page.getByText('Talebiniz yayınlandı')
  ).toBeVisible();

  expect(payloads).toHaveLength(1);
  expect(payloads[0].additionalNotes).toBeNull();

  expect(JSON.stringify(payloads[0])).not.toContain(topicExample);
  expect(JSON.stringify(payloads[0])).not.toContain(dateExample);
});

async function openUpload(page, courseName) {
  await page.locator('.marketplace-card').filter({
    has: page.getByRole('heading', {
      name: courseName,
      exact: true,
    }),
  }).getByRole('button', { name: 'Not Gönder' }).click();

  const modal = page.locator('.marketplace-upload-modal');
  await expect(modal).toBeVisible();

  return modal;
}

test('P2-01: kontrol hatırlatması zorunlu onay oluşturmaz', async ({ page }) => {
  await openBoard(page);

  const modal = await openUpload(page, 'Analiz II');

  for (const text of [
    'Ders ve konu/tarih taleple eşleşiyor mu?',
    'Sayfalar okunuyor mu?',
    'İlgisiz kişisel bilgi var mı?',
  ]) {
    await expect(modal.getByText(text, {
      exact: true,
    })).toBeVisible();
  }

  await expect(
    modal.locator('input[type=checkbox]')
  ).toHaveCount(0);
});

test('P2-02: soru sayısı seçilen talebe aittir', async ({ page }) => {
  await openBoard(page);

  const modal = await openUpload(page, 'Analiz II');
  const summary = modal.locator('.marketplace-upload-summary');

  await expect(summary.getByText('15', {
    exact: true,
  })).toBeVisible();

  await modal.getByRole('button', { name: 'Vazgeç' }).click();

  await openUpload(page, 'Lineer Cebir');

  await expect(summary.getByText('25', {
    exact: true,
  })).toBeVisible();

  await expect(summary.getByText('15', {
    exact: true,
  })).toHaveCount(0);

  await modal.getByRole('button', { name: 'Vazgeç' }).click();

  await openUpload(page, 'İntegral Uygulamaları');

  await expect(summary.getByText('Soru sayısı', {
    exact: true,
  })).toHaveCount(0);
});

test('P2-03: 320 px dosya seçici ve gönderme düğmesi erişilebilir', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openBoard(page);

  const modal = await openUpload(page, 'Analiz II');

  const file = modal.locator('input[type=file]');
  const send = modal.getByRole('button', {
    name: "PDF'yi Gönder",
  });

  for (const control of [file, send]) {
    await control.scrollIntoViewIfNeeded();
    await expect(control).toBeVisible();
    await expect(control).toBeEnabled();

    const rect = await control.boundingBox();

    expect(rect).not.toBeNull();
    expect(rect.x).toBeGreaterThanOrEqual(-1);
    expect(rect.x + rect.width).toBeLessThanOrEqual(321);
    expect(rect.y).toBeGreaterThanOrEqual(-1);
    expect(rect.y + rect.height).toBeLessThanOrEqual(569);

    await control.click({ trial: true });
  }
});

test('P2-04: PDF gönderimi tek POST ile tamamlanır', async ({ page }) => {
  const posts = [];

  await setup(page, {
    board: route => body(route, records),

    upload: route => {
      posts.push({
        key: route.request().headers()['idempotency-key'],
        payload: route.request().postData(),
      });

      return body(route, {
        id: 'submission-p2',
        requestId: records[0].id,
        status: 'Uploaded',
      }, 201);
    },
  });

  await page.goto('/student/marketplace');

  const modal = await openUpload(page, 'Analiz II');

  await modal.locator('input[type=file]').setInputFiles({
    name: 'p2-test.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n%%EOF'),
  });

  await modal.getByRole('button', {
    name: "PDF'yi Gönder",
  }).click();

  await expect(modal).toHaveCount(0);

  await expect(
    page.locator('.marketplace-card').first()
  ).toContainText('Not gönderildi');

  expect(posts).toHaveLength(1);
  expect(posts[0].key).toMatch(/^[0-9a-f-]{36}$/);
  expect(posts[0].payload).toContain(records[0].id);
  expect(posts[0].payload).toContain('p2-test.pdf');
});

test('Pano filtreleri: 320 px temalı öncelik seçimi ve klavyeyle temizleme', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await openBoard(page);

  const group = page.getByRole('group', { name: 'Talepleri önceliğe göre filtrele' });
  const all = group.getByRole('button', { name: 'Tümü', exact: true });
  const priority = group.getByRole('button', { name: 'Öncelikli', exact: true });
  await expect(all).toHaveAttribute('aria-pressed', 'true');

  for (const theme of ['dark', 'light']) {
    await page.locator('.student-app-shell').evaluate((element, value) => {
      element.setAttribute('data-theme', value);
    }, theme);
    await expect(group).toHaveCSS('display', 'grid');
    const groupBox = await group.boundingBox();
    expect(groupBox.x).toBeGreaterThanOrEqual(0);
    expect(groupBox.x + groupBox.width).toBeLessThanOrEqual(320);
    for (const option of await group.getByRole('button').all()) {
      const box = await option.boundingBox();
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x + box.width).toBeLessThanOrEqual(groupBox.x + groupBox.width);
    }
    await searchField(page).fill('Analiz');
    await expect(page.getByRole('button', { name: 'Aramayı temizle' })).toHaveClass(/nm-action--accent/);
    await priority.focus();
    await priority.press('Enter');
    await expect(priority).toHaveAttribute('aria-pressed', 'true');
    const reset = page.getByRole('button', { name: 'Filtreleri temizle' });
    await expect(reset).toHaveClass(/nm-action--accent/);
    await reset.focus();
    await reset.press('Enter');
    await expect(all).toHaveAttribute('aria-pressed', 'true');
    await expect(searchField(page)).toHaveValue('Analiz');
    await expect(headings(page)).toHaveText(['Analiz II']);
    await page.getByRole('button', { name: 'Aramayı temizle' }).click();
    await expect(headings(page)).toHaveCount(3);
  }
});

for (const width of [320, 1100]) {
  test(`Talep Panosu: ortak boş ekran butonu ve filtre çubuğu (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await setup(page, { board: route => body(route, []) });
    const signature = locator => locator.evaluate(el => {
      const css = getComputedStyle(el);
      const bounds = el.getBoundingClientRect();
      const icon = el.querySelector('svg').getBoundingClientRect();
      return {
        size: [bounds.width, bounds.height, icon.width, icon.height],
        style: ['color', 'backgroundImage', 'backgroundColor', 'border', 'borderRadius',
          'boxShadow', 'padding', 'fontSize', 'fontWeight', 'lineHeight', 'gap',
          'transition', 'outlineColor', 'outlineWidth', 'outlineOffset'].map(key => css[key]),
      };
    });

    await page.goto('/student/marketplace');
    const bar = page.getByRole('group', { name: 'Talepleri önceliğe göre filtrele' });
    const urgent = bar.getByRole('button', { name: 'Acil' });
    await urgent.click();
    await expect(urgent).toHaveAttribute('aria-pressed', 'true');
    const reset = page.getByRole('button', { name: 'Filtreleri temizle' });
    await expect(reset).toBeVisible();
    await page.mouse.move(0, 0);
    const resetDefault = await signature(reset);
    await page.keyboard.press('Tab');
    await reset.focus();
    const resetFocus = await signature(reset);

    expect(await bar.evaluate(el => {
      const group = el.getBoundingClientRect();
      return [...el.querySelectorAll('button')].every(button => {
        const bounds = button.getBoundingClientRect();
        return bounds.left >= group.left && bounds.right <= group.right;
      }) && group.right <= window.innerWidth;
    })).toBe(true);
    await reset.click();
    await expect(bar.getByRole('button', { name: 'Tümü' })).toHaveAttribute('aria-pressed', 'true');
    await expect(reset).toHaveCount(0);

    await page.goto('/student/note-requests/paused');
    const myRequests = page.getByRole('link', { name: 'Taleplerime Git' });
    await expect(myRequests).toBeVisible();
    await page.mouse.move(0, 0);
    expect(await signature(myRequests)).toEqual(resetDefault);
    await page.keyboard.press('Tab');
    await myRequests.focus();
    expect(await signature(myRequests)).toEqual(resetFocus);
    await myRequests.click();
    await expect(page).toHaveURL(/\/student\/note-requests$/);
  });
}

for (const [path, endpoint, empty] of [
  ['note-requests', 'student/note-requests/mine', '.notmark-request-board-empty, .student-request-count'],
  ['note-requests/paused', 'student/note-requests/mine', '.notmark-request-board-empty, .student-request-count'],
  ['purchases', 'orders', '.student-purchases-empty, .student-purchases-count'],
  ['note-submissions', 'student/note-submissions', '.note-submissions-empty, .note-submissions-count'],
]) {
  test('Yükleme hatasında boş liste gösterilmez: ' + path, async ({ page }) => {
    await setup(page);
    await page.route(url => url.pathname.endsWith('/api/' + endpoint),
      route => body(route, { message: 'Liste yüklenemedi.' }, 500));
    await page.goto('/student/' + path);
    const alert = page.locator('.nm-feedback--error[role="alert"]');
    await expect(alert).toBeVisible();
    await expect(alert.locator('svg')).toBeVisible();
    await expect(page.locator(empty)).toHaveCount(0);
    const colors = [];
    for (const theme of ['light', 'dark']) {
      await page.locator('.student-app-shell').evaluate((el, value) => el.dataset.theme = value, theme);
      await expect(alert).toHaveCSS('background-image', /linear-gradient/);
      colors.push(await alert.evaluate(el => getComputedStyle(el).backgroundImage));
    }
    expect(colors[0]).not.toBe(colors[1]);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(alert).toHaveCSS('animation-name', 'none');
  });
}

test('Fiyat hatası ve temalı yeniden hesaplama', async ({ page }) => {
  await setup(page);
  let failed = true;
  await page.route(url => url.pathname.endsWith('/student/note-requests/quote'), route =>
    failed ? body(route, {}, 500) : body(route, { min: 90, max: 140, multiplier: 1, durationDays: 14 }));
  await page.goto('/student/note-requests/new');
  const retry = page.getByRole('button', { name: 'Fiyatı tekrar hesapla' });
  await expect(page.locator('.request-price-error')).toContainText('Hesaplanamadı');
  await expect(retry).toHaveClass(/nm-action--accent/);
  await expect(retry).toHaveCSS('background-image', /linear-gradient/);
  failed = false;
  await retry.click();
  await expect(page.locator('.request-price-summary strong').first()).toContainText('140');
  await expect(retry).toHaveCount(0);
});

for (const width of [320, 1100]) {
  test('Pano sıralaması, arama ve klavye ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const items = [
      { ...records[0], courseName: 'Şiir', createdAt: '2026-01-02', expiresAt: null,
        suggestedMinPrice: 45, suggestedMaxPrice: 200 },
      { ...records[1], courseName: 'Tarih', createdAt: '2026-01-03', expiresAt: '2099-02-01',
        suggestedMinPrice: 15, suggestedMaxPrice: 120 },
      { ...records[2], courseName: 'Sanat', createdAt: '2026-01-01', expiresAt: '2099-01-01',
        suggestedMinPrice: 25, suggestedMaxPrice: 150 },
    ].map(item => ({ ...item, topic: 'Ders' }));
    let calls = 0;
    await setup(page, { board: route => { calls++; return body(route, items); } });
    await page.goto('/student/marketplace');
    await expect(headings(page)).toHaveText(['Şiir', 'Tarih', 'Sanat']);
    const initialCalls = calls;
    const bar = page.locator('.marketplace-board-toolbar');
    const toggle = bar.locator('summary');
    await expect(bar.getByText('Öncelik', { exact: true })).toHaveCount(0);
    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(bar.locator('.board-sort-options')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(toggle).toBeFocused();
    await expect(bar.locator('.board-sort-options')).toBeHidden();
    for (const [option, order] of [
      ['En yeni', [1, 0, 2]], ['En eski', [2, 0, 1]], ['En yüksek fiyat', [0, 2, 1]],
      ['En düşük fiyat', [1, 2, 0]], ['Son günü yaklaşan', [2, 1, 0]],
      ['Ders adı (A–Z)', [2, 0, 1]], ['Önerilen', [0, 1, 2]],
    ]) {
      await toggle.click();
      const choice = bar.getByRole('button', { name: option, exact: true });
      await expect(choice).toBeVisible();
      const box = await choice.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      await choice.click();
      await expect(headings(page)).toHaveText(order.map(i => items[i].courseName));
      if (option === 'En yeni') {
        await searchField(page).fill('a');
        await expect(headings(page)).toHaveText(['Tarih', 'Sanat']);
        await searchField(page).clear();
      }
    }
    expect(calls).toBe(initialCalls);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const group = bar.locator('.request-priority-filter');
    expect(await group.evaluate(el => getComputedStyle(el, '::before').transitionDuration)).toBe('0s');
  });
}

test('Pano araç çubuğu: hizalama, arama ve tema parıltısı', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  const calls = await openBoard(page);
  const before = calls();
  const bar = page.locator('.marketplace-board-toolbar');
  const input = bar.getByRole('searchbox');
  await expect(input).toHaveAttribute('placeholder', 'Ders veya konu ara...');
  await expect(bar.locator('.marketplace-board-search > svg')).toBeVisible();
  await expect(bar).not.toContainText('Gösterilen talep:');
  await expect(page.locator('.board-result-status')).toHaveCSS('clip-path', 'inset(50%)');
  const description = await page.locator('.marketplace-board-header > p').boundingBox();
  const bounds = await bar.boundingBox();
  expect(Math.abs(bounds.y - description.y - description.height - 28)).toBeLessThan(1);
  if (browserName === 'chromium') {
    await page.mouse.move(0, 0);
    const border = await bar.evaluate(el => getComputedStyle(el).borderColor);
    await bar.hover();
    await expect(bar).not.toHaveCSS('border-color', border);
  }
  const controls = bar.locator('.request-priority-filter, .board-sort, .marketplace-board-search');
  await expect(controls).toHaveCount(3);
  for (const width of [1280, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 850 });
    const layout = await controls.evaluateAll(els => els.map(el => {
      const r = el.getBoundingClientRect();
      return [r.left, r.right, r.top + r.height / 2, r.height];
    }));
    for (const [left, right, , height] of layout) {
      expect(left).toBeGreaterThanOrEqual(0);
      expect(right).toBeLessThanOrEqual(width);
      expect(height).toBeGreaterThanOrEqual(44);
    }
    if (width === 1280) {
      expect(layout[0][1]).toBeLessThan(layout[1][0]);
      expect(layout[1][1]).toBeLessThan(layout[2][0]);
      for (const item of layout) expect(Math.abs(item[2] - layout[0][2])).toBeLessThan(1);
    }
    await input.fill('Analiz');
    await expect(headings(page)).toHaveText(['Analiz II']);
    await bar.getByRole('button', { name: 'Aramayı temizle' }).click();
    await expect(input).toBeFocused();
    await expect(headings(page)).toHaveCount(3);
    expect(await bar.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  }
  expect(calls()).toBe(before);
});

test('Pano aramasında simge ve metin aynı yüzeyi kullanır', async ({ page }) => {
  await openBoard(page);
  const field = searchField(page);
  const wrapper = page.locator('.marketplace-board-search');
  for (const theme of ['dark', 'light']) {
    await page.locator('.student-app-shell').evaluate((el, name) => el.dataset.theme = name, theme);
    await field.blur();
    await expect(field).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await field.fill('tekni');
    await expect(field).toBeFocused();
    await expect(headings(page)).toHaveText(['Analiz II']);
    await expect(field).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(field).toHaveCSS('background-image', 'none');
    await expect(field).toHaveCSS('box-shadow', 'none');
    await expect(wrapper).not.toHaveCSS('box-shadow', 'none');
    await wrapper.getByRole('button', { name: 'Aramayı temizle' }).click();
    await expect(field).toBeFocused();
    await expect(headings(page)).toHaveCount(3);
  }
});
