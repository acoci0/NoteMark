import { chromium, webkit, expect } from '@playwright/test';

const { QA_URL, QA_TOKEN, QA_MODE, QA_OLD_ID, QA_OLD_TOPIC, QA_NOTE_ID, QA_PENDING_KEY } = process.env;
const browser = await (process.env.NOTMARK_QA_BROWSER === 'webkit' ? webkit : chromium).launch();
try {
  const page = await browser.newPage();
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.hostname === '127.0.0.1' || url.protocol === 'blob:' ? route.continue() : route.abort();
  });
  const id = '44444444-4444-4444-8444-444444444444';
  await page.addInitScript(({ token, id, key, requestId }) => {
    localStorage.setItem('notmarket_student_token', token);
    localStorage.setItem('notmarket_student_profile', JSON.stringify({
      id, email: 'student@example.invalid', displayName: 'Test Öğrenci', role: 'Student',
    }));
    if (key) localStorage.setItem(`notmark:pdf-attempt:${id}:${requestId}`, key);
  }, { token: QA_TOKEN, id, key: QA_PENDING_KEY, requestId: QA_OLD_ID });
  if (QA_MODE === 'old') {
    await page.goto(QA_URL + '/student/marketplace');
    await page.reload();
    const card = page.locator('article.marketplace-card').filter({ hasText: QA_OLD_TOPIC });
    const modal = page.locator('.marketplace-upload-modal');
    await card.getByRole('button', { name: 'Bekleyen gönderimin durumunu kontrol et' }).click();
    const awaited = page.waitForResponse(response => response.request().method() === 'GET' &&
      response.url().endsWith(`/attempts/${QA_OLD_ID}/${QA_PENDING_KEY}`));
    await modal.getByRole('button', { name: 'Durumu tekrar kontrol et' }).click();
    const response = await awaited;
    expect(response.status()).toBe(200);
    expect((await response.json()).state).toBe('unknown');
    await expect(modal.getByRole('alert')).toContainText('henüz doğrulanmadı');
    await expect(modal.getByRole('button', { name: "PDF'yi Gönder" })).toHaveCount(0);
    await expect(card).not.toContainText('Not gönderildi');
  } else if (QA_MODE === 'preview') {
    await page.goto(QA_URL + '/student/note-requests?talep=' + QA_OLD_ID);
    const awaited = page.waitForResponse(response =>
      response.url().endsWith(`/ready-notes/${QA_NOTE_ID}/preview-metadata`));

    await page.getByRole('button', {
      name: 'Ücretsiz önizleme', exact: true
    }).click();

    const response = await awaited;

    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain('application/json');

    const metadata = await response.json();

    expect(Object.keys(metadata).sort()).toEqual([
      'contentType', 'courseName', 'heading', 'pageCount', 'topics'
    ]);

    expect(metadata.pageCount).toBeGreaterThan(1);
    expect(Array.isArray(metadata.topics)).toBe(true);

    const dialog = page.getByRole('dialog');

    await expect(dialog).toContainText(metadata.heading);
    await expect(dialog).toContainText(metadata.courseName);

    for (const topic of metadata.topics) {
      await expect(dialog).toContainText(topic);
    }

    await expect(dialog.locator('iframe')).toHaveCount(0);
    await expect(dialog.locator('a[href^="blob:"]')).toHaveCount(0);

    await dialog.getByRole('button', { name: 'Önizlemeyi kapat' }).click();
    await expect(dialog).toHaveCount(0);
  } else {
    throw new Error('Unrecognized QA_MODE');
  }
} finally {
  await browser.close();
}
