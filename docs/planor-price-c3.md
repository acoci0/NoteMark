# NotMark · C3 fiyat ve kuruş testi

Kaynak: NotMark-Gorev-Analizi.pdf, sayfa 7. PR #15 üzerine bağımlı: PR #15, PR #14 üzerine kuruludur. Bu C3 dalı PR #15 dalını hedefler; formda aynı dosyanın farklı satırlarına dokunur. PR #14 ve #15 birleştirilmeden `main` tabanlı PR diye sayılmamalı.

- **Mevcut ortak uygulama:** `StudentNoteRequestsController.CalculatePrice` hem `GET /quote` hem `POST /note-requests` için kullanılır; `decimal.Round(..., 2, MidpointRounding.AwayFromZero)` var. Bu fonksiyon değiştirilmedi.
- **C3 ek kontrol:** Üç öncelik (×1, ×1.25, ×1.50) ile NoteOnly, DetailedSummary, StudyQuestions (10,15,20,25,30) toplam **21 kombinasyon** için gerçek ASP.NET test API'sinden teklif alınır ve PostgreSQL'e kaydedilen talebin fiyatıyla kuruş düzeyinde eşitliği ölçülür; beklenen sonuç Decimal ROUND_HALF_UP ile doğrulanır.
- **Görsel biçim:** Teklif kartında `minimumFractionDigits: 2`, `maximumFractionDigits: 2` — 90,00 gibi tutarlar kuruşu saklamaz. Chromium/WebKit regresyonu; fiyat sunucu tarafından hesaplandığı için müşteri POST isteğine fiyat alanı eklenmez.
- **Gerçek backend testi gereksinimi:** `tests/smoke_pilot.py` yalnızca disposable local PostgreSQL ve stub OpenAI ile koşmalı. Gerçek staging/production bağlantı dizelerine kesinlikle bağlanılmamalı. Yerel backend smoke testi eksikse C3 kabulü **beklemede** tutulur.
- **Birleştirme/canlı yayın:** kullanıcı onayına bağlı, dağıtım yapılmaz.

## Yerel test raporu
- Tarih: 2026-12-07 18:18:40 +03
- ESLint / TypeScript / Vite: PASS (var olan uyarılar logdadır)
- Desktop Chromium ve mobile WebKit: PASS (tüm bu dalın regresyon testleri)
- Backend smoke: pending (local PostgreSQL smoke not run)
- Log (repo dışında): /Users/abdussamedcoci/Desktop/NotMark/planor-price-20261207-181810-31730-tests.log
- Production/staging veri aktarımı: yapılmadı.


## 9 Aralik 2026 yeniden dogrulama

- PR #15 ile cakismasiz hizalama tamamlandi.
- Test edilen kaynak commit: 8a5f67227f5358647f0b00d7c9f63b272fe57029.
- C3 tarayici kabul testleri: 2/2 PASS.
- Desktop Chromium: PASS.
- Mobil WebKit: PASS.
- Genel Playwright regresyonu: 36/36 PASS.
- N2 Route Smoke: 2/2 PASS.
- ESLint: 0 hata, 9 mevcut uyari.
- TypeScript ve Vite build: PASS.
- Temiz kaynak snapshot backend build: PASS.
- Gercek ASP.NET API ve PostgreSQL 16: PASS.
- 21/21 fiyat kombinasyonunda teklif, create yaniti
  ve veritabani tutarliligi dogrulandi.
- Backend smoke regresyonlarinin tamami basarili.
- PostgreSQL gecici Docker container kullanildi.
- OpenAI stub ve PDF compiler fixture kullanildi.
- Tarayici testleri mock API ile ayri calistirildi.
- Yerel yinelenen .cs dosyalari Git kapsaminda degil.
- PR #18, PR #15 dalini hedeflemeye devam ediyor.
- Mevcut main hedefli CI bu stacked PR icin tetiklenmeyebilir.
- Production ve staging ortamlarina mudahele edilmedi.
