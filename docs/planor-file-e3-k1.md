# NotMark · Dosya paketi E3/K1

Kaynak: **NotMark-Gorev-Analizi.pdf**, sayfa 9 ve 15. PR tabanı: `fix/pilot-ux-d1-e1-e2-a1-c1-d3-20261207-133518`, commit `21ef6923463a6dbbb2059f2fb603f0ca019052e0`; **E3, PR #14 yükleme sayfasına bağımlı**. K1 satın almalar sayfasında bağımsızdır.

## Değişiklik
- **E3:** 0 bayt dosya ve `.pdf` dışında kalan uzantılar, multipart POST'tan **önce**, dosya alanının yanında engellenir. Büyük harfli `.PDF` ve boş MIME kabul edilir; dosya içeriğini denetleyen mevcut sunucu `UploadedPdfValidator.IsValidAsync` değişmez.
- **K1:** Satın almalar ekranında indirme öncesi yanıtın `%PDF-x.y` başlangıcı ve sondaki `%%EOF` işareti kontrol edilir. Boş/HTML/JSON yanıtlar PDF adında kaydedilmez. Hata yalnız ilgili kartta ve **Tekrar dene** düğmesiyle görünür. Gerçek PDF, MIME `application/octet-stream` olsa dahi indirilir.

## Kanıt senaryoları
`frontend/e2e/planor-file-e3-k1.spec.mjs`:
1. 0 bayt ve PNG'de **0 POST**.
2. Büyük harfli PDF + boş MIME için başarılı POST.
3. `.pdf` uzantılı ama bozuk içerikte sunucudan gelen 400 uyarısının aktarılması. **Bu test mock sunucu kullanır; gerçek backend entegrasyonunu kanıtlamaz.**
4. HTML ve boş indirme yanıtında karta özgü hata, diğer siparişler etkilenmez.
5. Geçersiz yanıttan sonra aynı siparişte yeniden deneme ve MIME farklı olsa bile gerçek PDF indirme.

Her senaryo Chromium ve WebKit'te çalışır. Gerçek staging depolama, dosya açma ve PDF upload kesinti testleri **ayrı yayın kabul kriteri** olarak açık kalır.

**Birleştirme / canlı dağıtım: kapsam dışı, ayrıca onay gerekir.**

## Yerel doğrulama kaydı
- Tarih: 2026-12-07 18:10:33 +03
- npm run lint: PASS (uyarılar ayrıca logda)
- npm run build: PASS
- npx playwright test: PASS (mevcut PR #14 testleri + E3/K1 senaryoları, Chromium + WebKit)
- Log: /Users/abdussamedcoci/Desktop/NotMark/planor-file-20261207-181003-30347-tests.log (yerel, repo dışında)
- Gerçek staging/production PDF denemesi: **yapılmadı**.

## 8 Aralık entegrasyon kaydı
- Güncel main tabanı: 6b5c536d642d.
- PR #23 idempotency ve attempt reconciliation mekanizması korunmuştur.
- İlk yerel entegrasyon: 36/36 Chromium ve WebKit testi başarılı.
- Önceki staging kabulünde normal yükleme, aktarım kesintisi
  ve kayıt sonrası yanıt kaybı doğrulanmıştır.
- Yeni dalın staging kabulü henüz tamamlanmamıştır.
- K1 testi indirilen dosyanın baytlarını fixture ile karşılaştırır.
- CI kapsamı bağımlı K2 PR hedef dalını da kapsayacak şekilde genişletilmiştir.
- Production merge ve deployment kapsam dışıdır.
