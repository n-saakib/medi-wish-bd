# `tests/adminProfiles.integration.test.ts`

Source: [source](../../tests/adminProfiles.integration.test.ts).

## Purpose

Real-backend client integration through `MEDI_WISH_API_URL`. Raw anonymous POST profile-search and GET UUID-profile calls must return correlated bounded `{code,message,requestId}` 401 envelopes and `no-store`. A fresh registered Customer signs in through the real session client; `searchProfiles` and `loadProfile` must both reject with ACCESS_DENIED/403. Like the existing Node client integration tests, this harness leaves session cleanup to the task-owned schema teardown. Node fetch has no browser cookie jar, so browser-cookie/CSRF logout is not invoked.

This harness cannot provision verified Admins. Exact Admin success key sets belong to E2E-13-11 and the UI journeys rather than a fake integration session. The root-run T5 live client integration gate passed on 2026-10-25 at 505299c plus working changes: 16 tests across 10 files, including these two Ticket 13 cases, exit 0. The task-owned API/schema was stopped and removed by its runner.

Final 2026-10-26 real-client gate passed all 16 integration tests across 10 files, including these two cases, with health probe up/up and exit 0. The task-owned 8013 API and its role/schema were cleaned in finally.
