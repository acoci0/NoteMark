import { chromium, webkit, expect } from '@playwright/test';

const { QA_URL, QA_TOKEN, QA_PDF, QA_TITLE, QA_TOPICS } = process.env;
const topics = JSON.parse(QA_TOPICS);
const browser = await (process.env.NOTMARK_QA_BROWSER === 'webkit' ? webkit : chromium).launch();
try {
  const page = await browser.newPage();
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1'
    ? route.continue() : route.abort());
  await page.addInitScript(token => {
    localStorage.setItem('notmarket_student_token', token);
    localStorage.setItem('notmarket_student_profile', JSON.stringify({
      id: '44444444-4444-4444-8444-444444444444', email: 'seller@example.invalid',
      displayName: 'Test Satıcı', role: 'Student',
    }));
  }, QA_TOKEN);

  for (const [mode, topic] of Object.entries(topics)) {
    await page.goto(QA_URL + '/student/marketplace');
    const card = page.locator('article.marketplace-card').filter({ hasText: topic });
    const modal = page.locator('.marketplace-upload-modal');
    const title = modal.locator('input[type=text]');
    const file = modal.locator('input[type=file]');
    const send = page.getByRole('button', { name: "PDF'yi Gönder" });
    await card.getByRole('button', { name: 'Not Gönder' }).click();
    await title.fill(QA_TITLE);
    await file.setInputFiles(QA_PDF);
    const disconnected = page.waitForEvent('requestfailed', {
      predicate: request => request.method() === 'POST' && request.url().endsWith('/student/note-submissions'),
    });
    await send.click();
    await disconnected;
    if (mode === 'DURING') {
      const status = page.getByRole('button', { name: 'Durumu tekrar kontrol et' });
      await expect(status).toBeEnabled();
      await status.click();
      await expect(status).toBeEnabled();
      await expect(send).toHaveCount(0);
      await expect(title).toHaveValue(QA_TITLE);
      await expect(file).toHaveValue(/test-upload\.pdf$/);
      await page.getByRole('button', { name: 'Bekleyen denemeyi kapat' }).click();
      await send.click();
    }
    await expect(modal).toHaveCount(0);
    await expect(card).toContainText('Not gönderildi');
  }
} finally {
  await browser.close();
}
