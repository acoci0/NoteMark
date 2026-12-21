import { test, expect } from '@playwright/test';

const academic = {
  universityName: 'Test Üniversitesi', facultyName: 'Fen Fakültesi',
  departmentName: 'Matematik', createdAt: '2026-12-01T12:00:00Z',
};
const request = {
  ...academic, id: '11111111-1111-4111-8111-111111111111',
  lifecycleStatus: 'Paused', courseName: 'Analiz II', topic: 'İntegrasyon teknikleri',
  classLevel: 2, contentType: 'NoteOnly', priority: 'Normal', hasActiveSubmission: false,
  suggestedMinPrice: 112.5, suggestedMaxPrice: 175, expiresAt: null, expiredAt: null,
};
const statuses = ['Approved', 'ManualReview', 'PdfGenerating', 'Rejected'];
const submissions = statuses.map((status, i) => ({
  ...academic, id: String(i + 1), requestId: request.id, status,
  title: i === 0 ? 'Analiz II QA40-171226 – İntegral (teslim testi)' : 'DiferansiyelDenklemlerVeUygulamaları',
  courseName: 'Analiz II QA40-171226', pdfGenerationAttemptCount: 1,
}));

async function setup(page, width, theme, accent, accountStatus = 'Active') {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(appearance => {
    localStorage.setItem('notmarket_student_token', 'test-only');
    localStorage.setItem('notmarket_student_profile', JSON.stringify({
      id: '44444444-4444-4444-8444-444444444444', email: 'test@example.invalid',
      displayName: 'Test Öğrencisi', role: 'Student',
    }));
    localStorage.setItem('notmark_student_appearance_v1', JSON.stringify(appearance));
  }, { theme, accent, motion: 'off' });
  const responses = {
    '/student/verifications': [{ ...academic, id: '22222222-2222-4222-8222-222222222222',
      status: 'Approved', expiresAt: null, documentIssueDate: academic.createdAt }],
    '/student/verifications/account-status': { accountStatus },
    '/analytics/active-students': { activeCount: 7 },
    '/student/note-requests/quote': { min: 90, max: 140, multiplier: 1, durationDays: 14 },
    '/student/note-requests/mine': [request, { ...request, id: '33333333-3333-4333-8333-333333333333',
      courseName: 'İleriFonksiyonelAnalizUygulamaları', topic: 'Uzun konularda satır kaydırma' }],
    '/student/note-submissions': submissions,
    '/student/earnings': { totalSales: 0, totalPurchases: 0, salesIncome: 0, purchaseExpense: 0,
      netProfit: 0, pendingRevenue: 0, currency: 'TRY', timeline: [], recentSales: [] },
    '/academic/universities': [{ id: request.id, name: 'Test Teknik Üniversitesi' }],
  };
  await page.route(url => url.pathname.startsWith('/api/'), route => {
    const path = new URL(route.request().url()).pathname.slice(4);
    return route.fulfill({ json: responses[path] ?? [] });
  });
}

async function visit(page, path, selector) {
  await page.goto('/student/' + path);
  const target = page.locator(selector);
  await expect(target.first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return target;
}

async function frame(locator) {
  await expect(locator).toBeVisible();
  return locator.evaluate(el => {
    const { left, top, right, bottom, width, height } = el.getBoundingClientRect();
    return { left, top, right, bottom, width, height, overflow: el.scrollWidth - el.clientWidth };
  });
}

async function fits(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(1);
}

async function cardLayout(page, path, statusClass, count, mobile) {
  const tops = await visit(page, path, '.student-request-card__top');
  await expect(tops).toHaveCount(count);
  for (const top of await tops.all()) {
    const bounds = await frame(top);
    const badge = await frame(top.locator(statusClass));
    const title = await frame(top.locator('h2'));
    const topic = await frame(top.locator('p'));
    for (const item of [title, topic, badge]) {
      expect(item.overflow).toBeLessThanOrEqual(1);
      expect(item.right).toBeLessThanOrEqual(bounds.right + 1);
    }
    if (!mobile) continue;
    expect(Math.abs(bounds.top - badge.top)).toBeLessThanOrEqual(2);
    expect(Math.abs(bounds.right - badge.right)).toBeLessThanOrEqual(2);
    for (const text of [title, topic]) {
      expect(text.right <= badge.left || text.top >= badge.bottom).toBe(true);
    }
    if (statusClass === '.notmark-request-state') {
      await expect(top.locator(statusClass)).toHaveText('Beklemede');
      await expect(top.locator('.student-request-card__price')).toHaveCount(0);
      await expect(top.locator(statusClass)).toHaveCSS('border-radius', '9px');
      await expect(top.locator(statusClass + ' svg')).toBeVisible();
    }
  }
  await fits(page);
}

for (const theme of ['light', 'dark']) {
  for (const accent of ['blue', 'green', 'purple', 'yellow']) {
    for (const width of [320, 375, 390, 414, 430, 1440]) {
      test('mobile 7.9 ' + [theme, accent, width].join('/'), async ({ page }) => {
        const mobile = width <= 650;
        const suspended = accent === 'purple';
        await setup(page, width, theme, accent, suspended ? 'Suspended' : 'Active');
        const icons = await visit(page, 'note-requests/new', '.note-request-form .note-request-step');
        const shell = page.locator('.student-app-shell');
        await expect(shell).toHaveAttribute('data-theme', theme);
        await expect(shell).toHaveAttribute('data-accent', accent);
        await expect(icons).toHaveCount(2);
        for (const icon of await icons.all()) {
          await expect(icon).toHaveCSS('width', mobile ? '40px' : '34px');
          await expect(icon.locator('svg')).toHaveCSS('width', mobile ? '24px' : '20px');
        }
        await fits(page);
        await cardLayout(page, 'note-requests/paused', '.notmark-request-state', 2, mobile);
        await cardLayout(page, 'note-submissions', '.note-submission-status', statuses.length, mobile);

        const header = await visit(page, 'earnings', '.student-earnings-heading');
        const heading = await frame(header.locator('h1'));
        const summary = await frame(header.locator('.student-earnings-heading__badge'));
        expect(heading.right).toBeLessThanOrEqual(summary.left);
        await expect(header).toHaveCSS('display', mobile ? 'grid' : 'flex');
        if (mobile) {
          expect(Math.abs(heading.top + heading.height / 2 - summary.top - summary.height / 2))
            .toBeLessThanOrEqual(1);
          expect((await frame(header.locator('p'))).top).toBeGreaterThanOrEqual(summary.bottom);
        }
        await fits(page);

        const profile = await visit(page, 'profile', '.student-profile-header');
        const group = profile.locator('.nm-profile-status-group');
        const eyebrow = await frame(profile.locator('.student-profile-eyebrow'));
        await expect(group.locator(suspended ? '[data-account-status="Suspended"]' :
          '.student-profile-hero-status')).toBeVisible();
        if (mobile) {
          await expect(group.locator('.student-profile-live-users__count')).toHaveText('7');
          expect((await frame(group)).bottom).toBeLessThanOrEqual(eyebrow.top);
        } else {
          await expect(group).toHaveCSS('display', 'contents');
          await expect(profile.locator('.nm-online-desktop')).toBeVisible();
        }

        await page.getByRole('button', { name: 'Yeni üniversite ekle' }).click();
        const form = page.locator('form.student-verification-form');
        const editors = form.locator('.university-autocomplete__editor');
        await expect(editors).toHaveCount(3);
        const frameColor = theme === 'dark' ? 'rgb(229, 237, 247)' : 'rgb(135, 149, 168)';
        const field = mobile ? form.locator('.university-autocomplete__control').first() : editors.first();
        await expect(field).toHaveCSS('border-top-color', frameColor);
        await expect(form.locator('input[type=date]')).toHaveCSS('border-top-color', frameColor);
        await expect(form.locator('input[type=file]')).toHaveCSS('border-top-color', frameColor);
        if (mobile) {
          const date = await frame(form.locator('input[type=date]'));
          for (const control of await form.locator('.university-autocomplete__control').all()) {
            const outer = await frame(control);
            for (const key of ['left', 'width', 'height']) {
              expect(Math.abs(outer[key] - date[key])).toBeLessThanOrEqual(1);
            }
            await expect(control).toHaveCSS('border-top-width', '1px');
            await expect(control.locator('[role=combobox]')).toHaveCSS('border-top-width', '0px');
          }
          await expect(editors.nth(1)).toHaveAttribute('aria-disabled', 'true');
          await editors.first().focus();
          await expect(form.locator('.university-autocomplete__control').first())
            .toHaveCSS('outline-style', 'solid');
          await editors.first().fill('Test');
          await form.getByRole('option').filter({ hasText: 'Test Teknik' }).click();
          const chip = await frame(form.locator('.university-selected-indicator').first());
          expect((await frame(editors.first())).right).toBeLessThanOrEqual(chip.left + 1);
          await expect(editors.nth(1)).toHaveAttribute('contenteditable', 'true');
        } else {
          await expect(editors.first()).toHaveCSS('border-top-width', '1px');
        }
        await fits(page);
      });
    }
  }
}

// Use identical seeded pages on main and on the branch for visual comparison.
for (const [theme, accent] of [['light', 'green'], ['dark', 'yellow']]) {
  for (const width of [320, 414, 1440]) {
    test('gallery 7.9 ' + theme + '/' + width, async ({ page }, info) => {
      await setup(page, width, theme, accent);
      const capture = async (locator, name) => {
        await locator.screenshot({ animations: 'disabled', path: info.outputPath(name + '.png') });
      };
      const panels = await visit(page, 'note-requests/new', '.note-request-panel__heading');
      await capture(panels.nth(1), '01-content');
      await capture(panels.first(), '02-academic');
      await capture((await visit(page, 'note-requests/paused', '.student-request-card')).first(), '03-paused');
      await capture((await visit(page, 'note-submissions', '.student-request-card')).first(), '04-submitted');
      await capture(await visit(page, 'earnings', '.student-earnings-heading'), '05-finance');
      const profile = await visit(page, 'profile', '.student-profile-header');
      await expect(profile.locator('.student-profile-hero-status')).toBeVisible();
      await expect(profile.locator('.student-profile-live-users__count:visible')).toHaveText('7');
      await capture(profile, '06-account');
      await page.getByRole('button', { name: 'Yeni üniversite ekle' }).click();
      await capture(page.locator('form.student-verification-form .student-form-grid'), '07-fields');
    });
  }
}

for (const width of [320, 375, 390]) for (const theme of ['light', 'dark']) for (const accent of ['green', 'yellow']) {
  test(`edge ${width} ${theme} ${accent}`, async ({ page }, info) => {
    await setup(page, width, theme, accent);
    const date = '2027-01-02T14:40:00Z';
    const rows = ['Active', 'Paused', 'Closed', 'Closed'].map((lifecycleStatus, i) => ({
      ...request, lifecycleStatus, id: String(i+1).repeat(8) + request.id.slice(8),
      expiresAt: i === 0 ? date : null, expiredAt: i === 3 ? request.createdAt : null,
      suggestedMinPrice: 90+i*10, suggestedMaxPrice: 140+i*10,
    }));
    await page.route('**/api/student/note-requests/**', route => {
      const path = new URL(route.request().url()).pathname;
      const index = rows.findIndex(row => path.includes(row.id));
      const json = path.endsWith('/mine') ? rows : path.endsWith('/progress')
        ? rows.map(({ id }, i) => ({ id, stage: i < 2 ? 'Ready' : 'Waiting', readyAt: i < 2 ? request.createdAt : null }))
        : [1, 2].slice(index).map(id => ({ id: String(id), title: 'Analiz ' + id, courseName: request.courseName,
          contentType: 'NoteOnly', salePrice: 67, pdfGeneratedAt: request.createdAt }));
      return route.fulfill({ json });
    });
    const cards = await visit(page, 'note-requests', '.student-request-card');
    const nav = page.locator('.student-main-nav');
    for (const i of [0,1]) await cards.nth(i).getByText('Hazır notları gör').click();
    await expect(page.locator('.request-preview-card')).toHaveCount(3);
    const bounds = await frame(nav);
    if (process.env.NOTMARK_EDGE_CAPTURE) {
      await page.evaluate(() => window.scrollTo(0,0));
      const prefix = process.env.NOTMARK_EDGE_CAPTURE + '-' + info.project.name + '-' + info.title.replaceAll(' ', '-');
      await page.screenshot({ path: prefix + '.png', fullPage: true, scale: 'css' });
      await nav.evaluate(el => { el.scrollLeft = el.scrollWidth; });
      await page.screenshot({ path: prefix + '-end.png', scale: 'css' });
      await nav.evaluate(el => { el.scrollLeft = 0; });
      if (process.env.NOTMARK_EDGE_CAPTURE.endsWith('/before')) return;
    }
    await expect(page.locator('.student-app-shell')).toHaveAttribute('data-theme', theme);
    await expect(page.locator('.student-app-shell')).toHaveAttribute('data-accent', accent);
    await expect(cards.locator('.student-request-card__price')).toHaveCount(0);
    const fills = theme === 'light'
      ? ['#dbf9e4', '#ffeadb', '#edf0f3', '#ffe4e6']
      : ['#103c27', '#632900', '#343941', '#511b24'];
    const ink = theme === 'light'
      ? ['#075531', '#8c3006', '#374151', '#991b28']
      : ['#98ffc3', '#ffd19e', '#e2e4e8', '#ffadb1'];
    const borders = ['#239655', '#f08a35', '#89919c', '#dc4b56'];
    const rgb = hex => `rgb(${hex.slice(1).match(/../g).map(pair => parseInt(pair, 16)).join(', ')})`;
    for (const i of [0, 1, 2, 3]) {
      const badge = cards.nth(i).locator('.notmark-request-state');
      await expect(badge).toHaveCSS('background-color', rgb(fills[i]));
      await expect(badge).toHaveCSS('color', rgb(ink[i]));
      await expect(badge).toHaveCSS('border-top-color', rgb(borders[i]));
    }
    expect(bounds.overflow).toBeGreaterThan(0);
    expect(bounds.left).toBeCloseTo(0,0);
    expect(bounds.right).toBeCloseTo(width,0);
    await fits(page);
    await expect(page.locator('.notmark-request-state')).toHaveText(['Aktif','Beklemede','Kapalı','Süresi doldu']);
    await expect(cards.locator('time')).toHaveText(['02/01/2027']);
    await expect(cards.locator('.request-suggestion')).toHaveText([90,90,100].map(n => `Talebin önerilen fiyatı: ${n}–${n+50} TL`));
    for (const i of [0, 1, 2, 3]) {
      await expect(cards.nth(i).locator('.request-preview-card .request-suggestion')).toHaveCount([2,1,0,0][i]);
    }
    for (const x of [999, 37, 0]) {
      await nav.evaluate((el,x) => { el.scrollLeft = x; }, x);
      await page.waitForTimeout(180);
      expect(await nav.evaluate(el => el.scrollLeft)).toBeCloseTo(Math.min(bounds.overflow,x),0);
      await fits(page);
    }
    await nav.locator('.student-nav-menu__trigger').click();
    await expect(nav.locator('.student-nav-menu__dropdown')).toBeVisible();
  });
}
