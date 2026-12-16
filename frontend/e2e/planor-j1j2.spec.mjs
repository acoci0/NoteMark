import { test, expect } from '@playwright/test';

const noteId = '11111111-1111-4111-8111-111111111111';
const attemptId = '77777777-7777-4777-8777-777777777777';
const activeId = '88888888-8888-4888-8888-888888888888';
const root = '/api/admin/notes/' + noteId;
const seed = {
  id: noteId, requestId:'22222222-2222-4222-8222-222222222222',
  title:'Matematik PDF', sellerName:'QA satıcısı', universityName:'Test Üniversitesi',
  departmentName:'Matematik', courseName:'Analiz II', classLevel:2,
  requestCriteriaJson:'{}', suggestedMinPrice:90, suggestedMaxPrice:140,
  salePrice:100, status:'PdfGenerationFailed', aiReview:null,
  generatedPdfAvailable:false, pdfGenerationAttemptCount:1,
  pdfGenerationError:null, pdfGeneratedAt:null, createdAt:'2026-12-07T12:00:00Z',
};
const check = page => page.getByRole('button', { name:'İşlem durumunu kontrol et' });
const retry = page => page.getByRole('button', { name:'PDF üretimini tekrar dene' });
const regenerate = page => page.getByRole('button', { name:"PDF'i yeniden üret" });
const feedback = (page, kind) => page.locator(`[data-pdf-state="${kind}"]`);
const unknown = (idempotencyKey, supported = true) => ({
  submissionId:noteId, idempotencyKey, attemptStatus:'unknown', safeReplaySupported:supported,
});
const receipt = (key, attemptStatus, extra = {}) => ({
  submissionId:noteId, idempotencyKey:key, attemptId, attemptStatus, ...extra,
});

async function setup(page, { get, keyed, byId, post }={}) {
  const events = { posts:[], keys:[], active:[] };
  await page.addInitScript(() => {
    localStorage.setItem('notmarket_admin_token','local-qa-only');
    localStorage.setItem('notmarket_admin_profile',JSON.stringify({
      id:'33333333-3333-4333-8333-333333333333', email:'admin@example.invalid',
      displayName:'QA Admin', role:'Admin'}));
  });
  await page.route(url => url.pathname.startsWith('/api/'), async route => {
    const request=route.request();
    const path=new URL(request.url()).pathname;
    const method=request.method();
    const reply=(json,status=200) => route.fulfill({ status, json });
    if(path===root && method==='GET') return reply(get?.(events) ?? seed);
    if(path.startsWith(root+'/pdf-generation-attempts/by-id/') && method==='GET'){
      const id=path.split('/').at(-1);
      events.active.push(id);
      return reply(byId?.(id,events) ?? {submissionId:noteId,attemptId:id,attemptStatus:'running'});
    }
    if(path.startsWith(root+'/pdf-generation-attempts/') && method==='GET'){
      const key=path.split('/').at(-1);
      events.keys.push(key);
      return reply(keyed?.(key,events) ?? unknown(key));
    }
    if((path===root+'/retry-pdf-generation'||path===root+'/decision') && method==='POST'){
      const key=request.headers()['idempotency-key'];
      const body=request.postDataJSON();
      expect(key).toMatch(/^[a-f0-9-]{36}$/i);
      events.posts.push({ path, key, body });
      return post ? post(route,reply,key,events) : reply(receipt(key,'queued'),202);
    }
    if(path.endsWith('/admin/notifications'))return reply({totalActionItems:0,items:[]});
    return reply([]);
  });
  page.on('dialog', dialog => dialog.accept());
  await page.goto(`/notes/${noteId}`);
  await expect(page.getByRole('heading',{name:'Matematik PDF'})).toBeVisible();
  return events;
}

test('202 is not success; fast completion is verified by exact attempt without observing running', async ({page})=>{
  const e = await setup(page,{
    get: e => e.keys.length > 1 ? {...seed,status:'Approved',generatedPdfAvailable:true} : seed,
    keyed: (key,e) => e.posts.length ? receipt(key,'completed') : unknown(key),
  });
  await retry(page).click();
  await expect(feedback(page,'queued')).toContainText('Henüz tamamlanmadı');
  await expect(feedback(page,'completed')).toHaveCount(0);
  await check(page).click();
  await expect(feedback(page,'completed')).toHaveText(/Bu işleme ait PDF hazır/);
  await expect(regenerate(page)).toBeEnabled();
  expect(e.posts).toHaveLength(1);
  expect(e.keys).toEqual([e.posts[0].key,e.posts[0].key]);
});

test('lost approval response reload recovers correct key and separates approval from PDF readiness',async ({page})=>{
  const e = await setup(page,{
    get:e=>({...seed,status:e.posts.length?'PdfGeneration':'ManualReview'}),
    keyed:(key,e)=>e.posts.length?receipt(key,'running',{approvalStatus:'approved'}):unknown(key),
    post:route=>route.abort('failed'),
  });
  await page.getByRole('button',{name:'Onayla',exact:true}).click();
  const modal=page.getByRole('dialog');
  await modal.getByRole('textbox').fill('Sentetik kontrol');
  await modal.getByRole('button',{name:/onayla/i}).click();
  await expect(feedback(page,'unknown')).toBeVisible();
  await page.reload();
  await check(page).click();
  await expect(feedback(page,'running')).toContainText('Not onaylandı.');
  await expect(feedback(page,'running')).toContainText('PDF hazırlanıyor.');
  await expect(feedback(page,'completed')).toHaveCount(0);
  expect(e.posts).toHaveLength(1);
  expect(e.posts[0]).toMatchObject({path:root+'/decision',body:{approve:true,reviewNote:'Sentetik kontrol',salePrice:115}});
  expect(e.keys.at(-1)).toBe(e.posts[0].key);
});

test('unknown permits manual replay with only same key and body; never auto-resends',async({page})=>{
  const e = await setup(page,{
    post:(route,reply,key,e)=>e.posts.length===1?route.abort('failed'):reply(receipt(key,'queued'),202),
  });
  await retry(page).click();
  await expect(feedback(page,'unknown')).toBeVisible();
  const resend=page.getByRole('button',{name:'Aynı isteği yeniden ilet'});
  await expect(resend).toHaveCount(0);
  await check(page).click();
  await expect(resend).toBeEnabled();
  expect(e.posts).toHaveLength(1);
  await resend.click();
  await expect(feedback(page,'queued')).toBeVisible();
  expect(e.posts).toHaveLength(2);
  expect(e.posts[1]).toEqual(e.posts[0]);
});

test('capability missing or withdrawn prevents first POST or replay', async ({page})=>{
  let supported=false;
  const e=await setup(page,{
    keyed:key=>unknown(key,supported),
    post:route=>route.abort('failed'),
  });
  await retry(page).click();
  await expect(feedback(page,'unknown')).toContainText('İstek gönderilmedi');
  expect(e.posts).toHaveLength(0);
  supported=true;
  await retry(page).click();
  await expect(feedback(page,'unknown')).toContainText('İşlem sonucu henüz doğrulanmadı');
  await check(page).click();
  const resend=page.getByRole('button',{name:'Aynı isteği yeniden ilet'});
  await expect(resend).toBeEnabled();
  supported=false;
  await resend.click();
  await expect(resend).toHaveCount(0);
  expect(e.posts).toHaveLength(1);
});

test('409 tracks a different attempt by ID without treating its completion as own success',async({page})=>{
  const e=await setup(page,{
    get:e=>({...seed,status:e.active.length>=2?'Approved':'PdfGenerationFailed'}),
    byId:(id,e)=>({submissionId:noteId,attemptId:id,attemptStatus:e.active.length>=2?'completed':'running'}),
    post:(_route,reply,key)=>reply(receipt(key,'failed',{errorCode:'active_attempt_exists',activeAttemptId:activeId}),409),
  });
  await retry(page).click();
  await expect(feedback(page,'conflict')).toContainText('Bu isteğiniz işleme alınmadı.');
  await expect(retry(page)).toBeDisabled();
  await check(page).click();
  await expect(feedback(page,'conflict')).toContainText('Diğer PDF üretimi tamamlandı.');
  await expect(feedback(page,'completed')).toHaveCount(0);
  await expect(regenerate(page)).toBeEnabled();
  expect(e.posts).toHaveLength(1);
  expect(e.active).toEqual([activeId,activeId]);
});

test('different attempt identity never unlocks, failed exact attempt retains the old PDF',async({page})=>{
  let other=true;
  const e=await setup(page,{
    get:()=>({...seed,status:'Approved',generatedPdfAvailable:true,pdfGeneratedAt:'2026-12-07T15:00:00Z'}),
    keyed:(key,e)=>e.posts.length?receipt(key,'failed',other?{attemptId:activeId}:{}):unknown(key),
  });
  await regenerate(page).click();
  await expect(feedback(page,'queued')).toBeVisible();
  await check(page).click();
  await expect(feedback(page,'unknown')).toBeVisible();
  await expect(regenerate(page)).toBeDisabled();
  other=false;
  await check(page).click();
  await expect(feedback(page,'failed')).toContainText('önceki PDF erişilebilir kalır');
  await expect(regenerate(page)).toBeEnabled();
  await expect(page.getByRole('button',{name:'NotMark PDF'})).toBeVisible();
  expect(e.posts).toHaveLength(1);
});

test('double-click and another tab cannot start a second local request',async({page,context})=>{
  let unblock;
  const paused=new Promise(resolve=>{unblock=resolve;});
  const e=await setup(page,{
    post:async(_route,reply,key)=>{
      await paused;
      return reply(receipt(key,'queued'),202);
    },
  });
  const page2=await context.newPage();
  const e2=await setup(page2);
  try {
    await retry(page).dblclick();
    await expect.poll(()=>e.posts.length).toBe(1);
    await expect(retry(page2)).toBeDisabled();
    expect(e2.posts).toHaveLength(0);
  } finally {
    unblock();
  }
  await expect(feedback(page,'queued')).toBeVisible();
});

test('raw compiler paths, URLs and unexpected errors are not shown',async({page})=>{
  await setup(page,{
    get:()=>({...seed,pdfGenerationError:'Unexpected /private/notmark/secret.pdf https://internal.example.test/abc müşteri belgesi'}),
    post:(_route,reply)=>reply({message:'secret /tmp/internal.pdf'},503),
  });
  await retry(page).click();
  await expect(page.locator('.admin-note-pdf-error')).toContainText('sunucu kayıtlarını');
  await expect(feedback(page,'unknown')).toBeVisible();
  await expect(page.locator('body')).not.toContainText('/private/notmark');
  await expect(page.locator('body')).not.toContainText('internal.example.test');
  await expect(page.locator('body')).not.toContainText('/tmp/internal.pdf');
});

test('definitive rejection unlocks without ever claiming success',async({page})=>{
  const e=await setup(page,{
    post:(_route,reply,key)=>reply(receipt(key,'failed',{errorCode:'invalid_status'}),409),
  });
  await retry(page).click();
  await expect(feedback(page,'failed')).toBeVisible();
  await expect(feedback(page,'completed')).toHaveCount(0);
  await expect(retry(page)).toBeEnabled();
  expect(e.posts).toHaveLength(1);
});
