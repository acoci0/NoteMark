import { test, expect } from '@playwright/test';
const url = '/api/student/verifications';
const ids = ['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333'];
const names = ['QA Üniversitesi','QA Fakültesi','QA Matematik'];
const dateInput = 'input[name="notmarket-document-issue-date"]';
const fileInput = 'input[name="notmarket-student-document"]';
const postButton = 'İncelemeye gönder';
const fixture = {name:'synthetic.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\nSynthetic browser fixture; backend validation is tested separately.\n%%EOF\n')};
const record = (status, date, id=ids[2]) => ({id,universityName:names[0],facultyName:names[1],departmentName:names[2],status,documentIssueDate:date,createdAt:'2026-12-14T00:00:00Z',reviewNote:status==='Rejected'?'QA ret gerekçesi':null,expiresAt:null});
async function setup(page, opts={}) {
  const state={posts:0,gets:0,records:opts.records||[],mode:opts.mode||'ok',failGet:false,body:''};
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.addInitScript(()=>{
    localStorage.setItem('notmarket_student_token','i13-test-only');
    localStorage.setItem('notmarket_student_profile',JSON.stringify({id:'44444444-4444-4444-8444-444444444444',email:'qa@example.invalid',displayName:'ipek ışık coci',role:'Student'}));
  });
  await page.route(u=>u.pathname.startsWith('/api/'),async route=>{
    const request=route.request(), path=new URL(request.url()).pathname;
    const reply=(data,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(data)});
    if(path===url && request.method()==='GET') {
      state.gets++;
      if(state.failGet) return route.abort('failed');
      return reply(state.records);
    }
    if(path===url && request.method()==='POST') {
      state.posts++;
      state.body=request.postData()||'';
      if(state.mode==='invalid-file') return reply({code:'INVALID_DOCUMENT',message:'PDF açılamadı. Geçerli, şifresiz bir PDF yükleyin.'},400);
      if(state.mode==='invalid-date') return reply({code:'INVALID_DOCUMENT_DATE',message:'Belge tarihi gelecekte olamaz.'},400);
      if(state.mode==='duplicate') return reply({code:'DUPLICATE_DOCUMENT',message:'Bu öğrenci belgesi daha önce sisteme yüklenmiş.'},409);
      if(state.mode==='active') return reply({code:'ACTIVE_VERIFICATION',message:'Zaten aktif bir öğrenci doğrulamanız bulunuyor.'},409);
      if(state.mode==='pending') return reply({code:'PENDING_VERIFICATION',message:'Bu program için zaten bekleyen bir doğrulamanız var.'},409);
      if(state.mode==='disconnect') return route.abort('failed');
      const date=state.body.match(/name="DocumentIssueDate"\r\n\r\n(\d{4}-\d{2}-\d{2})/)?.[1];
      if(!date) throw new Error('Missing multipart date');
      const item=record('Pending',date);
      state.records=[item,...state.records];
      if(state.mode==='lost') {state.failGet=true;return route.abort('failed');}
      if(state.mode==='slow') await new Promise(resolve=>setTimeout(resolve,600));
      return reply(item,201);
    }
    if(path==='/api/academic/universities') return reply([{id:ids[0],name:names[0]}]);
    if(path==='/api/academic/units') return reply([{id:ids[1],universityId:ids[0],name:names[1],unitType:'Faculty'}]);
    if(path==='/api/academic/programs') return reply([{id:ids[2],academicUnitId:ids[1],name:names[2]}]);
    if(path.includes('/analytics/active-students')) return reply({activeCount:1,windowSeconds:90});
    return reply([]);
  });
  await page.goto('/student/profile');
  await expect(page.getByRole('heading',{name:'Üniversite Doğrulamalarım'})).toBeVisible();
  return state;
}
async function openForm(page){
  await page.getByRole('button',{name:'Yeni Kayıt Ekle'}).click();
  for(const [field,result,query] of [['notmarket-university-search','university-search-results','QA'],['notmarket-academic-unit-search','academic-unit-search-results','QA'],['notmarket-academic-program-search','academic-program-search-results','QA']]) {
    await page.locator('#'+field).fill(query);
    await page.locator('#'+result).getByRole('option').first().click();
  }
}
async function validForm(page, boundary='max'){
  await openForm(page);
  const date=page.locator(dateInput), value=await date.getAttribute(boundary);
  await date.fill(value);
  await page.locator(fileInput).setInputFiles(fixture);
  return value;
}
async function click(page){ await page.getByRole('button',{name:postButton,exact:true}).click(); }

test('I13: native invalid form has visible field errors, no upload; Istanbul calendar bounds',async({page})=>{
  await page.clock.setFixedTime(new Date('2026-12-13T21:30:00Z'));
  const state=await setup(page);
  await openForm(page);
  const date=page.locator(dateInput), file=page.locator(fileInput);
  await expect(date).toHaveAttribute('min','2026-11-14');
  await expect(date).toHaveAttribute('max','2026-12-14');
  await expect(page.locator('#i13-date-help')).toContainText('Son 30 gün');
  await file.setInputFiles(fixture);
  await click(page);
  await expect(page.locator('#i13-date-error')).toContainText('Belge tarihini seçmelisiniz');
  await expect(date).toBeFocused();
  await date.fill('2026-11-13');await click(page);
  await expect(page.locator('#i13-date-error')).toContainText('son 30 gün');
  await date.fill('2026-12-15');await click(page);
  await expect(page.locator('#i13-date-error')).toContainText('gelecekte olamaz');
  await date.fill('2026-12-14');await file.setInputFiles([]);await click(page);
  await expect(page.locator('#i13-file-error')).toContainText('PDF dosyasını seçmelisiniz');
  await file.setInputFiles({name:'wrong.txt',mimeType:'text/plain',buffer:Buffer.from('QA')});await click(page);
  await expect(page.locator('#i13-file-error')).toContainText('PDF formatında');
  expect(state.posts).toBe(0);
  expect(state.records).toHaveLength(0);
});
for(const boundary of ['min','max']) test(`I13: ${boundary} date, explicit upload, double click, confirmed record and reload`,async({page})=>{
  const state=await setup(page,{mode:'slow'});
  await validForm(page,boundary);
  expect(state.posts).toBe(0);
  await page.getByRole('button',{name:postButton,exact:true}).evaluate(el=>{el.click();el.click();});
  await expect(page.getByRole('button',{name:'Gönderiliyor…',exact:true})).toBeDisabled();
  await expect(page.getByText('Öğrenci belgeniz incelemeye gönderildi.',{exact:true})).toBeVisible();
  expect(state.posts).toBe(1);expect(state.records).toHaveLength(1);
  await page.reload();
  await expect(page.locator('.student-verification-card')).toHaveCount(1);
  await expect(page.locator('.student-verification-card')).toContainText('İncelemede');
});
for(const [mode,selector,message] of [['invalid-file','#i13-file-error','PDF açılamadı'],['invalid-date','#i13-date-error','gelecekte olamaz'],['pending','#i13-submission-error','bekleyen'],['duplicate','#i13-submission-error','daha önce'],['active','#i13-submission-error','aktif']]) test(`I13: server rejection ${mode}`,async({page})=>{
  const state=await setup(page,{mode});
  const date=await validForm(page);
  await click(page);
  await expect(page.locator(selector)).toContainText(message);
  await expect(page.locator(dateInput)).toHaveValue(date);
  expect(await page.locator(fileInput).evaluate(el=>el.files[0]?.name)).toBe(fixture.name);
  expect(state.posts).toBe(1);expect(state.records).toHaveLength(0);
});
test('I13: interrupted upload retains file; unresolved result allows GET only',async({page})=>{
  const state=await setup(page,{mode:'disconnect'});
  const date=await validForm(page);
  await click(page);
  const check=page.getByRole('button',{name:'Durumu tekrar kontrol et'});
  await expect(check).toBeEnabled();
  await expect(page.locator('#i13-submission-error')).toContainText('henüz doğrulanamadı');
  expect(await page.locator(fileInput).evaluate(el=>el.files[0]?.name)).toBe(fixture.name);
  await expect(page.locator(dateInput)).toHaveValue(date);
  const gets=state.gets;
  await check.click();await expect(check).toBeEnabled();
  expect(state.gets).toBeGreaterThan(gets);expect(state.posts).toBe(1);expect(state.records).toHaveLength(0);
});
test('I13: preflight network failure emits no POST and permits explicit retry',async({page})=>{
  const state=await setup(page);
  await validForm(page);state.failGet=true;
  await click(page);
  await expect(page.locator('#i13-submission-error')).toContainText('Belgeniz gönderilmedi');
  expect(state.posts).toBe(0);
  state.failGet=false;await click(page);
  await expect(page.getByText('Öğrenci belgeniz incelemeye gönderildi.',{exact:true})).toBeVisible();
  expect(state.posts).toBe(1);
});
test('I13: committed response lost, first GET fails, status-only recovery and reload',async({page})=>{
  const state=await setup(page,{mode:'lost'});
  const date=await validForm(page);
  await click(page);
  const check=page.getByRole('button',{name:'Durumu tekrar kontrol et'});
  await expect(check).toBeEnabled();
  expect(await page.locator(fileInput).evaluate(el=>el.files[0]?.name)).toBe(fixture.name);
  await expect(page.locator(dateInput)).toHaveValue(date);
  expect(state.posts).toBe(1);expect(state.records).toHaveLength(1);
  state.failGet=false;
  await check.click();
  await expect(check).toBeEnabled();
  await expect(page.locator('#i13-submission-error')).toContainText('henüz doğrulanamadı');
  await expect(page.locator('.notmark-profile-notice--success')).toHaveCount(0);
  expect(await page.locator(fileInput).evaluate(el=>el.files[0]?.name)).toBe(fixture.name);
  await expect(page.locator(dateInput)).toHaveValue(date);
  await expect(page.locator('.student-verification-card')).toContainText('İncelemede');
  expect(state.posts).toBe(1);expect(state.records).toHaveLength(1);
  await page.reload();await expect(page.locator('.student-verification-card')).toContainText('İncelemede');
  await expect(check).toBeEnabled();
  await expect(page.getByRole('button',{name:'Yeni Kayıt Ekle'})).toBeDisabled();
  await check.click();await expect(check).toBeEnabled();expect(state.posts).toBe(1);
});
test('I13: pending approved rejected cards show distinct guidance after reload',async({page})=>{
  const records=[record('Pending','2026-12-01',ids[0]),record('Approved','2026-12-01',ids[1]),record('Rejected','2026-12-01',ids[2])];
  await setup(page,{records});await page.reload();
  const cards=page.locator('.student-verification-card');
  await expect(cards).toHaveCount(3);
  if (page.viewportSize().width <= 650) {
    for (const [index,label] of ['İncelemede','Doğrulandı','Reddedildi'].entries()) {
      const card = cards.nth(index);
      const toggle = card.getByRole('button',{name:new RegExp(label)});
      const description = page.locator('.verification-bubble');
      await toggle.click();
      await expect(description).toBeVisible();
      await expect(description.locator('svg')).toHaveCount(0);
      await expect(description).toHaveCSS('text-align','center');
      await expect(description).toHaveText([
        'Belgeniz Kontrol Ediliyor', 'Doğrulanmış Belge', 'Reddedilmiş Belge'
      ][index]);
      await toggle.click();
      await expect(description).toBeHidden();
    }
  }
  await expect(cards.nth(0)).toContainText('Yeniden belge göndermeniz gerekmiyor');
  await expect(cards.nth(1)).toContainText('Doğrulama onaylandı');
  await expect(cards.nth(2)).toContainText('QA ret gerekçesi');
  await expect(cards.nth(2).getByRole('button',{name:'Karara İtiraz Et'})).toBeVisible();
});

// The record has the same metadata, but comes from another upload. GET cannot
// distinguish this case from a committed POST whose response was lost.
test('I13: same-date different-tab record never proves this PDF was sent',async({page})=>{
  const state=await setup(page,{mode:'disconnect'});
  const date=await validForm(page);
  await click(page);
  const check=page.getByRole('button',{name:'Durumu tekrar kontrol et'});
  await expect(check).toBeEnabled();
  state.records=[record('Pending',date,'55555555-5555-4555-8555-555555555555')];
  const gets=state.gets;
  await check.click();await expect(check).toBeEnabled();
  await expect(page.locator('.student-verification-card')).toContainText('İncelemede');
  await expect(page.locator('#i13-submission-error')).toContainText('henüz doğrulanamadı');
  await expect(page.locator('.notmark-profile-notice--success')).toHaveCount(0);
  await expect(page.locator(dateInput)).toHaveValue(date);
  await expect(page.locator('#notmarket-academic-program-search')).toContainText(names[2]);
  expect(await page.locator(fileInput).evaluate(el=>el.files[0]?.name)).toBe(fixture.name);
  await expect(page.getByRole('button',{name:postButton,exact:true})).toHaveCount(0);
  expect(state.posts).toBe(1);expect(state.gets).toBeGreaterThan(gets);
  await page.reload();await expect(check).toBeEnabled();
  await expect(page.locator('.student-verification-card')).toContainText('İncelemede');
  expect(state.posts).toBe(1);
});
test('I13: definite rejection permits corrected explicit retry',async({page})=>{
  const state=await setup(page,{mode:'invalid-file'});
  await validForm(page);await click(page);
  await expect(page.locator('#i13-file-error')).toContainText('PDF açılamadı');
  expect(state.posts).toBe(1);expect(state.records).toHaveLength(0);
  state.mode='ok';await page.locator(fileInput).setInputFiles({...fixture,name:'corrected.pdf'});
  await click(page);
  await expect(page.getByText('Öğrenci belgeniz incelemeye gönderildi.',{exact:true})).toBeVisible();
  expect(state.posts).toBe(2);expect(state.records).toHaveLength(1);
});

test('I13: clear academic selections, reset dependent IDs and select again', async ({page}) => {
  const state = await setup(page);
  await openForm(page);
  const form = page.locator('form.student-verification-form');
  await expect(page.locator('.student-profile-header h1')).toHaveText('Hoş Geldiniz');
  await expect(form.locator('h3')).toHaveText('Yeni Öğrencilik Kaydı');
  await expect(form.locator('.registration-help')).toHaveCount(5);
  await expect(page.locator('.student-section-heading p')).toHaveCount(0);
  const fields = form.locator('[role=combobox]');
  const hidden = form.locator('input[type=hidden]');
  const labels = ['Üniversite', 'Fakülte', 'Bölüm'];
  for (const index of [2, 1, 0]) {
    const field = fields.nth(index);
    await form.getByRole('button', {name: labels[index] + ' seçimini temizle'}).click();
    await expect(field).toBeFocused();
    for (let i = 0; i < 3; i++) {
      await expect(fields.nth(i)).toHaveText(i < index ? names[i] : '');
      await expect(hidden.nth(i)).toHaveValue(i < index ? ids[i] : '');
      if (i > index) await expect(fields.nth(i)).toHaveAttribute('aria-disabled','true');
    }
    for (let i = index; i < 3; i++) {
      await fields.nth(i).fill('QA');
      await form.getByRole('option').first().click();
      await expect(hidden.nth(i)).toHaveValue(ids[i]);
    }
  }
  for (const index of [2, 1, 0]) {
    const field = fields.nth(index);
    await field.focus();
    await field.press('End');
    await field.press('Backspace');
    await expect(field).toHaveText(names[index].slice(0,-1));
    await field.press('ControlOrMeta+a');
    await field.press('Backspace');
    await expect(field).toBeEmpty();
    await expect(hidden.nth(index)).toHaveValue('');
    await field.fill('A');
    await field.press('End');
    await field.press('Backspace');
    await expect(field).toHaveJSProperty('childElementCount', 0);
    await expect(field).toHaveText('');
  }
  expect(state.posts).toBe(0);
});

test('Student finance heading and submission badges', async ({page}) => {
  await setup(page);
  await page.route('**/api/student/earnings**', route => route.fulfill({ json: {
    totalSales: 0, totalPurchases: 0, salesIncome: 0, purchaseExpense: 0,
    netProfit: 0, pendingRevenue: 0, currency: 'TRY', timeline: [], recentSales: []
  }}));
  await page.goto('/student/earnings');
  await expect(page.getByRole('heading', {name:'Finansal Panel'})).toBeVisible();
  await expect(page.getByText('Genel Özet')).toHaveCount(0);
  await page.route('**/api/student/note-submissions**', route => route.fulfill({ json:
    ['Approved','PdfGenerationFailed'].map((status,i) => ({
      id: ids[i], requestId: ids[2], status, title:'Analiz', courseName:'Analiz',
      universityName:names[0], departmentName:names[2], pdfGenerationAttemptCount:1,
      createdAt:'2026-12-15T12:00:00Z'
    }))
  }));
  for (const theme of ['dark','light']) {
    await page.evaluate(theme => localStorage.setItem('notmark_student_appearance_v1',
      JSON.stringify({theme,accent:'blue',motion:'off'})),theme);
    await page.goto('/student/note-submissions');
    const approved = page.locator('.note-submission-status[data-status="Approved"]');
    const failed = page.locator('.note-submission-status[data-status="PdfGenerationFailed"]');
    await expect(approved).toHaveText('Onaylandı');
    await expect(failed).toHaveText('PDF üretilemedi');
    await expect(approved).toHaveCSS('color',theme === 'dark' ? 'rgb(152, 255, 195)' : 'rgb(7, 85, 49)');
    await expect(failed).toHaveCSS('color',theme === 'dark' ? 'rgb(255, 173, 177)' : 'rgb(153, 27, 40)');
  }
});

test('I13: retain all three academic choices when focus leaves before a tap', async ({page, isMobile}) => {
  await setup(page);
  await page.setViewportSize({width: 390, height: 844});
  await page.getByRole('button',{name:'Yeni Kayıt Ekle'}).click();
  const form = page.locator('form.student-verification-form');
  const heading = form.locator('h3');
  await expect(heading).toBeVisible();
  const checkFrames = async () => {
    const styles = await form.locator('.university-autocomplete__control, input[type=date], input[type=file]')
      .evaluateAll(nodes => nodes.map(el => {
        const css = getComputedStyle(el);
        return [css.borderTop, css.boxShadow, css.opacity];
      }));
    expect(styles).toHaveLength(5);
    expect(styles[0][1]).not.toBe('none');
    expect(styles[0][2]).toBe('1');
    for (const style of styles) expect(style).toEqual(styles[0]);
  };
  await checkFrames();
  const fields = form.getByRole('combobox');
  for (let i = 0; i < 3; i++) {
    const field = fields.nth(i);
    await field.fill('QA');
    const option = form.getByRole('option', {name:names[i], exact:true});
    await expect(option).toBeVisible();
    await field.blur();
    // Simulate the mobile keyboard closing before dispatch of a touch click.
    await page.waitForTimeout(250);
    if (isMobile) await option.tap();
    else await option.click();
    await expect(field).toHaveText(names[i]);
    await expect(form.getByRole('listbox')).toHaveCount(0);
    await expect(form.locator('input[type=hidden]').nth(i)).toHaveValue(ids[i]);
  }
  const date = form.locator(dateInput);
  await checkFrames();
  await date.fill(await date.getAttribute('max'));
  await expect(date).toHaveCSS('align-items','center');
  await expect(date).toHaveCSS('padding-top','0px');
  await expect(date).toHaveCSS('padding-bottom','0px');
  const clears = form.locator('.university-selected-indicator');
  await expect(clears).toHaveText(['', '', '']);
  const inset = await date.evaluate(el => getComputedStyle(el).paddingLeft);
  for (let i = 0; i < 3; i++) {
    await expect(fields.nth(i)).toHaveCSS('padding-left', inset);
    const editor = await fields.nth(i).boundingBox();
    const clear = await clears.nth(i).boundingBox();
    expect(editor.x + editor.width).toBeLessThanOrEqual(clear.x + 1);
  }
  const frame = await date.boundingBox();
  const reference = await form.locator('.university-autocomplete__control').first().boundingBox();
  for (const key of ['x','width','height']) expect(Math.abs(frame[key]-reference[key])).toBeLessThanOrEqual(1);
  for (let i = 0; i < 3; i++) await expect(fields.nth(i)).toHaveText(names[i]);
});
