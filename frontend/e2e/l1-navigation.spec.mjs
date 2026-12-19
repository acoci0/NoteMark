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



const trigger = page =>
  page.getByRole('button', { name: 'Pano', exact: true });

const dropdown = page =>
  page.locator('.student-nav-menu__dropdown');

const firstLink = page =>
  dropdown(page).getByRole('link', {
    name: 'Talep Panosu',
    exact: true,
  });

async function openBoard(page) {
  await setup(page);
  await page.goto('/student/marketplace');
  await expect(trigger(page)).toBeVisible();
}

for (const width of [320, 375, 390]) {
  test.describe(`L1 mobile ${width}px`, () => {
    test.use({
      viewport: { width, height: 844 },
      hasTouch: true,
    });

    test('touch opens menu', async ({ page }) => {
      await openBoard(page);
      await trigger(page).tap();
      await expect(dropdown(page)).toBeVisible({
        timeout: 2000,
      });
      await expect(firstLink(page)).toBeVisible();
    });

    test('second touch closes menu', async ({ page }) => {
      await openBoard(page);
      await trigger(page).tap();
      await expect(dropdown(page)).toBeVisible();
      await trigger(page).tap();
      await expect(dropdown(page)).toBeHidden({
        timeout: 2000,
      });
    });

    test('open menu stays inside viewport', async ({ page }) => {
      await openBoard(page);
      await trigger(page).tap();
      await expect(dropdown(page)).toBeVisible();

      await expect.poll(async () => {
        return dropdown(page).evaluate(el => {
          const r = el.getBoundingClientRect();

          return {
            left: r.left >= -1,
            right: r.right <= window.innerWidth + 1,
            document:
              document.documentElement.scrollWidth
              <= window.innerWidth + 1,
          };
        });
      }, { timeout: 2000 }).toEqual({
        left: true,
        right: true,
        document: true,
      });
    });

    test('menu link navigates correctly', async ({ page }) => {
      await openBoard(page);
      await trigger(page).tap();

      await dropdown(page).getByRole('link', {
        name: 'Taleplerim',
        exact: true,
      }).tap();

      await expect(page).toHaveURL(
        /\/student\/note-requests$/
      );
    });
  });
}

test.describe('L1 desktop keyboard', () => {
  test.skip(({ browserName }) => browserName !== 'chromium',
    'Desktop keyboard acceptance');

  test('Enter opens and closes menu', async ({ page }) => {
    await openBoard(page);
    await trigger(page).focus();

    await trigger(page).press('Enter');
    await expect(dropdown(page)).toBeVisible();

    await trigger(page).press('Enter');
    await expect(dropdown(page)).toBeHidden({
      timeout: 2000,
    });
  });

  test('Space opens and closes menu', async ({ page }) => {
    await openBoard(page);
    await trigger(page).focus();

    await trigger(page).press('Space');
    await expect(dropdown(page)).toBeVisible();

    await trigger(page).press('Space');
    await expect(dropdown(page)).toBeHidden({
      timeout: 2000,
    });
  });

  test('Tab reaches first open menu link', async ({ page }) => {
    await openBoard(page);
    await trigger(page).focus();
    await trigger(page).press('Enter');

    await page.keyboard.press('Tab');
    await expect(firstLink(page)).toBeFocused();
  });

  test('closed menu is skipped by Tab', async ({ page }) => {
    await openBoard(page);
    await trigger(page).focus();

    await page.keyboard.press('Tab');

    await expect(page.getByRole('link', {
      name: 'Finans',
      exact: true,
    })).toBeFocused({ timeout: 2000 });
  });

  test('Escape closes menu and restores focus', async ({ page }) => {
    await openBoard(page);
    await trigger(page).focus();
    await trigger(page).press('Enter');

    await page.keyboard.press('Tab');
    await expect(firstLink(page)).toBeFocused();

    await page.keyboard.press('Escape');

    await expect(trigger(page)).toBeFocused({
      timeout: 2000,
    });

    await expect(dropdown(page)).toBeHidden({
      timeout: 2000,
    });
  });

  test('expanded state and controls are accessible', async ({ page }) => {
    await openBoard(page);

    await expect(trigger(page)).toHaveAttribute(
      'aria-expanded', 'false', { timeout: 2000 }
    );

    const controls = await trigger(page)
      .getAttribute('aria-controls');

    expect(controls).toBeTruthy();

    await expect(dropdown(page)).toHaveAttribute(
      'id', controls
    );

    await trigger(page).focus();
    await trigger(page).press('Enter');

    await expect(trigger(page)).toHaveAttribute(
      'aria-expanded', 'true'
    );

    await trigger(page).press('Enter');

    await expect(trigger(page)).toHaveAttribute(
      'aria-expanded', 'false'
    );
  });
});
