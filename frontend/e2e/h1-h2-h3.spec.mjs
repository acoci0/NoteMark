import { test, expect } from '@playwright/test';

const studentId = '44444444-4444-4444-8444-444444444444';
const targetId = '11111111-1111-4111-8111-111111111111';
const otherId = '66666666-6666-4666-8666-666666666666';

const headers = {
  'access-control-allow-origin':
    `http://127.0.0.1:${process.env.NOTMARK_TEST_PORT || '4173'}`,
  'access-control-allow-methods':
    'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'access-control-allow-headers':
    'authorization, content-type, accept, idempotency-key',
};

function fixture(overrides = {}) {
  return {
    id: targetId,
    universityName: 'Test Üniversitesi',
    departmentName: 'Matematik',
    courseName: 'Fonksiyonel Analiz',
    classLevel: 3,
    topic: 'Normlu Uzaylar',
    contentType: 'NoteOnly',
    questionCount: null,
    additionalNotes: '',
    suggestedMinPrice: 90,
    suggestedMaxPrice: 140,
    lifecycleStatus: 'Active',
    priority: 'Normal',
    hasActiveSubmission: false,
    createdAt: new Date(Date.now() - 60000).toISOString(),
    expiresAt: new Date(Date.now() + 86400000).toISOString(),
    expiredAt: null,
    spotlightUntil: null,
    ...overrides,
  };
}

async function setup(page, options = {}) {
  const target = fixture();
  const other = fixture({
    id: otherId,
    courseName: 'Lineer Cebir',
    topic: 'Matrisler',
    priority: 'Urgent',
  });

  let records = options.records ?? [target, other];
  let apiCalls = 0;

  await page.addInitScript(id => {
    localStorage.setItem(
      'notmarket_student_token', 'pilot-test-only'
    );

    localStorage.setItem(
      'notmarket_student_profile',
      JSON.stringify({
        id,
        email: 'pilot@example.invalid',
        displayName: 'Pilot Kullanıcı',
        role: 'Student',
      })
    );
  }, studentId);

  await page.route(
    url => url.pathname.startsWith('/api/'),
    async route => {
      const url = new URL(route.request().url());

      if (route.request().method() === 'OPTIONS') {
        return route.fulfill({ status: 204, headers });
      }

      apiCalls += 1;
      let data = [];

      if (url.pathname.endsWith('/student/note-requests/progress/updates')) {
        data = options.progress ?? [];
      }

      if (url.pathname.endsWith('/student/note-requests/marketplace')) {
        const priority = url.searchParams.get('priority');

        data = records.filter(
          item => !priority || item.priority === priority
        );
      }

      if (url.pathname.endsWith('/student/verifications')) {
        data = [{
          id: '22222222-2222-4222-8222-222222222222',
          status: 'Approved',
          universityName: 'Test Üniversitesi',
          facultyName: 'Fen Fakültesi',
          departmentName: 'Matematik',
          createdAt: new Date().toISOString(),
          expiresAt: null,
        }];
      }

      if (url.pathname.endsWith('/analytics/visits')) {
        data = { ok: true };
      }

      return route.fulfill({
        status: 200,
        headers,
        contentType: 'application/json',
        body: JSON.stringify(data),
      });
    }
  );

  return {
    target,
    other,
    setRecords: value => { records = value; },
    apiCalls: () => apiCalls,
  };
}

const targetCard = page =>
  page.locator(`[data-request-id="${targetId}"]`);

async function openNotification(page) {
  await page.getByRole('button', {
    name: /^Bildirimler(?:,|$)/,
  }).click();

  await page.getByRole('button', {
    name: /^Bölüm duyuruları(?:\s|$)/,
  }).click();

  const notification = page
    .getByRole('dialog', { name: 'Bildirimler' })
    .getByRole('button', {
      name: /Bölümünüze yeni not talebi.*Fonksiyonel Analiz/,
    });

  await expect(notification).toBeVisible();
  return notification;
}

test('H1-01: Fare ile doğru karta yönlendirme ve odak', async ({ page }) => {
  await setup(page);
  await page.goto('/student/marketplace');

  await expect(targetCard(page)).toBeVisible();

  const notification = await openNotification(page);
  await notification.click();

  await expect(page).toHaveURL(
    new RegExp(`talep=${targetId}$`)
  );

  await expect(targetCard(page)).toBeVisible();
  await expect(targetCard(page)).toBeFocused();
});

test('H1-02: Klavye ile bildirim açma', async ({ page }) => {
  await setup(page);
  await page.goto('/student/marketplace');

  const notification = await openNotification(page);

  await notification.focus();
  await expect(notification).toBeFocused();

  await page.keyboard.press('Enter');

  await expect(page).toHaveURL(
    new RegExp(`talep=${targetId}$`)
  );

  await expect(targetCard(page)).toBeFocused();
});

test('H1-03: Arama ve öncelik filtresi hedefi gizleyemez', async ({ page }) => {
  await setup(page);
  await page.goto('/student/marketplace');

  await expect(targetCard(page)).toBeVisible();

  const filters = page.getByRole('group', {
    name: 'Talepleri önceliğe göre filtrele',
  });

  await filters.getByRole('button', {
    name: 'Acil', exact: true,
  }).click();

  const search = page.getByRole('searchbox', {
    name: 'Gösterilen taleplerde ara',
  });

  await search.fill('Matrisler');

  await expect(targetCard(page)).toHaveCount(0);

  const notification = await openNotification(page);
  await notification.click();

  await expect(search).toHaveValue('');

  await expect(filters.getByRole('button', {
    name: 'Tümü', exact: true,
  })).toHaveAttribute('aria-pressed', 'true');

  await expect(targetCard(page)).toBeFocused();
});

test('H1-04: Erişimden kaldırılan talep güvenli uyarı verir', async ({ page }) => {
  const state = await setup(page);
  await page.goto('/student/marketplace');

  const notification = await openNotification(page);

  state.setRecords([state.other]);

  await notification.click();

  await expect(page.getByText(
    'Bu talep artık görüntülenemiyor. Süresi dolmuş veya erişiminiz dışında olabilir.',
    { exact: true }
  )).toBeVisible();

  await expect(targetCard(page)).toHaveCount(0);
  await expect(page.getByRole('heading', {
    name: 'Fonksiyonel Analiz',
  })).toHaveCount(0);
});

test('H1-05: Süresi dolmuş talep açılmaz', async ({ page }) => {
  const state = await setup(page);

  state.setRecords([
    {
      ...state.target,
      expiresAt: new Date(Date.now() - 60000).toISOString(),
    },
    state.other,
  ]);

  await page.goto(`/student/marketplace?talep=${targetId}`);

  await expect(page.getByText(
    'Bu talep artık görüntülenemiyor. Süresi dolmuş veya erişiminiz dışında olabilir.',
    { exact: true }
  )).toBeVisible();

  await expect(targetCard(page)).toHaveCount(0);
});


const readStorageKey =
  `notmark_student_notifications_v13_${studentId}`;

const personalId =
  '77777777-7777-4777-8777-777777777777';

function personalProgress() {
  return {
    id: personalId,
    requestId: personalId,
    kind: 'Ready',
    courseName: 'Topoloji',
    topic: 'Metrik Uzaylar',
    createdAt: new Date(Date.now() - 3600000).toISOString(),
  };
}

function manyAnnouncements() {
  return Array.from({ length: 45 }, (_, i) =>
    fixture({
      id: `88888888-8888-4888-8888-${String(i + 1).padStart(12, '0')}`,
      courseName: `Test Dersi ${i + 1}`,
      topic: `Test Konusu ${i + 1}`,
      createdAt: new Date(Date.now() - (i + 1) * 1000).toISOString(),
    })
  );
}

async function readSnapshot(page) {
  return page.evaluate(
    key => localStorage.getItem(key),
    readStorageKey
  );
}

async function openPanel(page) {
  await page.getByRole('button', {
    name: /^Bildirimler(?:,|$)/,
  }).click();

  const panel = page.getByRole('dialog', {
    name: 'Bildirimler',
  });

  await expect(panel).toBeVisible();

  return panel;
}

function categoryButton(panel, category) {
  return panel.getByRole('button', {
    name: category === 'personal'
      ? /^Kişisel bildirimler(?:\s|$)/
      : /^Bölüm duyuruları(?:\s|$)/,
  });
}

test('H2-01: 45 bölüm duyurusu kişisel bildirimi gizlemez',
  async ({ page }) => {
    await setup(page, {
      records: manyAnnouncements(),
      progress: [personalProgress()],
    });

    await page.goto('/student/marketplace');

    const panel = await openPanel(page);

    await expect(
      categoryButton(panel, 'personal')
    ).toHaveAttribute('aria-pressed', 'true');

    await expect(panel.getByRole('button', {
      name: /Topoloji.*Metrik Uzaylar/,
    })).toBeVisible();

    await expect(panel.getByRole('button', {
      name: /Bölümünüze yeni not talebi/,
    })).toHaveCount(0);

    await categoryButton(panel, 'department').click();

    await expect(panel.getByRole('button', {
      name: /Bölümünüze yeni not talebi/,
    })).toHaveCount(40);

    await expect(panel.getByRole('button', {
      name: /Topoloji.*Metrik Uzaylar/,
    })).toHaveCount(0);
});

test('H2-02: Kategori geçişleri API ve okundu durumunu değiştirmez',
  async ({ page }) => {
    const state = await setup(page, {
      records: manyAnnouncements(),
      progress: [personalProgress()],
    });

    await page.goto('/student/marketplace');

    const panel = await openPanel(page);

    await expect(panel.getByRole('button', {
      name: /Topoloji.*Metrik Uzaylar/,
    })).toBeVisible();

    await page.waitForLoadState('networkidle');

    const beforeCalls = state.apiCalls();
    const beforeRead = await readSnapshot(page);

    for (let i = 0; i < 3; i++) {
      await categoryButton(panel, 'department').click();
      await categoryButton(panel, 'personal').click();
    }

    await page.waitForTimeout(500);

    expect(state.apiCalls()).toBe(beforeCalls);
    expect(await readSnapshot(page)).toBe(beforeRead);
});

test('H3-01: Paneli açmak bildirimleri okundu yapmaz',
  async ({ page }) => {
    await setup(page);

    await page.goto('/student/marketplace');

    await expect(page.getByRole('button', {
      name: /^Bildirimler(?:,|$)/,
    })).toBeVisible();

    const before = await readSnapshot(page);

    const panel = await openPanel(page);

    await categoryButton(panel, 'department').click();

    const notifications = panel.getByRole('button', {
      name: /Bölümünüze yeni not talebi.*Okunmadı/,
    });

    await expect(notifications).toHaveCount(2);

    expect(await readSnapshot(page)).toBe(before);
});

test('H3-02: Okunmamış durum erişilebilir adda bir kez bulunur',
  async ({ page }) => {
    await setup(page);

    await page.goto('/student/marketplace');

    const panel = await openPanel(page);

    await categoryButton(panel, 'department').click();

    const item = panel.getByRole('button', {
      name: /Bölümünüze yeni not talebi.*Fonksiyonel Analiz/,
    });

    await expect(item).toBeVisible();

    await expect(item.getByText('Okunmadı', {
      exact: true,
    })).toBeVisible();

    await expect(item).toHaveAccessibleName(
      /^(?:(?!Okunmadı).)*Okunmadı(?:(?!Okunmadı).)*$/s
    );

    await item.focus();
    await expect(item).toBeFocused();

    await page.keyboard.press('Enter');

    await expect(targetCard(page)).toBeFocused();
});

test('H3-03: Toplu okundu işlemi yalnız seçili kategoriyi etkiler',
  async ({ page }) => {
    await setup(page, {
      progress: [personalProgress()],
    });

    await page.goto('/student/marketplace');

    const panel = await openPanel(page);

    await categoryButton(panel, 'department').click();

    const bulk = panel.getByRole('button', {
      name: 'Bölüm duyurularını okundu say',
      exact: true,
    });

    await expect(bulk).toBeVisible();

    await bulk.focus();
    await expect(bulk).toBeFocused();
    await page.keyboard.press('Enter');

    await expect(panel.getByRole('button', {
      name: /Bölümünüze yeni not talebi.*Okunmadı/,
    })).toHaveCount(0);

    await categoryButton(panel, 'personal').click();

    const personal = panel.getByRole('button', {
      name: /Topoloji.*Metrik Uzaylar/,
    });

    await expect(personal).toBeVisible();
    await expect(personal).toHaveAccessibleName(/Okunmadı/);

    await expect(panel.getByRole('button', {
      name: 'Kişisel bildirimleri okundu say',
      exact: true,
    })).toBeVisible();

    const stored = JSON.parse(await readSnapshot(page));

    expect(stored).toContain(`request:${targetId}`);
    expect(stored).toContain(`request:${otherId}`);

    expect(stored.some(id =>
      id.startsWith('owned-request:')
    )).toBe(false);
});

test('H3-04: Alıcı bildirimi mevcut talep bağlantısını korur',
  async ({ page }) => {
    await setup(page, {
      progress: [personalProgress()],
    });

    await page.goto('/student/marketplace');

    const panel = await openPanel(page);

    const personal = panel.getByRole('button', {
      name: /Topoloji.*Metrik Uzaylar/,
    });

    await expect(personal).toBeVisible();
    await personal.click();

    await expect(page).toHaveURL(
      new RegExp(`/student/note-requests\\?talep=${personalId}$`)
    );
});

test('İlan son gün boyunca açık kalır ve İstanbul gece yarısında kaldırılır', async ({ page }) => {
  await page.clock.install({ time: new Date('2027-01-02T20:59:00Z') });
  await page.clock.pauseAt(new Date('2027-01-02T20:59:59Z'));
  const state = await setup(page);
  state.setRecords([{ ...state.target, expiresAt: '2027-01-02T14:40:00Z', closesAt: '2027-01-02T21:00:00Z' }]);
  await page.goto('/student/marketplace');
  await expect(targetCard(page)).toBeVisible();
  await expect(targetCard(page).locator('time[datetime="2027-01-02T14:40:00Z"]')).toHaveText('Son Gün: 02/01/2027');
  await page.clock.fastForward(1000);
  await expect(targetCard(page)).toHaveCount(0);
});
