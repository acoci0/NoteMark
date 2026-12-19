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




// Mobile WebKit defaults to restricted keyboard navigation.
// Alt+Tab exercises its native full keyboard navigation mode.
// Chromium uses the standard Tab key.
async function fullKeyboardTab(page) {
  const browserName =
    test.info().project.use.browserName;

  const isWebKit =
    browserName === 'webkit' ||
    test.info().project.name === 'mobile-webkit';

  await page.keyboard.press(
    isWebKit ? 'Alt+Tab' : 'Tab'
  );
}

const routes = [
  {
    name: 'Talep Panosu',
    path: '/student/marketplace',
  },
  {
    name: 'Not İste',
    path: '/student/note-requests/new',
  },
];

const skipLink = page =>
  page.getByRole('link', {
    name: 'Ana içeriğe geç',
    exact: true,
  });

async function openStudentPage(page, route) {
  await setup(page);
  await page.goto(route.path);
  await expect(
    page.locator('main.student-app-content')
  ).toBeVisible();
}

for (const route of routes) {
  test.describe(`L2 ${route.name}`, () => {

    test('first Tab reveals skip link', async ({ page }) => {
      await openStudentPage(page, route);

      await fullKeyboardTab(page);

      await expect(skipLink(page)).toBeFocused({
        timeout: 2000,
      });

      await expect(skipLink(page)).toBeVisible();

      const box = await skipLink(page).boundingBox();

      expect(box).not.toBeNull();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);

      const viewport = page.viewportSize();

      expect(box.x + box.width)
        .toBeLessThanOrEqual(viewport.width + 1);

      expect(box.y + box.height)
        .toBeLessThanOrEqual(viewport.height + 1);
    });

    test('Enter transfers focus to main content', async ({ page }) => {
      await openStudentPage(page, route);

      await fullKeyboardTab(page);

      await expect(skipLink(page)).toBeFocused({
        timeout: 2000,
      });

      await page.keyboard.press('Enter');

      await expect(
        page.locator('main.student-app-content')
      ).toBeFocused({ timeout: 2000 });
    });

    test('next Tab reaches first eligible content control', async ({ page }) => {
      await openStudentPage(page, route);

      await fullKeyboardTab(page);

      await expect(skipLink(page)).toBeFocused({
        timeout: 2000,
      });

      await page.keyboard.press('Enter');

      const main = page.locator(
        'main.student-app-content'
      );

      await expect(main).toBeFocused({
        timeout: 2000,
      });

      const firstControl = await main.evaluate(el => {
        const selector = [
          'a[href]',
          'button',
          'input',
          'select',
          'textarea',
          '[tabindex]',
          '[contenteditable="true"]',
        ].join(',');

        const candidates = [...el.querySelectorAll(selector)]
          .filter(node => {
            const style = getComputedStyle(node);

            return (
              node.tabIndex >= 0 &&
              !node.matches(':disabled') &&
              !node.closest('[hidden], [inert]') &&
              style.visibility === 'visible' &&
              style.display !== 'none' &&
              node.getClientRects().length > 0
            );
          });

        candidates.sort((a, b) => {
          const order = node =>
            node.tabIndex > 0
              ? node.tabIndex
              : Number.MAX_SAFE_INTEGER;

          return order(a) - order(b);
        });

        return candidates[0] || null;
      });

      expect(firstControl).not.toBeNull();

      const expected = await main.evaluateHandle(el => {
        const nodes = [...el.querySelectorAll(
          'a[href],button,input,select,textarea,[tabindex],[contenteditable="true"]'
        )].filter(node =>
          node.tabIndex >= 0 &&
          !node.matches(':disabled') &&
          !node.closest('[hidden], [inert]') &&
          getComputedStyle(node).visibility === 'visible' &&
          getComputedStyle(node).display !== 'none' &&
          node.getClientRects().length > 0
        );

        nodes.sort((a, b) =>
          (a.tabIndex || Number.MAX_SAFE_INTEGER) -
          (b.tabIndex || Number.MAX_SAFE_INTEGER)
        );

        return nodes[0] || null;
      });

      await fullKeyboardTab(page);

      const result = await page.evaluate(expectedNode => ({
        insideMain: document.querySelector(
          'main.student-app-content'
        ).contains(document.activeElement),
        firstControl:
          document.activeElement === expectedNode,
      }), expected);

      await expected.dispose();

      expect(result).toEqual({
        insideMain: true,
        firstControl: true,
      });
    });
  });
}


test('L2 native full keyboard navigation control', async ({ page }) => {
  await page.setContent(`
    <a id="first" href="#content">First link</a>
    <button id="second">Second control</button>
    <main id="content" tabindex="-1">
      <a id="third" href="#end">Content link</a>
      <input id="fourth">
    </main>
  `);

  for (const id of [
    'first',
    'second',
    'third',
    'fourth',
  ]) {
    await fullKeyboardTab(page);

    await expect(
      page.locator('#' + id)
    ).toBeFocused();
  }
});
