# `tests/browser/guestOrdersApi.spec.ts`

Source: [`../../../tests/browser/guestOrdersApi.spec.ts`](../../../tests/browser/guestOrdersApi.spec.ts)

Ticket 44 API specs, no page: **E2E-44-02** the guest Order search contract (exact page keys, `size` 20, items with exactly `id, trackingNumber, placedAt, recipientName, mobile, status, total`, no credential or binding key at any depth) for each filter (mobile in the forms `01711000000`, `+8801711000000`, `8801711000000` and `+880 1711-000000`, a lower-case Tracking Number, both, none) and no account Order even under the same mobile or its Tracking Number. **E2E-44-03** (API half) 22 guest Orders page 20 then 2, newest first, and a page past the end empty with the real total. **E2E-44-11** (API half) a DeliveryPerson gets `403`; a Moderator demoted by a Super Admin keeps an old token that answers `401` while a fresh sign-in gets `403`. **E2E-44-12** (API half) the bad-body matrix answers the bounded `400 INVALID_REQUEST` (unknown key, blank, non-string, over 32 characters, bad page), explicit `null` filters equal `{}`, a non-JSON type is `415` and a body over 16 KiB is a bounded `400 INVALID_REQUEST` only after authorization (anonymous `401`, Customer `403`). Each case gives its Orders a fresh unique mobile and asserts exact sets only under that mobile filter.

Tags: `@t44`, `@t44-T5` (02, 03), `@t44-T6` (11, 12), `@security` (11, 12), `@cross-25-44` (02), `@cross-08-44` (11). Written test-first on 2026-12-08: fail until the search route exists (the catch-all answers `401`).

- 2026-12-08 review fixes: see the "Deviations while writing the specs" entry in [ticket-44-e2e.md](../../ticket-44-e2e.md) and the step comments in the spec.
