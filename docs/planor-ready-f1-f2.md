# NotMark · F1/F2 hazır not ve önizleme

Kaynak: NotMark-Gorev-Analizi.pdf, sayfa 10. Bağımlılık: PR #14 `21ef6923463a6dbbb2059f2fb603f0ca019052e0`; kod `StudentRequestProgress.tsx` PR #14 tarafından değiştirilmedi. Yeni Draft PR PR #14 dalını hedefler.

- **F1:** 429 (yoğunluk), 503 (servis ulaşılamıyor), 403/404 (erişim/varlık ifşa etmeyen metin), 422 tek sayfa (tam içerik veya retry sunulmaz) ayrıştırılır. Önizleme ancak PDF MIME ile başarı döndüğünde görünür.
- **F2:** Başarısız hazır-not isteği ardından yeniden deneme başlarken eski hata ve veri silinir; yeni başarılı listenin kartları görünür, boş cevap doğru boş durumu gösterir. Önceki talebe ait gecikmiş isteği AbortController iptal eder.
- **Test:** Chromium/WebKit'te 429, 503, 403, 404, tek sayfa 422, başarısız->başarılı, başarısız->boş ve talep değişimi. PR #14'ün 10 regresyonu her iki tarayıcıda da çalıştırılır. Staging testi değildir.
- **Birleştirme/canlı yayın:** kullanıcı onayına bağlı; betik hiçbir deployment yapmaz.

## Yerel test raporu
- Tarih: 2026-12-07 18:18:04 +03
- ESLint / TypeScript / Vite: PASS (var olan uyarılar logdadır)
- Desktop Chromium ve mobile WebKit: PASS (tüm bu dalın regresyon testleri)
- Backend smoke: not applicable
- Log (repo dışında): /Users/abdussamedcoci/Desktop/NotMark/planor-ready-20261207-181724-31338-tests.log
- Production/staging veri aktarımı: yapılmadı.
