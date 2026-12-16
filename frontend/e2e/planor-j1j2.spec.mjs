import { test, expect } from '@playwright/test';

const noteId = '11111111-1111-4111-8111-111111111111';
const seed = {
  id: noteId, requestId:'22222222-2222-4222-8222-222222222222',
  title:'Matematik PDF', sellerName:'QA satıcısı', universityName:'Test Üniversitesi',
  departmentName:'Matematik', courseName:'Analiz II', classLevel:2,
  requestCriteriaJson:'{}', suggestedMinPrice:90, suggestedMaxPrice:140,
  salePrice:100, status:'PdfGenerationFailed', aiReview:null,
  generatedPdfAvailable:false, pdfGenerationAttemptCount:1,
  pdfGenerationError:null, pdfGeneratedAt:null, createdAt:'2026-12-07T12:00:00Z',
};
const cors={'access-control-allow-origin':'*','access-control-allow-methods':'GET,POST,OPTIONS',
  'access-control-allow-headers':'authorization,content-type,accept'};
async function setup(page, { get, post }={}) {
  await page.addInitScript(() => {
    localStorage.setItem('notmarket_admin_token','local-qa-only');
    localStorage.setItem('notmarket_admin_profile',JSON.stringify({
      id:'33333333-3333-4333-8333-333333333333', email:'admin@example.invalid',
      displayName:'QA Admin', role:'Admin'}));
  });
  await page.route(url => url.pathname.startsWith('/api/'),async route=>{
    const path=new URL(route.request().url()).pathname;
    const method=route.request().method();
    const reply=(v,status=200)=>route.fulfill({status,contentType:'application/json',headers:cors,body:JSON.stringify(v)});
    if(method==='OPTIONS')return route.fulfill({status:204,headers:cors});
    if(path.endsWith('/admin/notifications'))return reply({totalActionItems:0,items:[]});
    if(path.endsWith(`/admin/notes/${noteId}/retry-pdf-generation`)&&method==='POST')
      return post ? post(route,reply) : reply({status:'PdfGeneration'},202);
    if(path.endsWith(`/admin/notes/${noteId}`)&&method==='GET')
      return get ? get(route,reply) : reply(seed);
    return reply([]);
  });
  await page.goto(`/notes/${noteId}`);
  await expect(page.getByRole('heading',{name:'Matematik PDF'})).toBeVisible();
  page.on('dialog',dialog=>dialog.accept());
}

test('J1: 202 kabulü tamamlandı demek değildir; sürüyor ve yeni PDF hazır ayrımı', async ({page})=>{
  let posts=0, postGets=0;
  await setup(page,{
    get:(_route,send)=>{
      if(posts===0)return send({...seed,status:'PdfGenerationFailed'});
      postGets++;
      return send(postGets===1 ?
        {...seed,status:'PdfGeneration',pdfGenerationError:null} :
        {...seed,status:'Approved',generatedPdfAvailable:true,pdfGeneratedAt:'2026-12-07T15:00:00Z'});
    },
    post:(_route,send)=>{posts++;return send({status:'PdfGeneration'},202);},
  });
  await page.getByRole('button',{name:'PDF üretimini tekrar dene'}).click();
  await expect(page.locator('[data-pdf-state="generating"]')).toContainText('üretimi sürüyor');
  expect(posts).toBe(1);
  await page.getByRole('button',{name:'Durumu yenile'}).click();
  await expect(page.locator('[data-pdf-state="ready"]')).toContainText('Bu üretim isteğinin sonucu henüz doğrulanmadı');
  expect(posts).toBe(1);
  await expect(page.getByRole('button', {
    name: "PDF'i yeniden üret"
  })).toBeEnabled();
});

test('J1: POST 503 durumunda tekrar üretim başarı ilanı yapılmaz',async ({page})=>{
  await setup(page,{post:(_route,send)=>send({message:'secret /tmp/internal.pdf'},503)});
  await page.getByRole('button',{name:'PDF üretimini tekrar dene'}).click();
  await expect(page.locator('[data-pdf-state="network"]')).toBeVisible();
  await expect(page.locator('[data-pdf-state="ready"]')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('/tmp/internal.pdf');
});

test('J2: ham hata yolu ve URL arayüze sızdırılmaz; beklenmeyen hata genel mesajdır',async ({page})=>{
  await setup(page,{get:(_route,send)=>send({...seed,pdfGenerationError:'Unexpected /private/notmark/secret.pdf https://internal.example.test/abc müşteri belgesi'})});
  await expect(page.locator('.admin-note-pdf-error')).toContainText('sunucu kayıtlarını');
  await expect(page.locator('body')).not.toContainText('/private/notmark');
  await expect(page.locator('body')).not.toContainText('internal.example.test');
});


test('J1: lost response blocks duplicate PDF generation', async ({page}) => {
  let posts = 0;
  let gets = 0;

  await setup(page, {
    get: (_route, send) => {
      gets++;
      return send(seed);
    },
    post: route => {
      posts++;
      return route.abort('failed');
    }
  });

  const retry = page.getByRole('button', {
    name: 'PDF üretimini tekrar dene'
  });

  await retry.click();

  await expect(page.locator('[data-pdf-state="network"]'))
    .toBeVisible();

  await expect(retry).toBeDisabled();

  const before = gets;

  await page.getByRole('button', {
    name: 'Durumu yenile'
  }).click();

  await expect.poll(() => gets).toBe(before + 1);
  await expect(retry).toBeDisabled();

  expect(posts).toBe(1);
});

test('J1: delayed response and double click send one POST', async ({page}) => {
  let posts = 0;

  await setup(page, {
    post: async (_route, send) => {
      posts++;
      await new Promise(resolve => setTimeout(resolve, 800));
      return send({status: 'PdfGeneration'}, 202);
    }
  });

  const retry = page.getByRole('button', {
    name: 'PDF üretimini tekrar dene'
  });

  await retry.dblclick();
  await expect(retry).toBeDisabled();

  await expect(page.locator('[data-pdf-state]')).toBeVisible();

  expect(posts).toBe(1);
});


test('J1: existing PDF is not attempt success', async ({page}) => {
  let posts = 0;
  let gets = 0;

  const existing = {
    ...seed,
    status: 'Approved',
    generatedPdfAvailable: true,
    pdfGeneratedAt: '2026-12-07T15:00:00Z'
  };

  await setup(page, {
    get: (_route, send) => {
      gets++;
      return send(existing);
    },
    post: route => {
      posts++;
      return route.abort('failed');
    }
  });

  const retry = page.getByRole('button', {
    name: "PDF'i yeniden üret"
  });

  await retry.click();

  await expect(page.locator('[data-pdf-state="network"]'))
    .toBeVisible();

  const before = gets;

  await page.getByRole('button', {
    name: 'Durumu yenile'
  }).click();

  await expect(page.locator('[data-pdf-state="ready"]'))
    .toContainText('Bu üretim isteğinin sonucu henüz doğrulanmadı');

  await expect(retry).toBeDisabled();

  expect(posts).toBe(1);
  expect(gets).toBe(before + 1);
});

test('J1: conflict is checked without another POST', async ({page}) => {
  let posts = 0;
  let gets = 0;

  await setup(page, {
    get: (_route, send) => {
      gets++;
      return send({
        ...seed,
        status: posts ? 'PdfGeneration' : 'PdfGenerationFailed'
      });
    },
    post: (_route, send) => {
      posts++;
      return send({
        currentStatus: 'PdfGeneration',
        message: '/private/internal.pdf'
      }, 409);
    }
  });

  await page.getByRole('button', {
    name: 'PDF üretimini tekrar dene'
  }).click();

  await expect(page.locator('[data-pdf-state="network"]'))
    .toBeVisible();

  const before = gets;

  await page.getByRole('button', {
    name: 'Durumu yenile'
  }).click();

  await expect(page.locator('[data-pdf-state="generating"]'))
    .toBeVisible();

  await expect(page.locator('body'))
    .not.toContainText('/private/internal.pdf');

  expect(posts).toBe(1);
  expect(gets).toBe(before + 1);
});


test('J1: uncertain attempt survives page reload', async ({page}) => {
  let posts = 0;
  let gets = 0;

  await setup(page, {
    get: (_route, send) => {
      gets++;
      return send(seed);
    },
    post: route => {
      posts++;
      return route.abort('failed');
    }
  });

  await page.getByRole('button', {
    name: 'PDF üretimini tekrar dene'
  }).click();

  await expect(page.locator('[data-pdf-state="network"]'))
    .toBeVisible();

  await page.reload();

  await expect(page.getByRole('button', {
    name: 'PDF üretimini tekrar dene'
  })).toBeDisabled();

  await expect(page.locator('[data-pdf-state="network"]'))
    .toContainText('henüz doğrulanmadı');

  const before = gets;

  await page.getByRole('button', {
    name: 'Durumu yenile'
  }).click();

  await expect.poll(() => gets).toBe(before + 1);

  await expect(page.getByRole('button', {
    name: 'PDF üretimini tekrar dene'
  })).toBeDisabled();

  expect(posts).toBe(1);
});

test('J1: definite 403 rejection releases lock', async ({page}) => {
  let posts = 0;

  await setup(page, {
    post: (_route, send) => {
      posts++;
      return send({message:'/private/internal.pdf'},403);
    }
  });

  const retry = page.getByRole('button', {
    name: 'PDF üretimini tekrar dene'
  });

  await retry.click();

  await expect(page.locator('[data-pdf-state="failed"]'))
    .toContainText('İşlem başarısız');

  await expect(retry).toBeEnabled();
  await expect(page.locator('body'))
    .not.toContainText('/private/internal.pdf');

  expect(posts).toBe(1);

  await retry.click();

  await expect.poll(() => posts).toBe(2);
  await expect(retry).toBeEnabled();
});


test('J1: accepted attempt with terminal failure allows retry', async ({page}) => {
  let posts = 0;
  let gets = 0;
  let status = 'PdfGenerationFailed';

  await setup(page, {
    get: (_route, send) => {
      gets++;
      return send({...seed, status});
    },
    post: (_route, send) => {
      posts++;
      return send({status:'PdfGeneration'},202);
    }
  });

  const retry = page.getByRole('button', {
    name:'PDF üretimini tekrar dene'
  });

  const before = gets;

  await retry.click();

  await expect(page.locator('[data-pdf-state="failed"]'))
    .toContainText('henüz doğrulanmadı');

  // An old terminal state must not unlock the request.
  await expect(retry).toBeDisabled();
  expect(posts).toBe(1);
  expect(gets).toBe(before + 1);

  status = 'PdfGeneration';

  await page.getByRole('button', {
    name:'Durumu yenile'
  }).click();

  await expect(page.locator('[data-pdf-state="generating"]'))
    .toBeVisible();

  status = 'PdfGenerationFailed';

  await page.getByRole('button', {
    name:'Durumu yenile'
  }).click();

  await expect(page.locator('[data-pdf-state="failed"]'))
    .toBeVisible();

  await expect(retry).toBeEnabled();

  expect(posts).toBe(1);
  expect(gets).toBe(before + 3);
});
