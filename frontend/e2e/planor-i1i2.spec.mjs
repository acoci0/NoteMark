import { test, expect } from '@playwright/test';
const items=[
  {id:'11111111-1111-4111-8111-111111111111',status:'Pending',universityName:'Bekleyen Üniversite',
    facultyName:'Fen',departmentName:'Matematik', documentIssueDate:'2026-12-01',createdAt:'2026-12-01T12:00:00Z',expiresAt:null,reviewNote:null},
  {id:'22222222-2222-4222-8222-222222222222',status:'Approved',universityName:'Onaylı Üniversite',
    facultyName:'Fen',departmentName:'Matematik', documentIssueDate:'2026-12-01',createdAt:'2026-12-01T12:00:00Z',expiresAt:null,reviewNote:null},
  {id:'33333333-3333-4333-8333-333333333333',status:'Rejected',universityName:'Reddedilen Üniversite',
    facultyName:'Fen',departmentName:'Matematik', documentIssueDate:'2026-12-01',createdAt:'2026-12-01T12:00:00Z',expiresAt:null,reviewNote:null},
];
const cors={'access-control-allow-origin':'*','access-control-allow-methods':'GET,POST,OPTIONS,DELETE',
'access-control-allow-headers':'authorization,content-type,accept'};
async function setup(page){
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.addInitScript(()=>{
    localStorage.setItem('notmarket_student_token','local-qa-only');
    localStorage.setItem('notmarket_student_profile',JSON.stringify({id:'44444444-4444-4444-8444-444444444444',
      email:'student@example.invalid',displayName:'QA öğrenci',role:'Student'}));
  });
  await page.route(url=>url.pathname.startsWith('/api/'),async route=>{
    const path=new URL(route.request().url()).pathname;
    const reply=(v,status=200)=>route.fulfill({status,contentType:'application/json',headers:cors,body:JSON.stringify(v)});
    if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
    if(path==='/api/student/verifications')return reply(items);
    if(path.includes('/analytics/active-students'))return reply({activeCount:1,windowSeconds:90});
    return reply([]);
  });
  await page.goto('/student/profile');
  await expect(page.getByRole('heading',{name:'Üniversite Doğrulamalarım'})).toBeVisible();
}

test('I1: tarih alanı düzenlenme/veriliş gününü açıklıyor; min/max korunuyor',async ({page})=>{
  await setup(page);
  await page.getByRole('button',{name:'Yeni üniversite ekle'}).click();
  const field=page.locator('input[name="notmarket-document-issue-date"]');
  await expect(field).toBeVisible();
  await expect(field).toHaveAttribute('aria-describedby','notmark-document-date-help');
  await expect(page.locator('#notmark-document-date-help')).toContainText('düzenlenme / veriliş tarihini');
  const min=await field.getAttribute('min'), max=await field.getAttribute('max');
  expect(min).toMatch(/^\d{4}-\d\d-\d\d$/);
  expect(max).toMatch(/^\d{4}-\d\d-\d\d$/);
  expect(Date.parse(max)-Date.parse(min)).toBe(30*86400000);
});

test('I2: Pending/Approved/Rejected kartları farklı sonraki adım gösterir; ret gerekçesi uydurulmaz',async ({page})=>{
  await setup(page);
  const pending=page.locator('.student-verification-card').filter({hasText:'Bekleyen Üniversite'});
  const approved=page.locator('.student-verification-card').filter({hasText:'Onaylı Üniversite'});
  const rejected=page.locator('.student-verification-card').filter({hasText:'Reddedilen Üniversite'});
  await expect(pending).toContainText('Yeniden belge göndermeniz gerekmiyor');
  await expect(approved).toContainText('Doğrulama onaylandı');
  await expect(rejected).toContainText('Karara İtiraz Et');
  await expect(rejected).not.toContainText('Ret gerekçesi');
  await rejected.getByRole('button',{name:'Karara İtiraz Et'}).click();
  await expect(page.locator('.student-complaint-dialog')).toBeVisible();
});
