# NotMark — I1–I3 Öğrenci Belgesi Gönderimi

## Kök neden
HTML native form validation prevented React submit
from running for missing or out-of-range dates and
missing files. No POST or application error appeared.

Valid synthetic PDFs returned HTTP 201 before the fix.
The original symptom was reproduced in Chromium
and WebKit.

## Changes
- Accessible inline validation and date guidance.
- Istanbul calendar boundaries.
- Synchronous submission lock.
- Preserve file and form during uncertain responses.
- GET-only reconciliation after uncertain POST.
- Distinct Pending, Approved and Rejected guidance.

## Local acceptance
- Baseline observations: 14/14.
- Real API and isolated PostgreSQL: 6/6 groups.
- Exactly one persisted record per acceptance group.
- I1-I3 Playwright regression: 24/24.
- Full browser regression: 94/94, including I1-I3.
- N2 route smoke: 2/2.
- ESLint: 0 errors, 9 existing warnings.
- TypeScript and Vite build: PASS.

## Server responses
- Valid submission: HTTP 201.
- INVALID_DOCUMENT: HTTP 400.
- PENDING_VERIFICATION: HTTP 409.

## Acceptance boundaries
- Desktop Chromium and mobile WebKit, not native Safari.
- Synthetic documents and isolated test accounts only.
- Network interruption injected before API arrival.
- Response loss tested after actual HTTP 201.
- Historical first-commit acceptance used matching records; this behavior
  is superseded by the follow-up below.
- Real API harness and diagnostic logs remain local.
- Existing backend, database rules and authorization
  were not modified.
- Existing dependency and build warnings remain outside
  this task.

Draft PR only. No merge or production deployment.

## PR #28 follow-up — conservative upload outcome
- Direct HTTP 201 with a new record ID is the only success confirmation.
- GET refreshes the verification list; names, dates, new IDs and empty
  lists cannot prove the outcome of a particular PDF upload.
- Uncertain POST: retain the file/form while mounted; GET only. A tab-local,
  account-scoped sessionStorage flag prevents a second upload after reload.
  The file is never persisted; browser reload loses the file input.
- Failed preflight (no POST) and explicit known API rejections allow retry.
  Unrecognized 4xx/5xx or transport failures remain inconclusive.
- Durable backend support needed: a per-student request/attempt ID with
  transactional idempotency and a status endpoint tied to that exact attempt
  (and preferably a server-verified document digest). This PR changes no API.
- A tab/session can end; frontend-only state cannot provide cross-tab or
  cross-session attempt correlation. An unresolved attempt may remain locked
  within the tab until session end; matching list entries are never promoted
  to success.

## Follow-up local acceptance
- Real local API + isolated PostgreSQL: 8/8 groups (4 per engine).
- Same date/program different PDF from a second tab: one stored record;
  stored hash matches the second tab's PDF, not the first tab's selection.
- Response loss after a real HTTP 201: one row, no repeat POST, GET only.
- Failed preflight: zero POST before explicit retry.
- Playwright targeted: 28/28; full regression: 98/98; N2: 2/2.
- Native Safari not tested; mobile WebKit is not Safari.
- Existing lint/dependency and bundle warnings not addressed.
- Draft PR only. No merge, deployment or closure of #20.
