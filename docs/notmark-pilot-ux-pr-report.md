# NotMark Pilot — D1 / E1+E2 / A1 / C1+G1+G2 / D3

**Target branch:** `main` · **Production deployment:** excluded; requires separate approval.

## Before (source inspection on 2026-12-07)

- **O1 / buyer:** `StudentNoteRequestPage` showed publication success but no link to the created request ID; double-submit guard was only `submitting` state.
- **O1 / seller:** marketplace GET errors used the same state as upload errors and the empty result branch was shown following failures. The number was labeled as generic `talep` although the API caps results at 100.
- **O1 / disrupted PDF:** submission errors rendered outside the upload modal; a backdrop click discarded title and File. Successful upload already cleared draft correctly.
- **C1/G1/G2:** server already computes Normal=14 days, Urgent=7 days, Priority=3 days; `SpotlightUntil` equals the actual deadline for Priority. Preserve those calculations.
- **A3:** date picker is rendered in the popover top layer and is positioned outside document flow; closing by click-away/blur did not explicitly restore trigger focus.

## After — proposed behavior (verify with browser suites)

- D1: differentiated network error with Retry, filtered empty with Clear Filters, and truly empty unfiltered board.
- E1/E2: upload failures next to file input; retries reuse in-memory File and title; accidental backdrop clicks do not discard; deliberate Cancel discards; account/request switches clear draft; successful submission clears draft.
- A1: successful request has a real-ID link and a distinct New Request action; a synchronous ref prevents double-submits; failure retains fields.
- C1/G1/G2: visibility copy, 14 days/7 days/72 hours, server-returned expiry date **and time**, pause explanation; no changes to pricing or expiry calculation.
- D3: `Gösterilen talep` count; no local-only search feature.
- N2: post-deploy HTTP 200 checks plus JS/CSS asset fetch and SPA-route script marker checks; a separate headless Chromium smoke additionally confirms the expected page **or login UI** actually renders and checks the assets.

## Verification protocol

- No real participants or personal credentials used. O1 results are to be labeled **işlevsel test**, never measured user-completion rates.
- Browser tests use fictional accounts and intercepted API responses; no production writes.
- Run `npm run lint`, `npm run build`, `npx playwright test --config=playwright.config.mjs` in `frontend/` (the runner needs `@playwright/test` and Chromium/WebKit installed).
- D1: failed GET -> Retry preserving selected filter -> successful response; empty GET with/without filter.
- E1/E2: failed multipart -> retry with identical title and file, accidental backdrop click, intentional Cancel, account/request switch.
- A1: delayed 201 with repeated submit -> exactly one POST; 503 preserves form then retry; success link resolves to requested ID.
- A3: desktop Chromium + mobile WebKit date range popover height/offset, preserved date range, Escape/focus restoration.
- G2: after 49 hours a Priority card remains highlighted; after 72 hours it is removed.

## Deployment and risk

- Do **not** dispatch the production frontend workflow or merge the PR without separate approval.
- **Open:** participant observation is not provided (0 participants, no task completion percentages). API-mocked browser tests do not replace staging tests with real DB/storage and network interruptions.
- **Open:** async multipart submission can have an uncertain final server state if the connection drops after persistence; server-side idempotency would be a separate feature.

## Gercek test calistirma sonucu

- Desktop Chromium + mobil WebKit: 20 Playwright senaryosu **gecti** (yerel, mocked API; katilimci testi degil).
- Frontend lint: **0 hata** (mevcut uyari sayisi build ciktisinda).
- Vite/TypeScript production build: **gecti**.
- Sahte API interceptor'u yalnizca `/api/` yoluna sinirlandirildi; Vite `/src/api/` modulleri engellenmez.
- Production / staging gercek sunucu testleri: **calistirilmadi**. Canli deploy ve merge: **yapilmadi**.

## V4 dogrulama sonucu (2026-12-07)

- Playwright: 10 senaryo x 2 tarayici = **20/20 gecti** (desktop Chromium + mobil WebKit). Mock API kullanildi; gercek kullanici/pilot katilimci testi yapilmadi.
- ESLint: **0 hata, 9 uyari**. Uyarilar mevcut, kapsam disi dosyalarda.
- TypeScript `tsc -b`: **gecti**.
- Vite production build: **gecti**. Buyuk JS/CSS chunk uyarisina bakilabilir.
- Yerel eski Git nesne deposunda pack dosyasi okuma hatasi goruldu. Bu nedenle sadece test edilmis 14 dosya, GitHub `main` dalinin birebir ayni SHA'sindan olusturulan temiz bir klona aktarıldi. Eski calisma klasorune dokunulmadi.
- Bu transferden sonra yeni klonda browser suite ve build yeniden calistirilmadi; ilgili 14 dosya birebir kopya olarak dogrulandi.
- Production ve gercek backend uzerinde test yapilmadi. Merge / deploy icin ayri onay gerekir.

## N2 follow-up — reproducible Chromium smoke

- Browser script moved using Git from `scripts/postdeploy_ui_smoke.mjs` to `frontend/scripts/postdeploy_ui_smoke.mjs` to resolve `@playwright/test` from `frontend/node_modules`.
- `@playwright/test` is now a pinned devDependency in frontend's package-lock; `npm ci` and `require.resolve('@playwright/test')` verify clean installation. No workflow uses `npm install --no-save`.
- The **exact local predeploy command** is `cd frontend && npm run smoke:routes -- --local` in both the pilot CI and the production workflow's predeploy stage. It launches headless Chromium against the built Vite preview.
- Local smoke uses synthetic auth and intercepted API only: asserts actual `Not İste` and `Talep Panosu` headings, a form input/board card, and nonempty JS/CSS with valid MIME; it never writes to production.
- Postdeploy command is `cd frontend && npm run smoke:routes -- https://ashy-ocean-0d3e11303.3.azurestaticapps.net`. Protected routes are either confirmed as the target screens, or verified through the student login **gate** (reported separately; not proof of authenticated screen in production).
- Real staging PDF upload with link loss / response loss and retry stays a **separate, open acceptance criterion**. No deploy, merge, or production test upload is part of this change.
