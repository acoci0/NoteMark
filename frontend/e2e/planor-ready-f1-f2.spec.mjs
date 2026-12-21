import { test, expect } from '@playwright/test';

const requestId = '11111111-1111-4111-8111-111111111111';
const otherId = '22222222-2222-4222-8222-222222222222';
const noteId = '33333333-3333-4333-8333-333333333333';
const otherNoteId = '44444444-4444-4444-8444-444444444444';
const createdAt = '2026-12-07T12:00:00Z';
const request = (id = requestId) => ({
  id, universityName: 'Test Üniversitesi', departmentName: 'Matematik',
  courseName: id === requestId ? 'Analiz II' : 'Cebir', topic: 'İntegral', classLevel: 2,
  contentType: 'NoteOnly', suggestedMinPrice: 90, suggestedMaxPrice: 140,
  lifecycleStatus: 'Active', priority: 'Normal',
  createdAt: new Date(Date.now() - 86_400_000).toISOString(),
  expiresAt: new Date(Date.now() + 13 * 86_400_000).toISOString(),
});
const progress = (id = requestId) => ({
  id, courseName: request(id).courseName, topic: 'İntegral', lifecycleStatus: 'Active',
  expiredAt: null, uploadedAt: createdAt, readyAt: createdAt, stage: 'Ready',
});
const readyNote = (id = noteId) => ({
  id, title: id === noteId ? 'Hazır Analiz Notu' : 'Hazır Cebir Notu',
  courseName: 'Analiz II', topic: 'İntegral', contentType: 'NoteOnly',
  salePrice: 90, createdAt, pdfGeneratedAt: createdAt,
});
const headers = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
  'access-control-allow-headers': 'authorization,content-type',
};
const json = (route, value, status = 200) => route.fulfill({
  status, headers, contentType: 'application/json', body: JSON.stringify(value),
});

async function setup(page, { notes, preview } = {}) {
  await page.addInitScript(() => {
    localStorage.setItem('notmarket_student_token', 'planor-ready-test');
    localStorage.setItem('notmarket_student_profile', JSON.stringify({
      id: '55555555-5555-4555-8555-555555555555',
      email: 'ready@example.invalid', displayName: 'Planör', role: 'Student',
    }));
  });
  await page.route(url => url.pathname.startsWith('/api/'), async route => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (path.endsWith('/student/note-requests/progress')) return json(route, [progress(),progress(otherId)]);
    if (path.endsWith(`/student/note-requests/${requestId}`)) return json(route,request());
    if (path.endsWith(`/student/note-requests/${otherId}`)) return json(route,request(otherId));
    if (path.endsWith('/ready-notes')) return notes ? notes(route,path) : json(route,[readyNote()]);
    if (path.endsWith('/preview-metadata')) return preview ? preview(route,path) : json(route,{message:'fail'},503);
    if (path.endsWith('/student/verifications')) return json(route,[]);
    if (path.endsWith('/analytics/visits')) return json(route,{ok:true});
    return json(route,[]);
  });
}

async function openPreview(page) {
  await page.goto(`/student/note-requests?talep=${requestId}`);
  const list = page.locator('.request-preview-list');
  await expect(list.getByRole('heading', { name: 'Hazır Analiz Notu' })).toBeVisible();
  await page.locator('.request-progress-actions')
    .getByRole('button', { name: 'Ücretsiz önizleme', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

for (const [code, text] of [[429,'yoğun'],[503,'ulaşılamıyor']]) {
  test(`F1: ${code} geçici hata açıklanır, tekrar dene içerik tanıtımını açar`,async ({page}) => {
    let calls = 0;
    await setup(page,{preview:route => {
      calls += 1;
      return calls===1 ? json(route,{message:'unavailable'},code) : json(route, {
        heading: 'İntegral',
        courseName: 'Analiz II',
        contentType: 'NoteOnly',
        pageCount: 3,
        topics: ['Belirli integral', 'İntegrasyon yöntemleri'],
      });
    }});
    const dialog=await openPreview(page);
    await expect(dialog.getByRole('alert')).toContainText(text);
    await dialog.getByRole('button',{name:'Tekrar dene'}).click();
    await expect(dialog.getByText('3 sayfa', {exact:true})).toBeVisible();
    await expect(dialog.getByText('Belirli integral', {exact:true})).toBeVisible();
    await expect(dialog.locator('iframe')).toHaveCount(0);
    expect(calls).toBe(2);
  });
}
for(const status of [403,404]) {
  test(`F1: ${status} erişim hatası içerik varlığını açıklamadan gösterilir`,async({page})=>{
    let calls=0;
    await setup(page,{preview:route=>{calls++;return json(route,{message:'private note'},status);}});
    const dialog=await openPreview(page);
    await expect(dialog.getByRole('alert')).toContainText('Bu içerik görüntülenemiyor');
    await expect(dialog.getByRole('button',{name:'Tekrar dene'})).toHaveCount(0);
    await expect(dialog.getByRole('link',{name:'Örnek sayfayı yeni sekmede aç'})).toHaveCount(0);
    expect(calls).toBe(1);
  });
}
test('F1: tek sayfalı 422 yanıtı tam PDF ve yeniden dene sunmaz',async({page})=>{
  await setup(page,{preview:route=>json(route,{pageCount:1},422)});
  const dialog=await openPreview(page);
  await expect(dialog.getByRole('alert')).toContainText('Bu not tek sayfa');
  await expect(dialog.getByRole('button',{name:'Tekrar dene'})).toHaveCount(0);
  await expect(dialog.getByRole('link',{name:'Örnek sayfayı yeni sekmede aç'})).toHaveCount(0);
});

test('F2: hazır notlar 503 -> retry -> başarı sonrasında eski hata temizlenir', async({page})=>{
  let calls=0;
  await setup(page,{notes:route=>{
    calls++;return calls===1 ? json(route,{message:'unavailable'},503) : json(route,[readyNote()]);
  }});
  await page.goto(`/student/note-requests?talep=${requestId}`);
  const panel=page.locator('.request-progress');
  await expect(panel.getByRole('alert')).toContainText('Hazır notlar yüklenemedi');
  await panel.getByRole('button',{name:'Tekrar dene'}).click();
  await expect(panel.getByRole('heading',{name:'Hazır Analiz Notu'})).toBeVisible();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  expect(calls).toBe(2);
});

test('F2: başarısız istekten sonraki başarılı boş liste hata yerine boş durumu gösterir',async({page})=>{
  let calls=0;
  await setup(page,{notes:route=>{calls++;return calls===1?json(route,{message:'fail'},503):json(route,[]);}});
  await page.goto(`/student/note-requests?talep=${requestId}`);
  const panel=page.locator('.request-progress');
  await expect(panel.getByRole('alert')).toBeVisible();
  await panel.getByRole('button',{name:'Tekrar dene'}).click();
  await expect(panel.getByText('Şu anda görüntülenebilir not yok.')).toBeVisible();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  expect(calls).toBe(2);
});

test('F2: talep değişiminde önceki talebin geciken sonucu yeni listede görünmez',async({page})=>{
  await setup(page,{notes:async(route,path)=>{
    const isOld=path.includes(requestId);
    if(isOld) { await new Promise(resolve=>setTimeout(resolve,1000));
      // An aborted old route may no longer be fulfillable.
      return route.fulfill({status:200,headers,contentType:'application/json',body:JSON.stringify([readyNote()])}).catch(()=>{});
    }
    return json(route,[readyNote(otherNoteId)]);
  }});
  await page.goto(`/student/note-requests?talep=${requestId}`);
  await expect(page.getByRole('heading',{name:'Talep Detayı'})).toBeVisible();
  await page.goto(`/student/note-requests?talep=${otherId}`);
  await expect(page.getByRole('heading',{name:'Hazır Cebir Notu'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Hazır Analiz Notu'})).toHaveCount(0);
});

test('F2: refresh failure preserves successful results', async ({ page }) => {
  let calls = 0;
  let releaseRefresh;

  const pendingRefresh = new Promise(resolve => {
    releaseRefresh = resolve;
  });

  await setup(page, {
    notes: async route => {
      calls++;

      if (calls === 1) {
        return json(route, [readyNote()]);
      }

      if (calls === 2) {
        await pendingRefresh;
        return json(route, { message: 'unavailable' }, 503);
      }

      return json(route, [readyNote(otherNoteId)]);
    },
  });

  await page.goto(`/student/note-requests?talep=${requestId}`);

  const panel = page.locator('.request-progress');
  const oldNote = panel.getByRole('heading', {
    name: 'Hazır Analiz Notu',
  });

  await expect(oldNote).toBeVisible();

  await panel.getByRole('button', {
    name: 'Hazır notları gizle',
  }).click();

  await panel.getByRole('button', {
    name: 'Hazır notları gör',
  }).click();

  try {
    await expect(panel.getByText(
      'Hazır notlar güncelleniyor…'
    )).toBeVisible();

    await expect(oldNote).toBeVisible();
  } finally {
    releaseRefresh();
  }

  await expect(panel.getByRole('alert')).toContainText(
    'Son başarılı sonuçlar gösteriliyor.'
  );

  await expect(oldNote).toBeVisible();

  await panel.getByRole('button', {
    name: 'Tekrar dene',
  }).click();

  await expect(panel.getByRole('heading', {
    name: 'Hazır Cebir Notu',
  })).toBeVisible();

  await expect(oldNote).toHaveCount(0);
  await expect(panel.getByRole('alert')).toHaveCount(0);

  expect(calls).toBe(3);
});


test('P73: ortak önizleme ve doğru not seçimi', async ({page}) => {
  let selectedPath = '';

  await setup(page, {
    notes: route => json(route, [
      readyNote(),
      readyNote(otherNoteId),
    ]),
    preview: (route, path) => {
      selectedPath = path;
      return json(route, {
        heading: 'İntegral',
        courseName: 'Analiz II',
        contentType: 'NoteOnly',
        pageCount: 12,
        topics: ['İntegrasyon yöntemleri'],
      });
    },
  });

  await page.goto(`/student/note-requests?talep=${requestId}`);

  const panel = page.locator('.request-progress');

  await expect(panel.locator('.request-preview-card')).toHaveCount(2);

  await expect(panel.getByRole('button', {
    name: 'Hazır notları yenile',
  })).toHaveCount(0);

  const previewButton = panel.getByRole('button', {
    name: 'Ücretsiz önizleme',
    exact: true,
  });

  await expect(previewButton).toHaveCount(1);
  await previewButton.click();

  const chooser = panel.locator('.request-preview-chooser');

  await expect(chooser).toBeVisible();

  await chooser.getByRole('button', {
    name: 'Hazır Cebir Notu',
  }).click();

  const dialog = page.getByRole('dialog');

  await expect(dialog.getByText('12 sayfa', {
    exact: true,
  })).toBeVisible();

  await expect(dialog.getByText('İntegrasyon yöntemleri', {
    exact: true,
  })).toBeVisible();

  await expect(dialog.locator('iframe')).toHaveCount(0);

  expect(selectedPath).toContain(otherNoteId);
});

test('P73: tarih başlığı ve eksik konu bilgisi', async ({page}) => {
  await setup(page, {
    preview: route => json(route, {
      heading: '17.12.2026 tarihli ders',
      courseName: 'Analiz II',
      contentType: 'NoteOnly',
      pageCount: 8,
      topics: [],
    }),
  });

  const dialog = await openPreview(page);

  await expect(dialog.getByRole('heading', {
    level: 2,
    name: '17.12.2026 tarihli ders',
  })).toBeVisible();

  await expect(dialog.getByText('8 sayfa', {
    exact: true,
  })).toBeVisible();

  await expect(dialog.getByText(
    'Bu not için doğrulanmış konu listesi bulunmuyor.'
  )).toBeVisible();

  await expect(dialog.locator('iframe')).toHaveCount(0);
});

test('P73: 320px mobil görünümde yatay taşma yok', async ({page}) => {
  await page.setViewportSize({
    width: 320,
    height: 740,
  });

  await setup(page, {
    preview: route => json(route, {
      heading: 'İntegral',
      courseName: 'Analiz II',
      contentType: 'NoteOnly',
      pageCount: 24,
      topics: ['Belirli integral', 'İntegrasyon yöntemleri'],
    }),
  });

  const dialog = await openPreview(page);

  await expect(dialog.getByText('24 sayfa', {
    exact: true,
  })).toBeVisible();

  const overflow = await dialog.evaluate(el =>
    el.scrollWidth > el.clientWidth + 1
  );

  expect(overflow).toBe(false);
});
