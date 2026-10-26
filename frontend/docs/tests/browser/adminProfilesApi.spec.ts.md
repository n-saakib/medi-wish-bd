# `tests/browser/adminProfilesApi.spec.ts`

Source: [source](../../../tests/browser/adminProfilesApi.spec.ts).

## Purpose

E2E-13-11 (`@t13`, `@t13-T5`) pins the live frontend/backend Admin profile contract: exact page/summary/detail/address key sets and no-store, a verified Moderator's bounded 403 ACCESS_DENIED, and anonymous bounded 401 AUTHENTICATION_REQUIRED. Owner Profile and Address APIs create the fixture; real separate API sessions represent Customer, Super Admin and Moderator and are disposed in finally.

The full actor/guessed-id matrix is owned by backend AdminProfilePermissionIT rather than duplicated here. Exact key sets reject credentials, owner-only email verification, address versions, role history and unrelated feature fields. Verified on 2026-10-25 at 505299c plus working changes: E2E-13-11 passed in Chrome and Edge as part of the complete @t13-T5 rerun (16 total UI/API passes, exit 0). Log: backend/target/t13-run/t13-t5-browser-attempt2.log.

Final T8 own gate (22 passed/2 expected demo skips) and full cumulative gate (1,398 passed/8 expected demo skips) passed in Chrome/Edge on 2026-10-26, exit 0. The explicit demo also passed both projects; no ordinary case skipped.
