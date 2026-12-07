# PDF gönderimi ve kabul testi

Bu değişiklik PR #14'ün `da2c144` sürümünün üstündedir. Yeni tarayıcı her gönderim için UUID üretir ve `Idempotency-Key` başlığında yollar. Eski web paketi için başlıksız yükleme geçici olarak desteklenir; sunucu ona iç anahtar atar, fakat eski istemci tam deneme doğrulaması yapamaz.

- Aynı satıcı/talep için PostgreSQL işlem kilidi dosya yazılmadan alınır. Aynı anda gelen ikinci anahtar da bekleyen yazıcıyı geçemez. Birincil deneme anahtarı, aktif gönderi için koşullu benzersiz indeks ve değişmeyen nesne yolu ikinci kayıt/dosya oluşmasını önler. Reddedilen eski kayıtlar indeks dışında kalır.
- `GET /api/student/note-submissions/attempts/{requestId}/{key}` sadece oturumdaki satıcı, talep ve anahtarla eşleşen kesin sonucu verir. `unknown` yeniden yükleme izni değildir; işlem daha denetleyiciye ulaşmamış olabilir.
- Kullanıcı açıkça **Bekleyen denemeyi kapat** seçerse ayrı bir istek aynı kilit altında anahtarı kapatır veya kayıt bulunmuşsa onu döndürür. İşlem sürüyorsa sonuç yine belirsizdir. Kapanmış anahtarla sonradan ulaşan PDF reddedilir. Dosya ve başlık aynı pencere açık kaldıkça korunur.
- Dosya ve kayıt kalıcılaştıktan sonra yanıtın veya kuyruk sinyalinin kaybı kaydı geri almaz. Kuyruğa ulaşmayan kalıcı kayıtlar işçi tarafından periyodik olarak yeniden ele alınır.

## Yerel kabul

Yalnızca atılabilir PostgreSQL 16 ve sentetik veriler kullanın. Bağımlılıklar: .NET 10, Python 3, `psql`, Node.js, frontend kilitli paketleri. `tests/smoke_pilot.py` sadece 127.0.0.1'deki `notmark_regression` test veritabanına bağlanır; port varsayılanı 55432, kullanıcı `postgres`, parola `notmark-ci-local-only`.

```sh
dotnet build backend/NotMarket.Api -c Release
python3 tests/smoke_pilot.py
(cd frontend && npm ci && npx playwright install chromium webkit)
(cd frontend && npx playwright test --config=playwright.config.mjs)
NOTMARK_QA_REAL_BROWSER=1 python3 tests/smoke_pilot.py
```

Gerçek tarayıcı seçeneği 5173 boşken kullanılır. Yerel vekil, API'ye giden multipart gövdesini yarıda keser ve ayrı bir senaryoda API 202 döndürdükten sonra tarayıcıya yanıtı iletmez. Sonuçta istek başına tek kayıt ve aynı PDF baytlarının kaldığı kontrol edilir. Testler üretim bağlantı bilgisi kullanmaz.

## Staging yayın kapısı

- Üretimden ayrı frontend/API adresleri ve ayrı PostgreSQL veritabanı, özel dosya kovası, yalnız staging için yetkili dağıtım hesabı gerekli. CI/dağıtım sırları sohbet veya PR metnine eklenmemeli.
- Migration rolü tablo/indeks oluşturabilmeli; uygulama rolü yeni tabloyu okuyup yazabilmeli ve kendi özel depolama alanında nesne yazma, okuma ve silme yetkilerine sahip olmalı. Staging hesabıyla RLS ve S3 erişimi doğrulanmalı.
- Migration'dan önce `NoteSubmissions` üzerinde aktif statülerde aynı satıcı/talebe ait birden çok kayıt olup olmadığını salt okunur sorguyla sayın. Varsa migration durur; otomatik silme veya birleştirme yapılmaz. Aktif statüler: Uploaded, AiReview, ManualReview, Approved, PdfGeneration, PdfGenerating, PdfGenerationFailed.
- Aynı bölümde iki sentetik satıcı, ayrı alıcı ve asıl PDF'i kontrol etmek için inceleme yetkili test hesabı gerekli. Ödeme yapılmadan, dört ağ senaryosu staging'de yeniden çalıştırılmalı. Geri dönüş gerekirse şemayı ilk adımda düşürmeyin; deneme kayıtları tekrar güvenliğinin parçasıdır.
