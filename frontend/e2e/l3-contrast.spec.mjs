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





async function renderedContrast(locator, color, kind) {
  await locator.scrollIntoViewIfNeeded();

  const image = await locator.screenshot({
    animations: 'disabled',
    scale: 'css'
  });

  return locator.evaluate(async (el, { png, color, kind }) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + png;
    await img.decode();

    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;

    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);

    const pixel = (x, y) =>
      Array.from(ctx.getImageData(x, y, 1, 1).data);

    const swatch = document.createElement('canvas');
    swatch.width = swatch.height = 1;
    const sc = swatch.getContext('2d');
    sc.fillStyle = color;
    sc.fillRect(0, 0, 1, 1);
    const fg = Array.from(sc.getImageData(0, 0, 1, 1).data);

    const lum = rgb => rgb.slice(0, 3)
      .map(v => v / 255)
      .map(v => v <= .04045
        ? v / 12.92
        : ((v + .055) / 1.055) ** 2.4)
      .reduce((a, v, i) =>
        a + v * [.2126, .7152, .0722][i], 0);

    const ratio = (a, b) =>
      (Math.max(lum(a), lum(b)) + .05) /
      (Math.min(lum(a), lum(b)) + .05);

    const values = [];
    const w = canvas.width;
    const h = canvas.height;

    if (w < 12 || h < 12) {
      throw new Error('Insufficient screenshot area');
    }

    for (const fraction of [.25, .5, .75]) {
      const x = Math.floor(w * fraction);

      for (const y of [4, h - 5]) {
        const bg = pixel(x, y);

        if (kind === 'border') {
          values.push(ratio(
            pixel(x, y === 4 ? 0 : h - 1), bg
          ));
        } else {
          const mixed = fg.slice(0, 3).map(
            (v, i) => v * fg[3] / 255 +
              bg[i] * (1 - fg[3] / 255)
          );
          values.push(ratio(mixed, bg));
        }
      }
    }

    return Math.min(...values);
  }, {
    png: image.toString('base64'),
    color,
    kind
  });
}


async function renderedBorderContrast(locator) {
  await locator.scrollIntoViewIfNeeded();

  const page = locator.page();
  const box = await locator.boundingBox();

  if (!box) throw new Error('Missing control bounds');

  const viewport = page.viewportSize();
  const x = Math.ceil(box.x + box.width / 2);
  const y = Math.floor(box.y);

  if (y < 4 || y + 5 >= viewport.height)
    throw new Error('Border sampling outside viewport');

  const image = await page.screenshot({
    clip: { x: x - 5, y: y - 4, width: 11, height: 10 },
    scale: 'css',
    animations: 'disabled'
  });

  return page.evaluate(async png => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + png;
    await img.decode();

    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;

    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);

    const pixel = (x, y) =>
      Array.from(ctx.getImageData(x, y, 1, 1).data)
        .slice(0, 3);

    const lum = rgb => rgb
      .map(v => v / 255)
      .map(v => v <= .04045
        ? v / 12.92
        : ((v + .055) / 1.055) ** 2.4)
      .reduce((a, v, i) =>
        a + v * [.2126, .7152, .0722][i], 0);

    const ratio = (a, b) =>
      (Math.max(lum(a), lum(b)) + .05) /
      (Math.min(lum(a), lum(b)) + .05);

    const values = [];

    for (let x = 2; x <= 8; x++) {
      const outside = pixel(x, 1);
      const inside = pixel(x, 8);

      values.push(Math.max(
        ...[3, 4, 5].map(y => Math.min(
          ratio(pixel(x, y), outside),
          ratio(pixel(x, y), inside)
        ))
      ));
    }

    return Math.min(...values);
  }, image.toString('base64'));
}


async function checkFocus(locator, label) {
  await locator.scrollIntoViewIfNeeded();
  await locator.focus();
  await expect(locator).toBeFocused();

  const state = await locator.evaluate(el => {
    const css = getComputedStyle(el);
    return {
      visible: el.matches(':focus-visible'),
      style: css.outlineStyle,
      width: parseFloat(css.outlineWidth),
      shadow: css.boxShadow
    };
  });

  expect.soft(state.visible, label).toBe(true);

  expect.soft(
    (state.style !== 'none' && state.width >= 2) ||
    state.shadow !== 'none',
    label + ' focus indicator'
  ).toBe(true);

  console.log('L3 FOCUS', label, JSON.stringify(state));
  const contrast = await measure(locator, label + ' odak', 'outline');
  expect.soft(contrast.ratio, label + ' focus contrast')
    .toBeGreaterThanOrEqual(3);
}

async function measure(locator, label, kind = 'text') {
  await expect(locator).toBeVisible();

  const result = await locator.evaluate((el, kind) => {
    const parse = value => {
      if (value.startsWith('color(srgb ')) {
        const parts = value
          .slice('color(srgb '.length, -1)
          .trim()
          .split(/[\s/]+/)
          .map(Number);

        if (![3, 4].includes(parts.length) ||
            parts.some(v => !Number.isFinite(v))) {
          throw new Error(`Invalid sRGB color: ${value}`);
        }

        return [
          parts[0] * 255,
          parts[1] * 255,
          parts[2] * 255,
          parts[3] ?? 1
        ];
      }

      const numbers = value.match(/[\d.]+/g)?.map(Number);
      if (!numbers || numbers.length < 3 ||
          !/^rgba?\(/.test(value)) {
        throw new Error(`Unsupported color: ${value}`);
      }
      return [numbers[0], numbers[1], numbers[2], numbers[3] ?? 1];
    };

    const blend = (fg, bg) => [
      ...fg.slice(0, 3).map(
        (v, i) => v * fg[3] + bg[i] * (1 - fg[3])
      ),
      1
    ];

    const luminance = rgb => rgb.slice(0, 3)
      .map(v => v / 255)
      .map(v => v <= .04045
        ? v / 12.92
        : ((v + .055) / 1.055) ** 2.4)
      .reduce((sum, v, i) =>
        sum + v * [.2126, .7152, .0722][i], 0);

    const layers = [];
    const limitations = [];

    for (let node = el; node; node = node.parentElement) {
      const css = getComputedStyle(node);
      layers.unshift(parse(css.backgroundColor));

      if (css.backgroundImage !== 'none') {
        limitations.push('gradient/image');
      }

      if (Number(css.opacity) !== 1) {
        limitations.push('opacity');
      }

      if (css.backdropFilter &&
          css.backdropFilter !== 'none') {
        limitations.push('backdrop-filter');
      }

      for (const pseudo of ['::before', '::after']) {
        const p = getComputedStyle(node, pseudo);
        if (p.content !== 'none' &&
            p.content !== 'normal' &&
            Number(p.opacity) !== 0 &&
            p.backgroundImage !== 'none') {
          limitations.push('pseudo-gradient');
        }
      }
    }

    const css = getComputedStyle(el);

    const outside = layers.slice(0, -1)
      .reduce((bg, fg) => blend(fg, bg), [255,255,255,1]);

    const inside = blend(layers.at(-1), outside);

    const background = kind === 'text' ? inside : outside;

    const color = kind === 'border'
      ? css.borderTopColor
      : kind === 'outline'
        ? css.outlineColor
        : css.color;

    const foreground = blend(parse(color), background);

    const a = luminance(foreground);
    const b = luminance(background);

    return {
      ratio: (Math.max(a,b) + .05) / (Math.min(a,b) + .05),
      color,
      fontWeight: Number(css.fontWeight),
      outlineStyle: css.outlineStyle,
      outlineWidth: css.outlineWidth,
      borderStyle: css.borderTopStyle,
      borderWidth: css.borderTopWidth,
      limitations: [...new Set(limitations)]
    };
  }, kind);

  const minimum = kind === 'text' ? 4.5 : 3;

  console.log('L3', label,
    result.ratio.toFixed(3) + ':1',
    result.limitations.length
      ? 'RENDERED CHECK REQUIRED'
      : result.ratio >= minimum ? 'PASS' : 'FAIL',
    JSON.stringify(result));

  if (!result.limitations.length) {
    expect.soft(result.ratio, label)
      .toBeGreaterThanOrEqual(minimum);
  } else {
    const sampled = kind === 'border'
      ? await renderedBorderContrast(locator)
      : await renderedContrast(locator, result.color, kind);
    console.log('L3 PIXEL SAMPLE', label,
      sampled.toFixed(3) + ':1');
    expect.soft(sampled, label + ' pixel sample')
      .toBeGreaterThanOrEqual(minimum);
  }

  return result;
}

for (const theme of ['light', 'dark']) {
  for (const accent of ['yellow', 'purple', 'blue', 'green']) {
    test(`L3 ${theme}/${accent}`, async ({ page }) => {
      test.setTimeout(120000);
      await setup(page);

      await page.addInitScript(({ theme, accent }) => {
        localStorage.setItem(
          'notmark_student_appearance_v1',
          JSON.stringify({ theme, accent, motion: 'off' })
        );
      }, { theme, accent });

      await page.goto('/student/marketplace');

      const shell = page.locator('.student-app-shell');

      await expect(shell).toHaveAttribute('data-theme', theme);
      await expect(shell).toHaveAttribute('data-accent', accent);

      const pano = page.getByRole('button', {
        name: 'Pano', exact: true
      });

      await page.keyboard.press('Tab');
      await pano.focus();
      await pano.press('Enter');
      await expect(pano).toHaveAttribute('aria-expanded', 'true');

      const links = page.locator('.student-nav-menu__item');

      await expect(links).toHaveCount(5);

      for (const link of await links.all()) {
        await measure(link, `Pano ${await link.innerText()}`);
        await checkFocus(link, `Pano ${await link.innerText()}`);

      }

      await pano.focus();
      await pano.press('Escape');
      await expect(pano).toHaveAttribute('aria-expanded', 'false');
      const filters = page.locator(
        '.marketplace-board-toolbar .request-priority-filter button'
      );

      for (const button of await filters.all()) {
        await measure(button, `Filtre ${await button.innerText()}`);
        await checkFocus(button, `Filtre ${await button.innerText()}`);

      }

      const selected = filters.filter({
        hasText: /^Tümü$/
      });

      await expect(selected).toHaveAttribute('aria-pressed', 'true');

      const selectedWeight = await selected.evaluate(
        el => Number(getComputedStyle(el).fontWeight)
      );

      const otherWeights = await filters.evaluateAll(
        nodes => nodes.filter(
          el => el.getAttribute('aria-pressed') === 'false'
        ).map(el => Number(getComputedStyle(el).fontWeight))
      );

      expect(otherWeights.length).toBeGreaterThan(0);
      expect(selectedWeight).toBeGreaterThan(
        Math.max(...otherWeights)
      );

      console.log('L3 FILTER NON-COLOR STATE: PASS');

      const search = page.locator('.marketplace-board-search');

      await measure(search, 'Arama kenarlığı', 'border');

      const sort = page.locator('.board-sort summary');

      await measure(sort, 'Sıralama metni');
      await measure(sort, 'Sıralama kenarlığı', 'border');
      await checkFocus(sort, 'Sıralama');


      await sort.click();

      for (const option of await page.locator(
        '.board-sort[open] .board-sort-options button'
      ).all()) {
        await measure(option, `Sıralama ${await option.innerText()}`);
      }

      await sort.click();

      await page.goto('/student/note-requests/new');

      const controls = page.locator(
        'main textarea, main input, main select, main button'
      );

      for (const control of await controls.all()) {
        if (!await control.isVisible() ||
            !await control.isEnabled()) continue;

        const info = await control.evaluate(el => ({
          tag: el.tagName,
          text: el.innerText || el.getAttribute('aria-label') ||
                el.getAttribute('placeholder') || el.className,
          opacity: Number(getComputedStyle(el).opacity),
          border: parseFloat(getComputedStyle(el).borderTopWidth)
        }));

        if (info.opacity !== 1) continue;

        if (info.tag === 'BUTTON') {
          await measure(control, `Form ${info.text}`);
        } else if (info.border > 0) {
          await measure(control, `Form sınırı ${info.text}`, 'border');
          await checkFocus(control, `Form ${info.text}`);

        }
      }
    });
  }
}
