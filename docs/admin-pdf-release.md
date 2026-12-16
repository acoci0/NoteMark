# Yönetici PDF üretimi: API sözleşmesi ve yayın kontrolü

Bu değişiklik öğrenci gönderimi (#34) veya yönetici arayüzünü (#19) değiştirmez.
Yönetici ön yüzü yeni sözleşmeye bağlanıp birlikte test edilmeden yayın onayı verilmez.

## İstek ve durum sözleşmesi

- `POST /api/admin/notes/{submissionId}/decision`: mevcut JSON gövdesi
  (`approve`, `reviewNote`, `salePrice`). İlk **onay** için isteğe bir
  `Idempotency-Key` UUID ekleyin; sayfa yenilenince aynı anahtar ve içeriği koruyun.
  Aynı anahtar ve içerik, ilk işlemin güncel durumunu döndürür. Farklı içerik
  veya işlem türü `409 idempotency_payload_mismatch` döndürür. Anahtar kullanmayan
  eski ön yüzün onay ve ret davranışı korunur.
- `POST /api/admin/notes/{submissionId}/retry-pdf-generation`: gövde boş veya
  `{}`, önceki sürümlerle uyumlu. Aynı anahtar ile tekrar aynı işleme gider.
  Çıkan `409 active_attempt_exists` yanıtında `attemptId` reddedilen
  isteğe, `activeAttemptId` başka bir çalışan işleme aittir. Başka işlemin
  `idempotencyKey` değeri dönmez. Reddedilen istek tamamlandı sayılmaz.
- `GET /api/admin/notes/{submissionId}/pdf-generation-attempts/{key}`: verilen
  anahtarın `attemptStatus` değeri `unknown`, `queued`, `running`,
  `completed` ya da `failed`. İlk yönetici onayı kaydedildiyse
  `approvalStatus: "approved"` PDF durumundan ayrı görünür. Geçersiz not
  kimliği `404`; geçerli notta henüz görülmemiş anahtar `200/unknown`.
- `GET /api/admin/notes/{submissionId}/pdf-generation-attempts/by-id/{attemptId}`:
  Bir `activeAttemptId` değerini takip etmek için kullanılır. Yönetici yetkisi
  ve id ile ilgili notun eşleşmesi zorunludur. Bu yol bir yeniden gönderim anahtarı vermez.
- Sonuç belirsizken önce sorgulayın. Aynı içeriği ve ilk anahtarı, yalnızca
  kullanıcı yeniden iletmeyi seçtiğinde kullanın. Otomatik tekrar veya
  yeni bir anahtar üretmeyin. PDF hazır mesajı yalnızca doğru deneme
  `completed` olduğunda gösterilir.

## Depolama güvenliği ve geri dönüş

- Derlenen PDF, geçerli boyut sınırıyla tek deneme için PostgreSQL'de geçici
  olarak saklanır. Dosya depolamaya bu kopyadan ve sabit deneme yoluna yazılır.
  Sunucu durursa aynı iş ve aynı baytlar kullanılır. Yayımlanan dosya yolu
  ile tamamlanma kararı birlikte kaydedilir; geçici baytlar aynı veritabanı
  işleminde kaldırılır. Uygulama başarısız üretimde önceki PDF yolunu korur.
- Kesinti/kurtarma sırasında geçici satırlar sahipli işlem kayıtlarıdır.
  Uzun süre bekleyen yayın sayısı/boyutu ve depolama hataları izlenmelidir.
  Cache, eski PDF veya geçici satırlar topluca silinmemelidir.
- Deneme ve geçici yayın tabloları yalnızca backend içindir. RLS etkindir;
  istemci rolleri için politika veya tablo yetkisi yoktur. Yapılandırmada
  backend bağlantısının tabloya sahip olan veritabanı rolünü kullandığını
  doğrulayın; istemci rollerine PDF üretim tabloları için yetki vermeyin.
- Yükseltme öncesinde eski PDF çalışanlarını durdurun. Yeni ve eski çalışanları
  aynı kuyruğa bağlamayın. Şema eklemelidir; geri dönüşte tablo veya yeni alanları
  kaldırmayın. Önce yazı trafiğini durdurun, yeni çalışanlarla kuyruk/işletme
  durumunu boşaltın; aktif deneme veya geçici yayın satırı varken eski çalışanı
  başlatmayın. Geri dönüşte önce yeni yönetici ön yüzünü kaldırın, sonra
  boşaltılmış backend'i geri alın. Boşaltılamayan satır varsa uygulama
  ekibinden ayrı karar alın.
- Tek başına backend testi yayın onayı değildir. #19 ile gerçek API ve
  izole PostgreSQL/Supabase üzerinde hızlı tamamlanma, kayıp yanıt, sayfa
  yenileme, iki oturum, eski dosyanın korunması ve yanlış başarı senaryoları
  çalıştırılmalıdır.
