import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const requestId = '11111111-1111-4111-8111-111111111111';
const firstOrderId = '77777777-7777-4777-8777-777777777777';
const secondOrderId = '88888888-8888-4888-8888-888888888888';
const board = [{
  id: requestId, universityName: 'Test Üniversitesi', departmentName: 'Matematik',
  courseName: 'Analiz II', classLevel: 2, topic: 'İntegral', contentType: 'NoteOnly',
  priority: 'Normal', hasActiveSubmission: false, lifecycleStatus: 'Active',
  questionCount: null, suggestedMinPrice: 90, suggestedMaxPrice: 140,
  createdAt: new Date(Date.now() - 86_400_000).toISOString(),
  expiresAt: new Date(Date.now() + 13 * 86_400_000).toISOString(),
}];
const orders = [
  { id: firstOrderId, noteSubmissionId: '99999999-9999-4999-8999-999999999999',
    noteTitle: 'Birinci Not', status: 'Paid', amount: 95, currency: 'TRY',
    createdAt: '2026-12-07T12:00:00Z', paidAt: '2026-12-07T12:01:00Z', cancelledAt: null },
  { id: secondOrderId, noteSubmissionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    noteTitle: 'İkinci Not', status: 'Paid', amount: 80, currency: 'TRY',
    createdAt: '2026-12-07T12:00:00Z', paidAt: '2026-12-07T12:01:00Z', cancelledAt: null },
];
const PDF_BASE64 = 'JVBERi0xLjMKJZOMi54gUmVwb3J0TGFiIEdlbmVyYXRlZCBQREYgZG9jdW1lbnQgKG9wZW5zb3VyY2UpCjEgMCBvYmoKPDwKL0YxIDIgMCBSCj4+CmVuZG9iagoyIDAgb2JqCjw8Ci9CYXNlRm9udCAvSGVsdmV0aWNhIC9FbmNvZGluZyAvV2luQW5zaUVuY29kaW5nIC9OYW1lIC9GMSAvU3VidHlwZSAvVHlwZTEgL1R5cGUgL0ZvbnQKPj4KZW5kb2JqCjMgMCBvYmoKPDwKL0NvbnRlbnRzIDcgMCBSIC9NZWRpYUJveCBbIDAgMCAyNTAgMzUwIF0gL1BhcmVudCA2IDAgUiAvUmVzb3VyY2VzIDw8Ci9Gb250IDEgMCBSIC9Qcm9jU2V0IFsgL1BERiAvVGV4dCAvSW1hZ2VCIC9JbWFnZUMgL0ltYWdlSSBdCj4+IC9Sb3RhdGUgMCAvVHJhbnMgPDwKCj4+IAogIC9UeXBlIC9QYWdlCj4+CmVuZG9iago0IDAgb2JqCjw8Ci9QYWdlTW9kZSAvVXNlTm9uZSAvUGFnZXMgNiAwIFIgL1R5cGUgL0NhdGFsb2cKPj4KZW5kb2JqCjUgMCBvYmoKPDwKL0F1dGhvciAoYW5vbnltb3VzKSAvQ3JlYXRpb25EYXRlIChEOjIwMjYxMjA3MTUwNTA5KzAwJzAwJykgL0NyZWF0b3IgKGFub255bW91cykgL0tleXdvcmRzICgpIC9Nb2REYXRlIChEOjIwMjYxMjA3MTUwNTA5KzAwJzAwJykgL1Byb2R1Y2VyIChSZXBvcnRMYWIgUERGIExpYnJhcnkgLSBcKG9wZW5zb3VyY2VcKSkgCiAgL1N1YmplY3QgKHVuc3BlY2lmaWVkKSAvVGl0bGUgKE5vdE1hcmsgdGVzdCBQREYpIC9UcmFwcGVkIC9GYWxzZQo+PgplbmRvYmoKNiAwIG9iago8PAovQ291bnQgMSAvS2lkcyBbIDMgMCBSIF0gL1R5cGUgL1BhZ2VzCj4+CmVuZG9iago3IDAgb2JqCjw8Ci9GaWx0ZXIgWyAvQVNDSUk4NURlY29kZSAvRmxhdGVEZWNvZGUgXSAvTGVuZ3RoIDEyMgo+PgpzdHJlYW0KR2FwUWgwRT1GLDBVXEgzVFxwTllUXlFLaz90Yz5JUCw7VyNVMV4yM2loUEVNXz9DVzRLSVNpNzxBNjxiOl5HMENkLiM0M25QKFJXW1NlTUticHVAO2FpbWQ2OE0pUGwjXU9lNDwhXlREI2dpXWY8VCFvWUUsUVJTfj5lbmRzdHJlYW0KZW5kb2JqCnhyZWYKMCA4CjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDA2MSAwMDAwMCBuIAowMDAwMDAwMDkyIDAwMDAwIG4gCjAwMDAwMDAxOTkgMDAwMDAgbiAKMDAwMDAwMDM5MiAwMDAwMCBuIAowMDAwMDAwNDYwIDAwMDAwIG4gCjAwMDAwMDA3MjkgMDAwMDAgbiAKMDAwMDAwMDc4OCAwMDAwMCBuIAp0cmFpbGVyCjw8Ci9JRCAKWzw1OTZkY2UyYjYyZDBjOGRlMjIwNzdjMTA0ZmUxZjJkMz48NTk2ZGNlMmI2MmQwYzhkZTIyMDc3YzEwNGZlMWYyZDM+XQolIFJlcG9ydExhYiBnZW5lcmF0ZWQgUERGIGRvY3VtZW50IC0tIGRpZ2VzdCAob3BlbnNvdXJjZSkKCi9JbmZvIDUgMCBSCi9Sb290IDQgMCBSCi9TaXplIDgKPj4Kc3RhcnR4cmVmCjEwMDAKJSVFT0YK';
const pdfBytes = Buffer.from(PDF_BASE64, 'base64');

async function setup(page, { upload, download } = {}) {
  await page.addInitScript(() => {
    localStorage.setItem('notmarket_student_token', 'planor-frontend-only');
    localStorage.setItem('notmarket_student_profile', JSON.stringify({
      id: '44444444-4444-4444-8444-444444444444', email: 'planor@example.invalid',
      displayName: 'Planör', role: 'Student',
    }));
  });
  await page.route(url => url.pathname.startsWith('/api/'), async (route) => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    const hdr = { 'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'authorization,content-type,idempotency-key' };
    const json = (value, status = 200) => route.fulfill({ status,
      contentType: 'application/json', headers: hdr, body: JSON.stringify(value) });
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: hdr });
    if (path.endsWith('/student/note-requests/marketplace')) return json(board);
    if (path.endsWith('/student/verifications')) return json([]);
    if (path.endsWith('/student/note-requests/mine')) return json([]);
    if (path.endsWith('/student/note-submissions') && method === 'POST') return upload(route, json);
    if (path === '/api/orders' && method === 'GET') return json(orders);
    if (path.endsWith('/download') && path.includes('/orders/')) return download(route, hdr);
    if (path.endsWith('/analytics/visits')) return json({ ok: true });
    return json([]);
  });
}

async function openUpload(page) {
  await page.goto('/student/marketplace');
  await page.getByRole('button', { name: 'Not Gönder' }).click();
  const modal = page.locator('.marketplace-upload-modal');
  await expect(modal).toBeVisible();
  return { modal, input: modal.locator('input[type=file]'), send: modal.getByRole('button', { name: "PDF'yi Gönder" }) };
}

test('E3: 0-bayt ve .png dosyalar POST olmadan anlık engellenir', async ({ page }) => {
  let posts = 0;
  await setup(page, { upload: (route, json) => { posts++; return json({ status: 'Uploaded' }, 201); } });
  const { modal, input, send } = await openUpload(page);
  await input.setInputFiles({ name: 'bos.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(0) });
  await expect(modal.getByRole('alert')).toContainText('dosya boş');
  await send.click();
  expect(posts).toBe(0);
  await input.setInputFiles({ name: 'resim.png', mimeType: 'image/png', buffer: Buffer.from('not a pdf') });
  await expect(modal.getByRole('alert')).toContainText('.pdf');
  await send.click();
  expect(posts).toBe(0);
});

test('E3: büyük harfli .PDF ve boş MIME geçerli yükleme yapar', async ({ page }) => {
  let posts = 0;
  let submitted = '';
  await setup(page, { upload: (route, json) => {
    posts++;
    submitted = route.request().postDataBuffer()?.toString('latin1') ?? '';
    expect(route.request().headers()['idempotency-key'])
      .toMatch(/^[0-9a-f-]{36}$/i);
    return json({ id: '5', requestId, status: 'Uploaded' }, 202);
  } });
  const { modal, input, send } = await openUpload(page);
  await modal.locator('input[type=text]').fill('Deneme PDF');
  await input.setInputFiles({ name: 'GECERLI.PDF', mimeType: '', buffer: pdfBytes });
  await expect(modal.getByRole('alert')).toHaveCount(0);
  await send.click();
  await expect(modal).toHaveCount(0);
  expect(posts).toBe(1);
  expect(submitted).toContain('GECERLI.PDF');
  expect(submitted).toContain('Deneme PDF');
});

test('E3: geçersiz bytes ama .pdf uzantısı sunucu reddine bırakılır', async ({ page }) => {
  let posts = 0;
  await setup(page, { upload: (_route, json) => {
    posts++;
    return json({ message: 'PDF açılamadı. Geçerli, şifresiz bir PDF yükleyin.' }, 400);
  } });
  const { modal, input, send } = await openUpload(page);
  await input.setInputFiles({ name: 'sahte.pdf', mimeType: 'application/pdf', buffer: Buffer.from('PNG!') });
  await send.click();
  await expect(modal.getByRole('alert')).toContainText('PDF açılamadı');
  await expect(input).toHaveValue(/sahte\.pdf$/);
  expect(posts).toBe(1);
});

test('K1: HTML ve boş yanıt indirilmez, hata yalnız ilgili kartta görünür', async ({ page }) => {
  let calls = 0;
  await setup(page, { download: (route, hdr) => {
    calls++;
    if (calls === 1) return route.fulfill({ status: 200, contentType: 'text/html', headers: hdr,
      body: '<!doctype html><html><body>backend failure</body></html>' });
    return route.fulfill({ status: 200, headers: { ...hdr, 'content-type': 'application/json' }, body: '' });
  } });
  await page.goto('/student/purchases');
  const first = page.locator('.student-purchase-card').filter({ hasText: 'Birinci Not' });
  const second = page.locator('.student-purchase-card').filter({ hasText: 'İkinci Not' });
  let unexpectedDownloads = 0;
  page.on('download', () => { unexpectedDownloads += 1; });
  await first.getByRole('button', { name: "PDF'i İndir" }).click();
  await expect(first.getByRole('alert')).toContainText('geçerli bir PDF');
  await expect(second.getByRole('alert')).toHaveCount(0);
  await first.getByRole('button', { name: 'Tekrar dene' }).click();
  await expect(first.getByRole('alert')).toContainText('geçerli bir PDF');
  expect(calls).toBe(2);
  expect(unexpectedDownloads).toBe(0);
});

test('K1: MIME application/octet-stream olsa bile gerçek PDF iner; retry yalnız ilgili kartı etkiler', async ({ page }) => {
  let calls = 0;
  await setup(page, { download: (route, hdr) => {
    calls++;
    if (calls === 1) return route.fulfill({ status: 200, headers: { ...hdr, 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'PDF bulunamadı' }) });
    return route.fulfill({ status: 200, headers: { ...hdr, 'content-type': 'application/octet-stream' }, body: pdfBytes });
  } });
  await page.goto('/student/purchases');
  const first = page.locator('.student-purchase-card').filter({ hasText: 'Birinci Not' });
  const second = page.locator('.student-purchase-card').filter({ hasText: 'İkinci Not' });
  await first.getByRole('button', { name: "PDF'i İndir" }).click();
  await expect(first.getByRole('alert')).toContainText('geçerli bir PDF');
  const event = page.waitForEvent('download');
  await first.getByRole('button', { name: 'Tekrar dene' }).click();
  const download = await event;
  expect(await readFile(await download.path())).toEqual(pdfBytes);
  expect(download.suggestedFilename()).toMatch(/^notmark-.*\.pdf$/);
  await expect(first.getByRole('alert')).toHaveCount(0);
  await expect(second.getByRole('alert')).toHaveCount(0);
  expect(calls).toBe(2);
});
