import {test,expect} from '@playwright/test';
const order={id:'77777777-7777-4777-8777-777777777777',noteSubmissionId:'99999999-9999-4999-8999-999999999999',
  noteTitle:'İptal testi',status:'PendingPayment',amount:90,currency:'TRY',
  createdAt:'2026-12-07T12:00:00Z',paidAt:null,cancelledAt:null};
const cors={'access-control-allow-origin':'*','access-control-allow-methods':'GET,POST,OPTIONS',
  'access-control-allow-headers':'authorization,content-type,accept'};
async function setup(page,{cancelError=false}={}){
  const calls={post:0,get:0};
  let cancelled=false, postCancelGets=0;
  await page.addInitScript(()=>{
    localStorage.setItem('notmarket_student_token','local-only');
    localStorage.setItem('notmarket_student_profile',JSON.stringify({id:'44444444-4444-4444-8444-444444444444',
      email:'qa@example.invalid',displayName:'QA Student',role:'Student'}));
  });
  await page.route(url=>url.pathname.startsWith('/api/'),async route=>{
    const pathname=new URL(route.request().url()).pathname;
    const method=route.request().method();
    const send=(value,status=200)=>route.fulfill({status,contentType:'application/json',
      headers:cors,body:JSON.stringify(value)});
    if(method==='OPTIONS')return route.fulfill({status:204,headers:cors});
    if(pathname==='/api/orders'&&method==='GET'){
      calls.get++;
      if(!cancelled)return send([order]);
      postCancelGets++;
      if(postCancelGets===1&&!cancelError)return send({message:'service down'},503);
      return send([{...order,status:'Cancelled',cancelledAt:'2026-12-07T13:00:00Z'}]);
    }
    if(pathname.endsWith(`/orders/${order.id}/cancel`)&&method==='POST'){
      calls.post++;
      if(cancelError)return send({message:'iptal yapılamadı'},503);
      cancelled=true;
      return route.fulfill({status:204,headers:cors});
    }
    return send([]);
  });
  await page.goto('/student/purchases');
  await expect(page.getByRole('heading',{name:'İptal testi'})).toBeVisible();
  page.on('dialog',dialog=>dialog.accept());
  return calls;
}

test('K2: 204 POST + 503 GET, iptal başarılıdır; tekrar dene yalnız GET',async ({page})=>{
  const calls=await setup(page);
  await page.getByRole('button',{name:'Siparişi İptal Et'}).click();
  await expect(page.locator('.note-request-message[role="status"]')).toContainText('Sipariş iptali sunucu tarafından onaylandı');
  await expect(page.getByText('İptal gerçekleşti ancak liste güncellenemedi')).toBeVisible();
  expect(calls.post).toBe(1);
  const beforeRetryGets=calls.get;
  await page.getByRole('button',{name:'Listeyi yeniden dene'}).click();
  await expect(page.getByText('İptal gerçekleşti ancak liste güncellenemedi')).toHaveCount(0);
  await expect(page.getByText('İptal edildi')).toBeVisible();
  expect(calls.post).toBe(1);expect(calls.get).toBe(beforeRetryGets+1);
});

test('K2: POST başarısızsa iptal onayı gösterilmez',async ({page})=>{
  const calls=await setup(page,{cancelError:true});
  await page.getByRole('button',{name:'Siparişi İptal Et'}).click();
  await expect(page.getByText('iptal yapılamadı')).toBeVisible();
  await expect(page.getByText('Sipariş iptali sunucu tarafından onaylandı')).toHaveCount(0);
  expect(calls.post).toBe(1);
});

test('K2: sonraki başarısız iptal önceki başarı mesajını göstermez', async ({page}) => {
  const second = {
    ...order,
    id: '88888888-8888-4888-8888-888888888888',
    noteTitle: 'İkinci iptal testi'
  };

  let firstCancelled = false;
  let posts = 0;

  await page.addInitScript(() => {
    localStorage.setItem('notmarket_student_token', 'local-only');
    localStorage.setItem('notmarket_student_profile', JSON.stringify({
      id: '44444444-4444-4444-8444-444444444444',
      email: 'qa@example.invalid',
      displayName: 'QA Student',
      role: 'Student'
    }));
  });

  await page.route(url => url.pathname.startsWith('/api/'), async route => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();

    const send = (value, status = 200) => route.fulfill({
      status,
      headers: cors,
      contentType: 'application/json',
      body: JSON.stringify(value)
    });

    if (method === 'OPTIONS')
      return route.fulfill({status: 204, headers: cors});

    if (path === '/api/orders' && method === 'GET')
      return send([
        firstCancelled ? {...order, status: 'Cancelled'} : order,
        second
      ]);

    if (method === 'POST' && path.endsWith('/cancel')) {
      posts++;

      if (path.endsWith(`/${order.id}/cancel`)) {
        firstCancelled = true;
        return route.fulfill({status: 204, headers: cors});
      }

      return send({message: 'İkinci iptal başarısız'}, 503);
    }

    return send([]);
  });

  page.on('dialog', dialog => dialog.accept());

  await page.goto('/student/purchases');

  const firstCard = page.locator('.student-purchase-card')
    .filter({has: page.getByRole('heading', {
      name: order.noteTitle, exact: true
    })});

  const secondCard = page.locator('.student-purchase-card')
    .filter({has: page.getByRole('heading', {
      name: second.noteTitle, exact: true
    })});

  await firstCard.getByRole('button', {
    name: 'Siparişi İptal Et'
  }).click();

  await expect(firstCard.getByText('İptal edildi')).toBeVisible();

  await expect(page.getByText(
    'Sipariş iptali sunucu tarafından onaylandı'
  )).toBeVisible();

  const secondCancel = secondCard.getByRole('button', {
    name: 'Siparişi İptal Et'
  });

  await expect(secondCancel).toBeEnabled();
  await secondCancel.click();

  await expect(page.getByText(
    'İkinci iptal başarısız'
  )).toBeVisible();

  await expect(page.getByText(
    'Sipariş iptali sunucu tarafından onaylandı'
  )).toHaveCount(0);

  await expect(firstCard.getByText('İptal edildi')).toBeVisible();
  await expect(secondCard.getByText('Ödeme bekliyor')).toBeVisible();

  expect(posts).toBe(2);
});
