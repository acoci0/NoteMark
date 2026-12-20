import { test, expect } from '@playwright/test';

const responseId = '33333333-3333-4333-8333-333333333333';
const cases = [
  ['Normal', 90, 140, '90,00–140,00 TL'],
  ['Urgent', 112.5, 175, '112,50–175,00 TL'],
  ['Priority', 135, 210, '135,00–210,00 TL'],
];

async function mockApi(page) {
  await page.addInitScript(() => {
    localStorage.setItem('notmarket_student_token', 'planor-c3-qa');
    localStorage.setItem('notmarket_student_profile', JSON.stringify({
      id: '55555555-5555-4555-8555-555555555555',
      email: 'price@example.invalid', displayName: 'Planör', role: 'Student',
    }));
  });
  const posts = [];
  await page.route(url => url.pathname.startsWith('/api/'), async route => {
    const u = new URL(route.request().url());
    const hdr = { 'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'authorization,content-type' };
    const send = (data, status=200) => route.fulfill({ status,headers:hdr,
      contentType:'application/json',body:JSON.stringify(data) });
    if(route.request().method()==='OPTIONS') return route.fulfill({status:204,headers:hdr});
    if(u.pathname.endsWith('/student/verifications')) return send([{id:'22222222-2222-4222-8222-222222222222',status:'Approved',universityName:'Test Üniversitesi',departmentName:'Matematik',createdAt:'2026-12-01T00:00:00Z',expiresAt:null}]);
    if(u.pathname.endsWith('/student/note-requests/quote')) {
      const p=u.searchParams.get('priority')||'Normal';
      const [,min,max]=cases.find(x=>x[0]===p);
      const multiplier=p==='Normal'?1:p==='Urgent'?1.25:1.5;
      return send({min,max,multiplier,durationDays:p==='Normal'?14:p==='Urgent'?7:3});
    }
    if(u.pathname.endsWith('/student/note-requests')&&route.request().method()==='POST') {
      posts.push(route.request().postDataJSON());
      return send({id:responseId,universityName:'Test Üniversitesi',departmentName:'Matematik',courseName:'Analiz II',topic:'İntegral',classLevel:2,contentType:'NoteOnly',priority:posts.at(-1).priority,createdAt:'2026-12-07T12:00:00Z',expiresAt:'2026-12-21T12:00:00Z'},201);
    }
    if(u.pathname.endsWith('/analytics/visits')) return send({ok:true});
    return send([]);
  });
  return posts;
}

test('C3: üç öncelik çarpanı TL tahmininde iki ondalık gösterir; teklif tutarı client POST içine yazılmaz',async({page})=>{
  const posts=await mockApi(page);
  await page.goto('/student/note-requests/new');
  await page.getByPlaceholder('Örn. Analiz II').fill('Analiz II');
  await page.getByPlaceholder('Örn. İntegral Teknikleri').fill('İntegral');
  const amount=page.locator('.note-request-price-card strong').first();
  for(const [priority,, , text] of cases) {
    await page.locator(`input[type=radio][value=${priority}]`).check();
    await expect(amount).toHaveText(text);
  }
  await page.getByRole('button',{name:'Talebi Yayınla'}).click();
  await expect(page.getByText('Talebiniz yayınlandı')).toBeVisible();
  expect(posts).toHaveLength(1);
  expect(posts[0].priority).toBe('Priority');
  expect(posts[0].suggestedMinPrice).toBeUndefined();
  expect(posts[0].suggestedMaxPrice).toBeUndefined();
});

for (const width of [320, 375, 390, 414, 1440]) {
  test('Mobile layout: price and login ' + width, async ({page}) => {
    await page.setViewportSize({width, height: 900});
    await page.goto('/login?role=student');
    const field = page.locator('.notmark-auth-field input').first();
    await expect(field).toBeVisible();
    if (width <= 650) {
      expect(await field.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
      await expect(page.locator('.notmark-auth-page--unified')).toHaveCSS('touch-action', /pan-x.*pan-y|pan-y.*pan-x/);
    }
    await mockApi(page);
    await page.goto('/student/note-requests/new');
    await page.getByPlaceholder('Örn. Analiz II').fill('Analiz II');
    await page.getByPlaceholder('Örn. İntegral Teknikleri').fill('İntegral');
    const price = page.locator('.request-price-summary strong').first();
    await expect(price).toHaveText(/\d+,\d{2}–\d+,\d{2} TL/);
    const gap = await price.locator('.quote-separator').evaluate(el => parseFloat(getComputedStyle(el).marginLeft));
    expect(gap > 0).toBe(width <= 650);
    expect(await price.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  });
}
