import { test, expect } from '@playwright/test';

const headers = {
  'access-control-allow-origin':
    `http://127.0.0.1:${process.env.NOTMARK_TEST_PORT || '4173'}`,
  'access-control-allow-methods': 'GET, OPTIONS',
  'access-control-allow-headers':
    'authorization, content-type, accept',
};

const student = {
  id: '44444444-4444-4444-8444-444444444444',
  email: 'pilot@example.invalid',
  displayName: 'Pilot Kullanıcı',
  role: 'Student',
};

async function setup(page, options = {}) {
  const {
    status = 'Active',
    httpStatus = 200,
    theme = 'dark',
    accent = 'blue',
    width = 390,
    delay = 0,
    verifications = [],
  } = options;

  await page.setViewportSize({ width, height: 900 });

  await page.addInitScript(({ student, theme, accent }) => {
    localStorage.setItem(
      'notmarket_student_token', 'pilot-test-only'
    );

    localStorage.setItem(
      'notmarket_student_profile', JSON.stringify(student)
    );

    localStorage.setItem(
      'notmark_student_appearance_v1',
      JSON.stringify({ theme, accent, motion: 'off' })
    );
  }, { student, theme, accent });

  let currentStatus = status;
  let calls = 0;

  await page.route(
    url => url.pathname.startsWith('/api/'),
    async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;

      if (req.method() === 'OPTIONS') {
        return route.fulfill({ status: 204, headers });
      }

      let data = [];
      let code = 200;

      if (path.endsWith('/student/verifications/account-status')) {
        calls++;

        expect(req.method()).toBe('GET');

        expect(req.headers().authorization)
          .toBe('Bearer pilot-test-only');

        const snapshot = currentStatus;

        if (delay) {
          await new Promise(resolve => setTimeout(resolve, delay));
        }

        data = { accountStatus: snapshot };
        code = httpStatus;
      } else if (path.endsWith('/student/verifications')) {
        data = verifications;
      }

      return route.fulfill({
        status: code,
        headers,
        contentType: 'application/json',
        body: JSON.stringify(data),
      });
    }
  );

  await page.goto('/student/profile');

  return {
    calls: () => calls,
    setStatus: value => { currentStatus = value; },
  };
}

const badge = page =>
  page.locator('.student-profile-hero-status');

const statusBox = page =>
  page.locator('.nm-account-status');

test('AS-01: Active', async ({ page }) => {
  await setup(page);

  await expect(badge(page)).toBeVisible();
  await expect(statusBox(page)).toHaveCount(0);
});

test('AS-02: Suspended', async ({ page }) => {
  await setup(page, { status: 'Suspended' });

  await expect(statusBox(page))
    .toHaveText('Erişim Askıya Alındı');

  await expect(badge(page)).toHaveCount(0);
});

test('AS-03: Closed', async ({ page }) => {
  await setup(page, { status: 'Closed' });

  await expect(statusBox(page))
    .toHaveText('Hesap Kapatıldı');

  await expect(badge(page)).toHaveCount(0);
});

test('AS-04: Loading', async ({ page }) => {
  await setup(page, { delay: 3000 });

  await expect(statusBox(page))
    .toHaveAttribute('data-account-status', 'loading');

  await expect(badge(page)).toHaveCount(0);

  await expect(badge(page)).toBeVisible();
});

test('AS-05: API error', async ({ page }) => {
  await setup(page, { httpStatus: 500 });

  await expect(statusBox(page))
    .toHaveText('Hesap durumu doğrulanamadı.');

  await expect(badge(page)).toHaveCount(0);
});

test('AS-06: Invalid response', async ({ page }) => {
  await setup(page, { status: 'InvalidStatus' });

  await expect(statusBox(page))
    .toHaveAttribute('data-account-status', 'unavailable');

  await expect(badge(page)).toHaveCount(0);
});

test('AS-08: Automatic refresh', async ({ page }) => {
  await page.clock.install();

  const api = await setup(page);

  await expect(badge(page)).toBeVisible();

  const before = api.calls();

  api.setStatus('Suspended');

  await page.clock.fastForward(31000);

  await expect(statusBox(page))
    .toHaveText('Erişim Askıya Alındı');

  expect(api.calls()).toBeGreaterThan(before);

  await expect(badge(page)).toHaveCount(0);
});

test('AS-09: Visibility refresh', async ({ page }) => {
  const api = await setup(page);

  await expect(badge(page)).toBeVisible();

  api.setStatus('Suspended');

  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });

  await expect(statusBox(page))
    .toHaveText('Erişim Askıya Alındı');
});

test('AS-14: Accessibility', async ({ page }) => {
  await setup(page, { status: 'Suspended' });

  await expect(statusBox(page))
    .toHaveAttribute('role', 'status');

  await expect(statusBox(page))
    .toHaveAttribute('aria-live', 'polite');

  await expect(statusBox(page).locator('svg'))
    .toHaveAttribute('aria-hidden', 'true');
});

for (const theme of ['light', 'dark']) {
  for (const accent of ['blue', 'green', 'purple', 'yellow']) {
    for (const width of [320, 375, 390, 414, 1440]) {
      test(`AS-10/11: ${theme}/${accent}/${width}`,
        async ({ page }) => {
          await setup(page, {
            status: 'Suspended',
            theme, accent, width,
          });

          const shell = page.locator('.student-app-shell');

          await expect(shell)
            .toHaveAttribute('data-theme', theme);

          await expect(shell)
            .toHaveAttribute('data-accent', accent);

          const box = statusBox(page);

          await expect(box).toBeVisible();

          await expect(box)
            .toHaveText('Erişim Askıya Alındı');

          await expect(badge(page)).toHaveCount(0);

          const bounds = await box.boundingBox();

          expect(bounds.x).toBeGreaterThanOrEqual(0);

          expect(bounds.x + bounds.width)
            .toBeLessThanOrEqual(width + 1);

          expect(await box.evaluate(el =>
            el.scrollWidth <= el.clientWidth + 1
          )).toBe(true);

          expect(await page.evaluate(() =>
            document.documentElement.scrollWidth
              <= window.innerWidth + 1
          )).toBe(true);

          if (width <= 650) {
            const group = page.locator(
              '.nm-profile-status-group'
            );

            await expect(group).toBeVisible();

            await expect(
              group.locator('.nm-online-mobile')
            ).toBeVisible();

            await expect(
              page.locator('.nm-online-desktop')
            ).toBeHidden();

            await expect(
              group.locator('[data-account-status="Suspended"]')
            ).toBeVisible();

            await expect(box).toHaveCSS(
              'color',
              theme === 'light'
                ? 'rgb(180, 83, 9)'
                : 'rgb(253, 230, 138)'
            );

            await expect(box).toHaveCSS(
              'background-color', 'rgba(0, 0, 0, 0)'
            );

            const groupBounds = await group.boundingBox();

            expect(groupBounds).not.toBeNull();
            expect(groupBounds.x).toBeGreaterThanOrEqual(0);

            expect(groupBounds.x + groupBounds.width)
              .toBeLessThanOrEqual(width + 1);

            expect(bounds.x)
              .toBeGreaterThanOrEqual(groupBounds.x - 1);

            expect(bounds.x + bounds.width)
              .toBeLessThanOrEqual(
                groupBounds.x + groupBounds.width + 1
              );

          } else {
            await expect(box).toHaveCSS(
              'color', 'rgb(253, 230, 138)'
            );

            await expect(box).toHaveCSS(
              'background-color', 'rgb(66, 32, 6)'
            );

            await expect(
              page.locator('.nm-online-desktop')
            ).toBeVisible();

            await expect(
              page.locator('.nm-online-mobile')
            ).toBeHidden();
          }
        }
      );
    }
  }
}


test('AS-07: Account isolation', async ({ page }) => {
  await setup(page, { status: 'Suspended' });

  await expect(statusBox(page))
    .toHaveText('Erişim Askıya Alındı');

  const secondStudent = {
    ...student,
    id: '55555555-5555-4555-8555-555555555555',
    displayName: 'İkinci Pilot',
    email: 'second@example.invalid',
  };

  await page.unrouteAll({ behavior: 'wait' });

  await page.route(
    url => url.pathname.startsWith('/api/'),
    async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;

      if (req.method() === 'OPTIONS') {
        return route.fulfill({ status: 204, headers });
      }

      let data = [];

      if (path.endsWith('/student/verifications/account-status')) {
        expect(req.headers().authorization)
          .toBe('Bearer second-pilot-token');

        data = { accountStatus: 'Active' };
      }

      return route.fulfill({
        status: 200,
        headers,
        contentType: 'application/json',
        body: JSON.stringify(data),
      });
    }
  );

  await page.evaluate(second => {
    localStorage.setItem(
      'notmarket_student_profile',
      JSON.stringify(second)
    );

    localStorage.setItem(
      'notmarket_student_token',
      'second-pilot-token'
    );
  }, secondStudent);

  // Use a fresh document without the first account's init script.
  const context = page.context();
  const secondPage = await context.newPage();

  await secondPage.addInitScript(second => {
    localStorage.setItem(
      'notmarket_student_profile',
      JSON.stringify(second)
    );

    localStorage.setItem(
      'notmarket_student_token',
      'second-pilot-token'
    );
  }, secondStudent);

  await secondPage.route(
    url => url.pathname.startsWith('/api/'),
    async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;

      if (req.method() === 'OPTIONS') {
        return route.fulfill({ status: 204, headers });
      }

      let data = [];

      if (path.endsWith('/student/verifications/account-status')) {
        expect(req.headers().authorization)
          .toBe('Bearer second-pilot-token');

        data = { accountStatus: 'Active' };
      }

      return route.fulfill({
        status: 200,
        headers,
        contentType: 'application/json',
        body: JSON.stringify(data),
      });
    }
  );

  await secondPage.goto(
    new URL('/student/profile', page.url()).href
  );

  await expect(secondPage.locator('h1'))
    .toContainText('İkinci Pilot');

  await expect(badge(secondPage)).toBeVisible();
  await expect(statusBox(secondPage)).toHaveCount(0);

  await secondPage.close();
});

test('AS-12: Verification preservation', async ({ page }) => {
  await setup(page, {
    status: 'Suspended',
    width: 1440,
    verifications: [{
      id: '22222222-2222-4222-8222-222222222222',
      status: 'Approved',
      universityName: 'Test Üniversitesi',
      facultyName: 'Fen Fakültesi',
      departmentName: 'Matematik',
      createdAt: '2026-12-01T00:00:00Z',
      documentIssueDate: '2026-12-01T00:00:00Z',
      expiresAt: '2027-12-01T00:00:00Z',
    }],
  });

  await expect(statusBox(page))
    .toHaveText('Erişim Askıya Alındı');

  await expect(badge(page)).toHaveCount(0);

  const card = page.locator('.student-verification-card').first();

  if (!(await card.isVisible())) {
    await page.getByText(
      'Üniversite Doğrulamalarım',
      { exact: true }
    ).first().click();
  }

  await expect(card).toBeVisible();

  await expect(card).toContainText('Test Üniversitesi');
  await expect(card).toContainText('Matematik');

  await expect(
    card.locator('.nm-compact-status--verified')
  ).toHaveText('Doğrulandı');

  await expect(card)
    .toContainText('Doğrulama onaylandı.');

  await expect(card).toContainText('Belge tarihi:');
  await expect(card).toContainText('Geçerlilik:');
});

test('AS-13: Stale response protection', async ({ page }) => {
  await setup(page);

  await expect(badge(page)).toBeVisible();

  let calls = 0;
  let releaseOld;
  let oldFinished = false;

  const oldGate = new Promise(resolve => {
    releaseOld = resolve;
  });

  await page.route(
    url => url.pathname.endsWith(
      '/student/verifications/account-status'
    ),
    async route => {
      if (route.request().method() === 'OPTIONS') {
        return route.fulfill({ status: 204, headers });
      }

      const sequence = ++calls;

      if (sequence === 1) {
        await oldGate;

        try {
          await route.fulfill({
            status: 200,
            headers,
            contentType: 'application/json',
            body: JSON.stringify({ accountStatus: 'Active' }),
          });
        } catch {
          // The old request may already have been cancelled.
        } finally {
          oldFinished = true;
        }

        return;
      }

      return route.fulfill({
        status: 200,
        headers,
        contentType: 'application/json',
        body: JSON.stringify({ accountStatus: 'Suspended' }),
      });
    }
  );

  const refresh = () => page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });

  try {
    await refresh();

    await expect.poll(() => calls)
      .toBeGreaterThanOrEqual(1);

    await refresh();

    await expect.poll(() => calls)
      .toBeGreaterThanOrEqual(2);

    await expect(statusBox(page))
      .toHaveText('Erişim Askıya Alındı');

    releaseOld();

    await expect.poll(() => oldFinished).toBe(true);

    await expect(statusBox(page))
      .toHaveText('Erişim Askıya Alındı');

    await expect(badge(page)).toHaveCount(0);
  } finally {
    releaseOld();
  }
});
