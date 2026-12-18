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

async function setup(page, { board, upload, create, attempts, detail, mine, lifecycle } = {}) {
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
    if (pathname.endsWith(`/student/note-requests/${created.id}/lifecycle`) && method === 'PUT') return lifecycle ? lifecycle(route) : body(route, { lifecycleStatus: route.request().postDataJSON().status });
    if (pathname.endsWith(`/student/note-requests/${created.id}`)) return detail ? detail(route) : body(route, created);
    if (pathname.includes('/student/note-requests/progress')) return body(route, []);
    if (pathname.endsWith('/student/note-requests/mine')) return mine ? mine(route) : body(route, [created]);
    if (pathname.endsWith('/analytics/visits')) return body(route, { ok: true });
    return body(route, []);
  });
}


// These tests are acceptance evidence, separate from the three requested fixes.
const fixedTime = new Date('2026-12-08T00:00:00Z');

test('A1: real Enter during pending and after success creates exactly one request', async ({ page }) => {
  await page.clock.setFixedTime(fixedTime);
  let calls = 0;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await setup(page, { create: async route => {
    calls++;
    await gate;
    return body(route, created, 201);
  } });
  try {
    await page.goto('/student/note-requests/new');
    await page.getByPlaceholder('Örn. Analiz II').fill('Analiz II');
    const topic = page.getByPlaceholder('Örn. İntegral Teknikleri');
    await topic.fill('İntegral Teknikleri');
    await expect(page.getByRole('button', { name: 'Talebi Yayınla' })).toBeEnabled();
    await topic.press('Enter');
    await expect.poll(() => calls).toBe(1);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');

    expect(calls).toBe(1);
    console.log('A1 ENTER PENDING POSTS:', calls);

    release();
    await expect(page.getByText('Talebiniz yayınlandı')).toBeVisible();
    await page.keyboard.press('Enter');
    const link = page.getByRole('link', { name: 'Talebi görüntüle' });
    await expect(link).toHaveAttribute('href', `/student/note-requests?talep=${created.id}`);
    await link.click();
    await expect(page.getByRole('heading', { name: 'Talep Detayı' })).toBeVisible();
    await expect(page).toHaveURL(
      new RegExp(`/student/note-requests[?]talep=${created.id}$`)
    );

    expect(calls).toBe(1);

    console.log('A1 ENTER FINAL POSTS:', calls);
    console.log('A1 ENTER RETURNED ID:', created.id);
    console.log('A1 ENTER FINAL URL:', page.url());
  } finally { release(); }
});
