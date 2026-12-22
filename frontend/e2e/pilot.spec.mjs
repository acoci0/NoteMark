import { test, expect } from '@playwright/test';

const requestBase = {
  id: '11111111-1111-4111-8111-111111111111', universityName: 'Test Üniversitesi',
  departmentName: 'Matematik', courseName: 'Analiz II', classLevel: 2,
  topic: 'İntegral Teknikleri', contentType: 'NoteOnly', questionCount: null,
  additionalNotes: '', suggestedMinPrice: 90, suggestedMaxPrice: 140,
  lifecycleStatus: 'Active', priority: 'Normal', hasActiveSubmission: false,
  createdAt: new Date(Date.now() - 86_400_000).toISOString(),
  expiresAt: new Date(Date.now() + 13 * 86_400_000).toISOString(),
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
  await expect(page.locator('.board-result-status')).toHaveText('Gösterilen talep: 1');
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
async function pickPdf(page) {
  await page.goto('/student/marketplace');
  const modal = page.locator('.marketplace-upload-modal');
  await page.getByRole('button', { name: 'Not Gönder' }).click();
  await modal.locator('input[type=text]').fill('Pilot notu');
  await modal.locator('input[type=file]').setInputFiles({
    name: 'not.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF'),
  });
  return modal;
}
const uploaded = { id: '5', requestId: requestBase.id, status: 'Uploaded' };

test('E1/E2: bağlantı kesilirse sonuç kesinleşmeden tekrar POST gönderilmez', async ({ page }) => {
  const keys = [];
  let statusChecks = 0;
  await setup(page, {
    upload: route => {
      keys.push(route.request().headers()['idempotency-key']);
      return keys.length === 1 ? route.abort('connectionreset') : body(route, uploaded, 202);
    },
    attempts: route => {
      expect(route.request().url()).toContain(`/${requestBase.id}/${keys[0]}`);
      if (route.request().method() === 'GET') { statusChecks++; return body(route, { state: 'unknown' }); }
      expect(route.request().url()).toMatch(/\/close$/);
      return body(route, { state: 'failed' });
    },
  });
  const modal = await pickPdf(page);
  const send = page.getByRole('button', { name: "PDF'yi Gönder" });
  await send.click();
  const check = page.getByRole('button', { name: 'Durumu tekrar kontrol et' });
  await expect(check).toBeEnabled();
  await check.click();
  await expect(check).toBeEnabled();
  expect(statusChecks).toBe(2);
  expect(keys).toHaveLength(1);
  expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
  await expect(send).toHaveCount(0);
  await page.mouse.click(4, 4);
  await expect(modal.locator('input[type=text]')).toHaveValue('Pilot notu');
  await expect(modal.locator('input[type=file]')).toHaveValue(/not\.pdf$/);
  await page.getByRole('button', { name: 'Bekleyen denemeyi kapat' }).click();
  await expect(send).toBeEnabled();
  await send.click();
  await expect(modal).toHaveCount(0);
  expect(keys).toHaveLength(2);
  expect(keys[1]).not.toBe(keys[0]);
  await expect(page.locator('article.marketplace-card')).toContainText('Not gönderildi');
});

for (const error of ['response-lost', 'conflict']) {
  test(`PDF: ${error} sonrası yalnız aynı deneme doğrulanır ve kart yenilemeden güncellenir`, async ({ page }) => {
    let key;
    let posts = 0;
    let checks = 0;
    await setup(page, {
      upload: route => {
        posts++;
        key = route.request().headers()['idempotency-key'];
        return error === 'conflict' ? body(route, { code: 'upload_in_progress' }, 409) : route.abort('connectionreset');
      },
      attempts: route => {
        checks++;
        expect(route.request().method()).toBe('GET');
        expect(route.request().url()).toContain(`/${requestBase.id}/${key}`);
        return checks === 1 && error === 'conflict' ? body(route, { state: 'unknown' })
          : body(route, { state: 'saved', submission: uploaded });
      },
    });
    const modal = await pickPdf(page);
    await page.getByRole('button', { name: "PDF'yi Gönder" }).click();
    if (error === 'conflict') {
      const check = page.getByRole('button', { name: 'Durumu tekrar kontrol et' });
      await expect(check).toBeEnabled();
      await page.reload();
      await page.getByRole('button', {
        name: 'Bekleyen gönderimin durumunu kontrol et',
        exact: true
      }).click();
      await expect(page.getByRole('button', { name: "PDF'yi Gönder" })).toHaveCount(0);
      await check.click();
    }
    await expect(modal).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.locator('article.marketplace-card')).toContainText('Not gönderildi');
    expect(posts).toBe(1);
  });
}

test('PDF: kesin reddedilen dosya yerinde düzeltilip yeniden gönderilebilir', async ({ page }) => {
  let posts = 0;
  await setup(page, { upload: route => ++posts === 1 ? body(route, { message: 'Geçersiz PDF' }, 400) : body(route, uploaded, 202) });
  const modal = await pickPdf(page);
  const send = page.getByRole('button', { name: "PDF'yi Gönder" });
  await send.click();
  await expect(modal.getByRole('alert')).toContainText('Geçersiz PDF');
  await expect(modal.locator('input[type=file]')).toHaveValue(/not\.pdf$/);
  await send.click();
  await expect(modal).toHaveCount(0);
  expect(posts).toBe(2);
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
  const description = page.locator('.student-requests-header p');
  await expect(description).toHaveText('Yeni talep kartınız oluşturuldu.');
  await page.reload();
  await expect(description).toHaveText('Talebinizin detaylarını inceleyin.');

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
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Vazgeç' }).click();
  await page.getByRole('button', { name: 'Not Gönder' }).nth(1).click();
  await expect(page.locator('.marketplace-upload-modal input[type=file]')).toHaveValue('');
  await expect(page.locator('.marketplace-upload-modal input[type=text]')).toHaveValue('Lineer Cebir - İntegral Teknikleri');
});

test('C1/G2: süre metinleri 14 gün, 7 gün ve 3 gün; 49. saatte spotlight sürer', async ({ page }) => {
  await setup(page, { board: route => body(route, [{
    ...requestBase, priority: 'Priority',
    createdAt: '2026-12-07T00:00:00Z',
    expiresAt: '2026-12-10T00:00:00Z',
    spotlightUntil: '2026-12-10T00:00:00Z',
    closesAt: '2026-12-10T21:00:00Z',
  }]) });
  await page.clock.install({ time: new Date('2026-12-09T01:00:00Z') });
  await page.goto('/student/marketplace');
  await expect(page.locator('.marketplace-card--spotlight')).toHaveCount(1);
  await page.clock.fastForward(44 * 60 * 60 * 1000 - 15000);
  await expect(page.locator('.marketplace-card--spotlight')).toHaveCount(1);
  await page.clock.fastForward(16000);
  await expect(page.locator('.marketplace-card')).toHaveCount(0);
  await page.goto('/student/note-requests/new');
  await expect(page.getByText('14 gün', { exact: false }).first()).toBeVisible();
  await expect(page.getByText('7 gün', { exact: false }).first()).toBeVisible();
  await expect(page.getByText('3 gün', { exact: false }).first()).toBeVisible();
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

test('PDF SECURITY: iki sekme eşzamanlı gönderimde tek POST', async ({ page, context }) => {
  let posts = 0;
  let release;
  const gate = new Promise(resolve => { release = resolve; });

  const options = {
    upload: async route => {
      posts++;
      await gate;
      return route.abort('connectionreset');
    },
    attempts: route => body(route, { state: 'unknown' }),
  };

  await setup(page, options);
  const second = await context.newPage();
  await setup(second, options);

  const firstModal = await pickPdf(page);
  const secondModal = await pickPdf(second);

  try {
    await Promise.all([
      firstModal.getByRole('button', { name: "PDF'yi Gönder" }).click(),
      secondModal.getByRole('button', { name: "PDF'yi Gönder" }).click(),
    ]);

    await expect.poll(() => posts).toBe(1);

    await expect.poll(async () => {
      const a = await firstModal.getByRole('button', {
        name: "PDF'yi Gönder"
      }).count();
      const b = await secondModal.getByRole('button', {
        name: "PDF'yi Gönder"
      }).count();
      return a + b;
    }).toBe(0);
  } finally {
    release();
  }

  await expect(firstModal.getByRole('button', {
    name: 'Durumu tekrar kontrol et'
  })).toBeEnabled();

  expect(posts).toBe(1);
});

test('PDF SECURITY: eski aktif kayıt yeni denemenin başarı kanıtı değildir', async ({ page }) => {
  let posts = 0;
  let checks = 0;
  let active = false;
  let key;

  await setup(page, {
    board: route => body(route, [{
      ...requestBase,
      hasActiveSubmission: active,
    }]),
    upload: route => {
      posts++;
      key = route.request().headers()['idempotency-key'];
      active = true;
      return route.abort('connectionreset');
    },
    attempts: route => {
      checks++;
      expect(route.request().url()).toContain(
        `/${requestBase.id}/${key}`
      );
      return body(route, { state: 'unknown' });
    },
  });

  const modal = await pickPdf(page);
  await modal.getByRole('button', {
    name: "PDF'yi Gönder"
  }).click();

  await expect(modal.getByRole('button', {
    name: 'Durumu tekrar kontrol et'
  })).toBeEnabled();

  await page.reload();

  const card = page.locator('article.marketplace-card');

  await expect(card).not.toContainText('Not gönderildi');

  await card.getByRole('button', {
    name: /durum/i
  }).click();

  await modal.getByRole('button', {
    name: 'Durumu tekrar kontrol et'
  }).click();

  await expect(modal.getByRole('alert')).toContainText(
    'henüz doğrulanmadı'
  );

  await expect(modal.getByRole('button', {
    name: "PDF'yi Gönder"
  })).toHaveCount(0);

  expect(posts).toBe(1);
  expect(checks).toBe(2);
});

test('PDF SECURITY: ilk POST sürerken erken kontrol ve tekrar gönderim engellenir', async ({ page }) => {
  let posts = 0;
  let checks = 0;
  let release;

  const gate = new Promise(resolve => { release = resolve; });

  await setup(page, {
    upload: async route => {
      posts++;
      await gate;
      return body(route, uploaded, 202);
    },
    attempts: route => {
      checks++;
      return body(route, { state: 'unknown' });
    },
  });

  const modal = await pickPdf(page);

  try {
    await modal.getByRole('button', {
      name: "PDF'yi Gönder"
    }).click();

    await expect.poll(() => posts).toBe(1);

    await expect(modal.getByRole('button', {
      name: 'Durumu tekrar kontrol et'
    }).and(modal.locator(':enabled'))).toHaveCount(0);

    await expect(modal.getByRole('button', {
      name: 'Bekleyen denemeyi kapat'
    }).and(modal.locator(':enabled'))).toHaveCount(0);

    await expect(modal.getByRole('button', {
      name: "PDF'yi Gönder"
    })).toHaveCount(0);

    expect(checks).toBe(0);
  } finally {
    release();
  }

  await expect(modal).toHaveCount(0);

  await expect(page.locator('article.marketplace-card'))
    .toContainText('Not gönderildi');

  expect(posts).toBe(1);
  expect(checks).toBe(0);
});


// PDF RECOVERY FINAL

const recoveryScope =
  `notmark:pdf-attempt:44444444-4444-4444-8444-444444444444:${requestBase.id}`;

const recoveryKey = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const legacyKey = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

test('PDF RECOVERY: eski anahtar kaybolmadan taşınır', async ({ page }) => {
  await setup(page);
  await page.addInitScript(({ scope, key }) => {
    sessionStorage.setItem(scope, key);
  }, { scope: recoveryScope, key: legacyKey });

  await page.goto('/student/marketplace');

  await expect.poll(() => page.evaluate(
    scope => localStorage.getItem(scope), recoveryScope
  )).toBe(legacyKey);

  await expect(page.getByRole('button', {
    name: 'Bekleyen gönderimin durumunu kontrol et',
    exact: true,
  })).toBeVisible();
});

test('PDF RECOVERY: panodan kaldırılan talep aynı anahtarla doğrulanır', async ({ page }) => {
  let posts = 0;
  let checks = 0;

  await setup(page, {
    board: route => body(route, []),
    upload: route => {
      posts++;
      return body(route, uploaded, 202);
    },
    attempts: route => {
      checks++;
      expect(route.request().method()).toBe('GET');
      expect(route.request().url()).toContain(
        `/${requestBase.id}/${recoveryKey}`
      );
      return body(route, checks === 1
        ? { state: 'unknown' }
        : { state: 'saved', submission: uploaded });
    },
  });

  await page.goto('/student/marketplace');

  await page.evaluate(({ scope, key }) => {
    localStorage.setItem(scope, key);
  }, { scope: recoveryScope, key: recoveryKey });

  await page.reload();

  const check = page.getByRole('button', {
    name: 'Bekleyen gönderim 1: Durumu tekrar kontrol et',
    exact: true,
  });

  await expect(check).toBeVisible();
  await check.click();

  await expect(page.getByText(
    'Gönderimin sonucu henüz doğrulanmadı.',
    { exact: true }
  )).toBeVisible();

  expect(await page.evaluate(
    scope => localStorage.getItem(scope), recoveryScope
  )).toBe(recoveryKey);

  await check.click();

  await expect(page.getByText(
    'Bekleyen gönderimin kaydedildiği doğrulandı.',
    { exact: true }
  )).toBeVisible();

  expect(await page.evaluate(
    scope => localStorage.getItem(scope), recoveryScope
  )).toBeNull();

  expect(posts).toBe(0);
  expect(checks).toBe(2);
});

test('PDF RECOVERY: çakışan eski ve yeni anahtar korunur', async ({ page }) => {
  const checked = [];

  await setup(page, {
    board: route => body(route, []),
    attempts: route => {
      checked.push(new URL(route.request().url()).pathname.split('/').pop());
      return body(route, { state: 'failed' });
    },
  });

  await page.goto('/student/marketplace');

  await page.evaluate(({ scope, current, legacy }) => {
    localStorage.setItem(scope, current);
    sessionStorage.setItem(scope, legacy);
  }, {
    scope: recoveryScope,
    current: recoveryKey,
    legacy: legacyKey,
  });

  await page.reload();

  const buttons = page.getByRole('button', {
    name: /Bekleyen gönderim \d+: Durumu tekrar kontrol et/,
  });

  await expect(buttons).toHaveCount(2);

  await buttons.first().click();
  await expect(buttons).toHaveCount(1);

  await buttons.first().click();
  await expect(buttons).toHaveCount(0);

  expect(checked.sort()).toEqual(
    [recoveryKey, legacyKey].sort()
  );

  expect(await page.evaluate(scope => [
    localStorage.getItem(scope),
    sessionStorage.getItem(scope),
  ], recoveryScope)).toEqual([null, null]);
});

test('7.13: migrate green and fit the priority panel at mobile widths', async ({page}) => {
  await setup(page);
  await page.addInitScript(() => {
    const theme = new URLSearchParams(location.search).get('theme');
    localStorage.setItem('notmark_student_appearance_v1',
      JSON.stringify({theme, accent: 'green', motion: 'off'}));
  });
  for (const theme of ['light', 'dark']) {
    await page.goto('/student/note-requests/new?theme=' + theme);
    await expect(page.locator('.student-app-shell')).toHaveAttribute('data-theme',theme);
    await expect(page.locator('.student-app-shell')).toHaveAttribute('data-accent','pink');
    const panel = page.locator('.request-priority-choices');
    await expect(panel.getByRole('radiogroup', {name:'Talep Önceliği'})).toBeVisible();
    for (const width of [320,375,390]) {
      await page.setViewportSize({width,height:844});
      const fits = await panel.locator('p').evaluate(el =>
        el.scrollWidth <= el.clientWidth + 1 && el.clientHeight <= parseFloat(getComputedStyle(el).lineHeight) + 1);
      expect(fits).toBe(true);
    }
  }
});

for (const theme of ['light', 'dark']) {
  test(`7.14: theme picker and request headings (${theme})`, async ({page}) => {
    await setup(page);
    // Seed before React mounts, then preserve the user's selection across navigations.
    await page.addInitScript(theme => {
      const key = 'notmark_student_appearance_v1';
      if (!localStorage.getItem(key)) {
        localStorage.setItem(key, JSON.stringify({theme, accent:'pink', motion:'off'}));
      }
    }, theme);
    await page.goto('/student/settings');
    const shell = page.locator('.student-app-shell');
    await expect(shell).toHaveAttribute('data-theme',theme);
    const buttons = page.locator('.student-accent-option');
    await expect(buttons.locator('strong')).toHaveText([
      'Kehribar Sarısı','Kraliyet Moru','Elektrik Mavisi','Gül Pembesi'
    ]);
    await expect(buttons.locator('.student-accent-swatch').evaluateAll(nodes =>
      nodes.map(el => getComputedStyle(el).backgroundColor))).resolves.toEqual([
      'rgb(255, 176, 0)','rgb(120, 81, 217)','rgb(22, 119, 255)','rgb(214, 90, 145)'
    ]);
    for (const width of [320,375,390,1440]) {
      await page.setViewportSize({width,height:844});
      const boxes = await buttons.evaluateAll(nodes => nodes.map(el => {
        const {x,y,width,height} = el.getBoundingClientRect();
        return {x,y,width,height,overflow:el.scrollWidth-el.clientWidth};
      }));
      expect(new Set(boxes.map(b=>b.x)).size).toBe(width < 760 ? 2 : 4);
      expect(new Set(boxes.map(b=>b.y)).size).toBe(width < 760 ? 2 : 1);
      for (const box of boxes) {
        expect(Math.abs(box.width-boxes[0].width)).toBeLessThanOrEqual(1);
        expect(Math.abs(box.height-boxes[0].height)).toBeLessThanOrEqual(1);
        expect(box.overflow).toBeLessThanOrEqual(1);
      }
    }
    for (const accent of ['yellow','purple','blue','pink']) {
      await page.locator('.student-accent-option--'+accent).click();
      await expect(shell).toHaveAttribute('data-accent',accent);
      await expect(buttons.locator('svg')).toHaveCount(1);
      await page.goto('/student/note-requests/new');
      await expect(shell).toHaveAttribute('data-accent',accent);
      const headers = page.locator('.request-summary-heading');
      await expect(headers.locator('h2')).toHaveText(['Talep Önceliği','Tahmini Fiyat']);
      await expect(headers.locator('svg')).toHaveCount(2);
      await expect(page.locator('.request-price-summary')).toHaveCSS('box-shadow',/inset/);
      for (const width of [1440,320,375,390]) {
        await page.setViewportSize({width,height:844});
        const sizes = await page.locator('.note-request-form .note-request-step').evaluateAll(nodes =>
          nodes.map(el => [el.offsetWidth,el.offsetHeight,getComputedStyle(el).color]));
        expect(sizes).toHaveLength(4);
        for (const size of sizes) expect(size).toEqual(sizes[0]);
        for (const h of await headers.all()) {
          expect(await h.evaluate(el => el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
        }
      }
      await page.goto('/student/settings');
    }
  });
}

for (const [theme, accent] of [['light','blue'], ['dark','yellow'], ['dark','purple'], ['light','pink']]) {
  test('7.15: form, bildirim merkezi ve kartlar ' + accent, async ({page}) => {
    await setup(page);
    await page.addInitScript(value => localStorage.setItem('notmark_student_appearance_v1',
      JSON.stringify(value)), {theme,accent,motion:'off'});
    await page.route('**/api/student/earnings*', route => body(route, {
      totalSales:0, totalPurchases:0, salesIncome:0, purchaseExpense:0,
      netProfit:0, pendingRevenue:0, currency:'TRY', timeline:[], recentSales:[],
    }));
    await page.setViewportSize({width:390,height:844});
    await page.goto('/student/note-requests/new');
    const description = page.locator('.note-request-header p');
    await expect(description).toHaveText('İhtiyacınız olan dersin notuna talep açarak erişin.');
    const size = await description.evaluate(el => getComputedStyle(el).fontSize);
    const frame = el => [getComputedStyle(el).borderColor,getComputedStyle(el).boxShadow];
    const requestFrame = await page.locator('.note-request-panel').first().evaluate(frame);
    await expect(page.locator('.request-priority-choice small:last-child')).toHaveText([
      'Standart Görünürlük','Listenin Üstleri','Özel Listelenme']);
    await expect(page.locator('.request-priority-choice .request-priority-badge--normal')).not.toHaveCSS('box-shadow','none');
    await expect(page.locator('.request-price-summary__details + strong')).toContainText('140');
    await expect(page.locator('.request-panel-description')).toHaveCount(4);
    for (const width of [320,375,390,414,430]) {
      await page.setViewportSize({width,height:844});
      const metrics = await page.locator('.request-panel-description').evaluateAll(nodes => nodes.map(el => [
        getComputedStyle(el).fontSize, Math.round(el.getBoundingClientRect().left -
        el.previousElementSibling.querySelector('.note-request-step').getBoundingClientRect().left)
      ]));
      for (const item of metrics) expect(item).toEqual([metrics[0][0],0]);
      await page.locator('.student-notification-trigger').click();
      const popup = page.locator('.student-notification-popover');
      await expect(popup).toBeVisible();
      await expect.poll(() => popup.evaluate(el => {
        const rect = el.getBoundingClientRect();
        return Math.abs(rect.left - (innerWidth - rect.right));
      })).toBeLessThanOrEqual(1);
      await page.locator('.student-notification-trigger').click();
      await expect(popup).toBeHidden();
    }
    await page.setViewportSize({width:390,height:844});
    await page.goto('/student/earnings');
    await expect(page.getByText('Alışta harcanan gider')).toBeVisible();
    await expect(page.locator('.student-earnings-heading p')).toHaveCSS('font-size',size);
    expect(await page.locator('.student-earning-card').first().evaluate(frame)).toEqual(requestFrame);
    await page.goto('/student/note-requests?talep=' + created.id);
    await expect(page.locator('.student-request-card')).toHaveCount(1);
    await expect(page.locator('.student-request-count')).toHaveCount(0);
    await expect(page.getByText('Tüm taleplerime dön')).toHaveCount(0);
    await expect(page.locator('.student-requests-header p')).toHaveText('Talebinizin detaylarını inceleyin.');
    await expect(page.locator('.student-requests-header p')).toHaveCSS('font-size',size);
  });
}

test('7.15: yönetici çerçevesi turuncu kalır', async ({page}) => {
  await page.addInitScript(() => {
    localStorage.setItem('notmarket_admin_token','local-qa-only');
    localStorage.setItem('notmarket_admin_profile', JSON.stringify({
      id:'33333333-3333-4333-8333-333333333333',email:'admin@example.invalid',displayName:'QA Admin',role:'Admin'}));
    localStorage.setItem('notmark_student_appearance_v1',JSON.stringify({theme:'light',accent:'blue'}));
  });
  await page.route(url => url.pathname.startsWith('/api/'), route => body(route,
    new URL(route.request().url()).pathname.endsWith('/admin/notifications')
      ? { totalActionItems:0, items:[] } : []));
  await page.goto('/settings');
  await expect(page.locator('.admin-settings-panel').first()).toHaveCSS('border-top-color', /255, 107, 11/);
});

test('7.15: öncelikli kart ve vurgu panoya birlikte girip çıkar', async ({ page }) => {
  let active = true;
  await setup(page, {board: route => body(route, active
    ? [{...requestBase, priority:'Priority', spotlightUntil:null}]
    : [])});
  await page.goto('/student/marketplace');
  const card = page.locator('.marketplace-card');
  await expect(card).toHaveClass(/marketplace-card--spotlight/);
  for (const visible of [false, true, false]) {
    active = visible;
    const refreshed = page.waitForResponse(r => r.url().includes('/note-requests/marketplace'));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await refreshed;
    await expect(card).toHaveCount(visible ? 1 : 0);
    if (visible) await expect(card).toHaveClass(/marketplace-card--spotlight/);
  }
});


test('7.15: talep detayında süre sonu hem kayıttan hem ilerleme bilgisinden okunur', async ({page}) => {
  await setup(page);
  const expiredAt = '2026-12-01T21:00:00Z';
  await page.route(url => url.pathname.endsWith('/student/note-requests/' + created.id),
    route => body(route, {...created, lifecycleStatus: 'Closed', expiredAt}));
  const url = '/student/note-requests?talep=' + created.id;
  await page.goto(url);
  const description = page.locator('.student-requests-header p');
  await expect(description).toHaveText('Talebinizin yayın süresi sona erdi.');
  await page.route(url => url.pathname.endsWith('/student/note-requests/' + created.id),
    route => body(route, created));
  await page.reload();
  await expect(description).toHaveText('Talebinizin detaylarını inceleyin.');
  await page.route(url => url.pathname.endsWith('/student/note-requests/progress'),
    route => body(route, [{ id: created.id, courseName: created.courseName, topic: created.topic, lifecycleStatus: 'Closed', expiredAt, uploadedAt: null, readyAt: null, stage: 'Waiting' }]));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(description).toHaveText('Talebinizin yayın süresi sona erdi.');
});
