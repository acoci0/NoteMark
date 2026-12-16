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


test('A1: pending submission locks button and blocks second mouse click', async ({ page }, testInfo) => {
  await page.clock.setFixedTime(new Date('2026-12-08T00:00:00Z'));

  let calls = 0;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const expectedPath = `/student/note-requests?talep=${created.id}`;

  await setup(page, {
    create: async route => {
      calls++;
      await gate;
      return body(route, created, 201);
    },
  });

  // Block all non-local HTTP requests.
  await page.route(
    url => !['127.0.0.1', 'localhost'].includes(url.hostname),
    route => route.abort()
  );

  try {
    await page.goto('/student/note-requests/new');

    await page.getByPlaceholder('Örn. Analiz II').fill('Analiz II');
    await page.getByPlaceholder('Örn. İntegral Teknikleri').fill('İntegral Teknikleri');

    const button = page.getByRole('button', {
      name: 'Talebi Yayınla',
      exact: true,
    });

    await expect(button).toBeEnabled();

    await button.scrollIntoViewIfNeeded();

    const bounds = await button.boundingBox();
    expect(bounds).not.toBeNull();

    // Record genuine browser-generated mouse input.
    await page.evaluate(() => {
      window.__a1MouseEvents = [];

      document.addEventListener('mousedown', event => {
        window.__a1MouseEvents.push({
          trusted: event.isTrusted,
          detail: event.detail,
        });
      }, true);
    });

    const lockedButton = await button.elementHandle();
    expect(lockedButton).not.toBeNull();

    const x = bounds.x + bounds.width / 2;
    const y = bounds.y + bounds.height / 2;

    // First independent browser-level mouse click.
    await page.mouse.click(x, y);

    await expect.poll(() => calls).toBe(1);

    // First response remains pending.
    await expect.poll(
      () => lockedButton.isDisabled()
    ).toBe(true);

    const lockedBounds = await lockedButton.boundingBox();
    expect(lockedBounds).not.toBeNull();

    expect(Math.abs(lockedBounds.x - bounds.x))
      .toBeLessThanOrEqual(2);

    expect(Math.abs(lockedBounds.y - bounds.y))
      .toBeLessThanOrEqual(2);

    const sameTarget = await lockedButton.evaluate(
      (element, point) => {
        const target = document.elementFromPoint(point.x, point.y);
        return target === element || element.contains(target);
      },
      { x, y }
    );

    expect(sameTarget).toBe(true);

    const firstEvents = await page.evaluate(
      () => window.__a1MouseEvents
    );

    expect(firstEvents.length).toBeGreaterThanOrEqual(1);
    expect(firstEvents.every(event => event.trusted)).toBe(true);

    console.log('A1 FIRST POST:', calls);
    console.log('A1 BUTTON LOCKED:', true);
    console.log('A1 SECOND CLICK SAME TARGET:', sameTarget);

    // Second independent mouse click while button is disabled.
    await page.mouse.click(x, y);

    await page.waitForTimeout(700);

    const events = await page.evaluate(
      () => window.__a1MouseEvents
    );

    expect(events.every(event => event.trusted)).toBe(true);

    const secondMouseEventDelivered =
      events.length > firstEvents.length;

    expect(calls).toBe(1);

    await expect.poll(
      () => lockedButton.isDisabled()
    ).toBe(true);

    const pendingPosts = calls;

    console.log('A1 SECOND MOUSEDOWN OBSERVED:',
      secondMouseEventDelivered);

    console.log('A1 PENDING POST COUNT:', pendingPosts);

    release();

    await expect(
      page.getByText('Talebiniz yayınlandı')
    ).toBeVisible();

    const link = page.getByRole('link', {
      name: 'Talebi görüntüle',
      exact: true,
    });

    await expect(link).toHaveAttribute('href', expectedPath);

    await link.click();

    await expect(page).toHaveURL(
      new URL(expectedPath, page.url()).href
    );

    await expect(
      page.getByRole('heading', { name: 'Talep Detayı' })
    ).toBeVisible();

    expect(calls).toBe(1);

    const evidence = {
      browser: testInfo.project.name,
      apiMode: 'mock',
      input: 'two independent page.mouse.click calls',
      buttonLockedBeforeSecondClick: true,
      secondClickSameTarget: sameTarget,
      secondMouseInputIssued: true,
      secondMouseEventDelivered,
      secondMouseEventSuppressed: !secondMouseEventDelivered,
      pendingPosts,
      firstResponseHeld: true,
      trustedMouseEvents: events,
      createPosts: calls,
      returnedRequestId: created.id,
      finalUrl: page.url(),
    };

    console.log('A1 EVIDENCE:', JSON.stringify(evidence));

    await testInfo.attach('a1-double-click-evidence', {
      body: JSON.stringify(evidence, null, 2),
      contentType: 'application/json',
    });
  } finally {
    release();
  }
});
