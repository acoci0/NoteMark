# NotMark · Form paketi B1/B2

Kaynak: **NotMark-Gorev-Analizi.pdf**, sayfa 6. PR tabanı: `fix/pilot-ux-d1-e1-e2-a1-c1-d3-20261207-133518`, commit `21ef6923463a6dbbb2059f2fb603f0ca019052e0`; **PR #14'e bağımlı**.

## Değişiklik
- **B1:** Tarih aralığı geçersiz/eksikken POST yapılmaz, hata aralık düğmesinin hemen altında gösterilir; düğmeye odak verilir ve `aria-describedby` ile ilişkilendirilir. Aralık tamamlanınca hata kalkar. Konu ve tek-gün yolları korunur.
- **B2:** İlk gün seçilince Türkçe uzun tarih, tek bir `role=status`/`aria-live=polite` bölgesinde gösterilir. Ay değişimi metni korur; **Yeniden seç** ilk günü temizler.

## Kanıt senaryoları
`frontend/e2e/planor-form-b1-b2.spec.mjs`:
1. Eksik aralık: butonda odak, alan altı uyarı, **0 POST**; iki gün seçildikten sonra **1 POST**.
2. İlk tarih, ay geçişi, yeniden seç ve geçerli tarih aralığı.
3. Tek gün ve konu akışı regresyonu.

Her senaryo Chromium ve WebKit'te çalışır. Ayrıca tüm PR #14 Playwright senaryoları, `npm run lint` ve `npm run build` yeniden koşulur. Gerçek öğrenci/erişilebilirlik kullanıcı testi yapılmadı; otomatik erişilebilirlik sinyalleri kontrol edildi.

**Birleştirme / canlı dağıtım: kapsam dışı, ayrıca onay gerekir.**

## Yerel doğrulama kaydı
- Tarih: 2026-12-07 18:09:56 +03
- npm run lint: PASS (uyarılar ayrıca logda)
- npm run build: PASS
- npx playwright test: PASS (mevcut PR #14 testleri + B1/B2 senaryoları, Chromium + WebKit)
- Log: /Users/abdussamedcoci/Desktop/NotMark/planor-form-20261207-180928-29971-tests.log (yerel, repo dışında)
- Gerçek staging/production PDF denemesi: **yapılmadı**.


## 8 Aralik 2026 yeniden dogrulama

- Guncel main ile cakismasiz hizalama tamamlandi.
- B1/B2 kabul testleri: 8/8 PASS.
- Desktop Chromium: 4/4 PASS.
- Mobil WebKit: 4/4 PASS.
- Klavye ile baslangic ve bitis tarihi secimi dogrulandi.
- Eksik tarih araliginda POST engellendi.
- Tarih tamamlaninca hata temizlendi.
- Konu, ders ve ek not bilgileri korundu.
- ESLint: 0 hata, 9 mevcut uyari.
- TypeScript ve Vite build: PASS.
- Genel Playwright regresyonu: PASS.
- N2 yerel route smoke: PASS.
- npm audit: 12 bildirim; ayri guvenlik incelemesi gerekli.
- Gercek ekran okuyucu kullanici testi yapilmadi.
- Testler mock API kullanir.
- GitHub Actions dogrulamasi bekliyor.
- Production deployment ve main merge yapilmadi.
