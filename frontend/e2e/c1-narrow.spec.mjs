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

const alternate = {
  ...verification[0],
  id: '66666666-6666-4666-8666-666666666666',
  universityName: 'İstanbul Teknik Araştırmalar Üniversitesi',
  departmentName: 'Matematik ve Bilgisayar Bilimleri',
};

verification.push(alternate);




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

  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (['127.0.0.1', 'localhost'].includes(url.hostname)) {
      return route.continue();
    }
    return route.abort();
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
    if (pathname.endsWith('/student/note-requests/quote')) {const p = new URL(route.request().url()).searchParams.get('priority');const m=p==='Priority'?1.5:p==='Urgent'?1.25:1;return body(route,{min:90*m,max:140*m,multiplier:m,durationDays:m===1?14:m===1.5?3:7});}
    if (pathname.endsWith(`/student/note-requests/${created.id}`)) return body(route, created);
    if (pathname.includes('/student/note-requests/progress')) return body(route, []);
    if (pathname.endsWith('/student/note-requests/mine')) return body(route, [created]);
    if (pathname.endsWith('/analytics/visits')) return body(route, { ok: true });
    return body(route, []);
  });
}


for (const width of [320, 375, 480, 481]) {
test.describe(`C1 viewport ${width}px`, () => {
test.use({viewport:{width,height:800},deviceScaleFactor:1});

test('C1 narrow',async({page},info)=>{
 await page.clock.setFixedTime(new Date('2026-12-08T00:00:00Z'));
 const posts=[];
 await setup(page,{create:r=>{posts.push(r.request().postDataJSON());return body(r,created,201)}});
 async function revealNavLink(link) {
   await expect(link).toBeVisible();
   await link.evaluate(el => {
     const nav = el.closest('.student-main-nav');
     const box = nav.getBoundingClientRect();
     const target = el.getBoundingClientRect();
     nav.scrollLeft += target.left - box.left + (target.width - box.width) / 2;
   });
   await expect.poll(() => link.evaluate(el => {
     const nav = el.closest('.student-main-nav');
     const box = nav.getBoundingClientRect();
     const target = el.getBoundingClientRect();
     return (nav.scrollWidth <= nav.clientWidth + 1 ||
       ['auto', 'scroll'].includes(getComputedStyle(nav).overflowX)) &&
       target.left >= Math.max(0, box.left) - 1 &&
       target.right <= Math.min(innerWidth, box.right) + 1 &&
       document.documentElement.scrollWidth <= innerWidth + 1;
   })).toBe(true);
 }
 async function inspect(stage){
 await page.evaluate(()=>document.fonts.ready);
 const result=await page.evaluate(()=>{
 const bad=[];
 for(const el of document.querySelectorAll('body *')){
 const r=el.getBoundingClientRect(),s=getComputedStyle(el);
 if(!r.width||!r.height||s.visibility==='hidden'||r.width<=2)continue;
 if(r.right>innerWidth+1||r.left< -1||((el.scrollWidth>el.clientWidth+1||el.scrollHeight>el.clientHeight+1)&&el.clientWidth&&s.overflow!=='visible'&&!el.matches('input,textarea'))){
 bad.push([el.tagName,el.className.toString().slice(0,45),Math.round(r.left),Math.round(r.right),el.scrollWidth,el.clientWidth])}
 }
 return {width:innerWidth,doc:document.documentElement.scrollWidth,bad:bad.slice(0,12)}
 });
 console.log(info.project.name,stage,JSON.stringify(result));
 await page.screenshot({path:(process.env.DIR || info.outputDir)+'/'+info.project.name+'-'+width+'-'+stage+'.png',fullPage:true});
 expect.soft(result.width).toBe(width);expect.soft(result.doc).toBe(width);
 await revealNavLink(page.locator(".student-main-nav .student-nav-link").last());
 expect(await page.locator(".student-main-nav .student-nav-link").last().evaluate(el=>el.getBoundingClientRect().right)).toBeLessThanOrEqual(width + 1);
 }
 await page.goto('/student/note-requests/new');
 const field=page.getByLabel("Üniversite / bölüm");await expect(field).toHaveValue(verification[0].id);
 await field.focus(); await expect(field).toBeFocused();

 await expect(field.locator('option:checked'))
   .toHaveText("Test Üniversitesi · Matematik");

 const nav = page.locator(".student-main-nav .student-nav-link");
 for (const link of await nav.all()) {
   await revealNavLink(link);
   const rect = await link.boundingBox();
   expect(rect).not.toBeNull();
   expect(rect.x).toBeGreaterThanOrEqual(-1);
   expect(rect.x + rect.width).toBeLessThanOrEqual(width + 1);
 }

 if (width <= 480) {
   const mirror = page.locator(".request-academic-select > span");
   await expect(mirror).toBeVisible();
   await expect(mirror).toHaveText("Test Üniversitesi · Matematik");
   expect(await mirror.evaluate(el =>
     el.scrollWidth <= el.clientWidth + 1 &&
     el.scrollHeight <= el.clientHeight + 1
   )).toBeTruthy();

   const focus = await field.evaluate(el => {
     const s = getComputedStyle(el.parentElement);
     return s.outlineStyle !== 'none' &&
       parseFloat(s.outlineWidth) >= 2;
   });
   expect(focus).toBeTruthy();
 }


 // Verify that the native academic selector remains interactive.
 if (info.project.name === 'mobile-webkit') {
   await field.tap();
 } else {
   await field.focus();
   await page.keyboard.press('ArrowDown');
   await page.keyboard.press('Enter');
 }

 await field.selectOption(alternate.id);
 await expect(field).toHaveValue(alternate.id);

 if (width <= 480) {
   const mirror = page.locator('.request-academic-select > span');

   await expect(mirror).toHaveText(
     `${alternate.universityName} · ${alternate.departmentName}`
   );

   expect(await mirror.evaluate(el =>
     el.scrollWidth <= el.clientWidth + 1 &&
     el.scrollHeight <= el.clientHeight + 1
   )).toBeTruthy();

   const rect = await mirror.boundingBox();
   expect(rect.x + rect.width).toBeLessThanOrEqual(width + 1);
 }

 await field.selectOption(verification[0].id);
 await expect(field).toHaveValue(verification[0].id);




 await page.getByPlaceholder('Örn. Analiz II').fill('Analiz II');
 await page.getByPlaceholder('Örn. İntegral Teknikleri').fill('İntegral Teknikleri');
 for(const [value,duration] of [['Urgent','7 gün'],['Priority','72 saat'],['Normal','14 gün']]){
 const option=page.locator('.request-priority-choice').filter({hasText:duration}).first();
 await option.click();await expect(option.locator('input')).toBeChecked();
 await expect(option.locator('input')).toHaveValue(value);
 await inspect(value);
 }
 await page.getByRole('button',{name:'Talebi Yayınla'}).click();
 await expect(page.getByText('Talebiniz yayınlandı')).toBeVisible();
 await inspect('success');
 await page.getByRole('link',{name:'Talebi görüntüle'}).click();
 await expect(page.getByRole('heading',{name:'Talep Detayı'})).toBeVisible();
 await inspect('detail');expect(posts).toHaveLength(1);expect(posts[0].priority).toBe('Normal');
});

});
}
