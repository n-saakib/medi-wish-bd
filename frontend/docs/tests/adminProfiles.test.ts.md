# `tests/adminProfiles.test.ts`

Source: [source](../../tests/adminProfiles.test.ts).

## Purpose

Public client contract tests for Admin profile search/detail. They classify all accepted search kinds, reject raw controls/separators before trimming and oversized usernames, and verify ordinary empty/space-only searches. Projection cases enforce documented keys, missing/mistyped/out-of-range fields, legacy widths, nullable data, calendar dates, unique addresses, zero to three addresses and at most one default; extra fields (old verification flags, a pending mobile, secrets, address versions) are discarded.

A controlled session-reader boundary asserts exact POST JSON and UUID GET paths, malformed-ID refusal without a request, invalid-success rejection and bounded 401/403/404 errors. No backend or internal implementation is mocked.
