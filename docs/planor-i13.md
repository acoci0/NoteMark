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
- Recovery uses new matching records; GET does not
  expose document hashes or canonical IDs.
- Real API harness and diagnostic logs remain local.
- Existing backend, database rules and authorization
  were not modified.
- Existing dependency and build warnings remain outside
  this task.

Draft PR only. No merge or production deployment.
