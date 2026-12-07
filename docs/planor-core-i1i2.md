# NotMark — I1I2 çekirdek görev paketi

**Kaynak:** NotMark-Gorev-Analizi.pdf, 7–13 Aralık 2026, J=sayfa 14; I=sayfa 13; K=sayfa 15.

## Değişiklik
Belge düzenlenme/veriliş tarihi alan yanında erişilebilir ipucu; bekleyen/onaylı/reddedilen kartlarda yalnız geçerli sonraki adım.

## Bağımlılık
30 günlük min/max ve backend kabul/ret davranışına dokunulmadı. Üç gerçek gönüllüyle yardımsız tarih bulma deneyi ayrıca bekliyor.

## Kabul sınırı
- Tarayıcı testleri yalnız sentetik/route-intercepted API verileri kullanır.
- Gerçek staging PDF kesintisi ve sunucudan yanıt kaybı senaryoları PR #14 yayın kriteri olarak ayrıca açıktır.
- PR için kod inceleme, lint/build, Chromium/WebKit regresyonları ve GitHub CI sonucunun ayrı ayrı kaydı gerekir.
- Merge / canlı deploy kullanıcı onayı olmadan yapılmaz.
