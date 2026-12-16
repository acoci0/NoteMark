# NotMark — Yönetici PDF işlem kabulü (J1–J2)

Bu ön yüz paketi (#19) öğrenci PDF akışını değiştirmez. Sunucu sözleşmesi için
ayrı yönetici backend paketi #35 ve onun `docs/admin-pdf-release.md` dosyası geçerlidir.

## Davranış
- İlk onay ve yeniden üretim, gönderimden önce yönetici/not kapsamında
  saklanan bir işlem anahtarı kullanır. Uygun sunucu desteği doğrulanmadan
  yazma isteği gönderilmez.
- Kaybolan yanıt otomatik tekrar yaratmaz. Durum okunur; sunucu açıkça
  güvenli tekrarı destekliyorsa kullanıcı aynı anahtar ve içerikle devam
  edebilir. Sayfa yenilemesi anahtarı değiştirmez.
- Onay ve PDF üretimi ayrı gösterilir. Yalnızca eşleşen denemenin tamamlanması
  yeni PDF olarak sunulur; eski belgenin varlığı kanıt sayılmaz.
- Başka bir üretimle çakışma, ikinci üretim başlatmadan salt okunur aktif
  deneme kimliğiyle izlenir. Başka işlemin anahtarı kullanılmaz. Önceki PDF
  erişimi başarısız yeniden üretimde ayrı kalır; ham hata metni gösterilmez.

## Kabul ve yayın sırası
- `npm run lint`, `npm run build` ve Playwright Chromium/WebKit regresyonları.
- Sentetik #35 API/PostgreSQL ortamında iki tarayıcıda ayrı veri setleri kullanarak
  `frontend/scripts/acceptance_admin_pdf.mjs` ile birleşik kabul. Bu betik
  yalnızca 127.0.0.1 üzerindeki QA API'sini ve geçici sentetik yönetici hesabını
  kabul eder. Canlı uç nokta, gerçek kayıtlar veya production anahtarları
  kullanılmaz.
- Önce #35 backend, şema ve işçi geçiş/geri dönüş planı doğrulanarak yayımlanır.
  Yeni sözleşme doğrulanmadan #19 canlıya verilmez. Yayın ayrı onay kapsamındadır.
