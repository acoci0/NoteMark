# NotMark — J1J2 çekirdek görev paketi

**Kaynak:** NotMark-Gorev-Analizi.pdf, 7–13 Aralık 2026, J=sayfa 14; I=sayfa 13; K=sayfa 15.

## Değişiklik
PDF istek kabulü, üretim sürüyor, yeni dosya hazır, hata ve ağ belirsizliği ayrıştırıldı. Ham PDF hata içeriği artık özet ekrana basılmıyor.

## Bağımlılık
PR #14 güncel da2c144 tabanlı ayrı Draft PR; backend API /admin/notes/{id} ve retry-pdf-generation değişmiyor.

## Kabul sınırı
- Tarayıcı testleri yalnız sentetik/route-intercepted API verileri kullanır.
- Gerçek staging PDF kesintisi ve sunucudan yanıt kaybı senaryoları PR #14 yayın kriteri olarak ayrıca açıktır.
- PR için kod inceleme, lint/build, Chromium/WebKit regresyonları ve GitHub CI sonucunun ayrı ayrı kaydı gerekir.
- Merge / canlı deploy kullanıcı onayı olmadan yapılmaz.
