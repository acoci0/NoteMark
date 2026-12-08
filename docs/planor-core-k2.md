# NotMark — K2 çekirdek görev paketi

**Kaynak:** NotMark-Gorev-Analizi.pdf, 7–13 Aralık 2026, J=sayfa 14; I=sayfa 13; K=sayfa 15.

## Değişiklik
İptal POST başarılı fakat GET 503 ise başarı ile yenileme hatası ayrı görünür; yeniden dene yalnız GET çağırır. POST 503 başarı göstermez.

## Bağımlılık
PR #16/E3+K1 üzerine kurulu bağımsız Draft PR; PR #16 -> PR #14 bağımlılığı açık.

## Kabul sınırı
- Tarayıcı testleri yalnız sentetik/route-intercepted API verileri kullanır.
- Gerçek staging PDF kesintisi ve sunucudan yanıt kaybı senaryoları PR #14 yayın kriteri olarak ayrıca açıktır.
- PR için kod inceleme, lint/build, Chromium/WebKit regresyonları ve GitHub CI sonucunun ayrı ayrı kaydı gerekir.
- Merge / canlı deploy kullanıcı onayı olmadan yapılmaz.

## 8 Aralık güncel entegrasyon

- PR #16 güncel tabanı: a9de56f69ed8.
- Başarılı POST ve başarısız GET ayrımı korunmuştur.
- Liste yenileme tekrarı yalnızca GET çağırır.
- Önceki başarılı iptal mesajı yeni işlemde temizlenir.
- Eşzamanlı iptal ve yenileme işlemleri engellenir.
- Sunucu tarafından dönülmeyen iptal tarihi üretilmez.
- İlk yerel doğrulama: 40/40 test başarılı.
- Gerçek staging kabulü ve nihai CI ayrıca doğrulanacaktır.
- Main merge ve production deployment kapsam dışıdır.
