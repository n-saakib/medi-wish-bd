# `tests/browser/notificationFailuresApi.spec.ts`

Source: [`../../../tests/browser/notificationFailuresApi.spec.ts`](../../../tests/browser/notificationFailuresApi.spec.ts)

API-52-01–04, Chrome only: exact projections, denied paths, no mutation and no payload (`PUT`, `POST`, `PATCH`, `DELETE` and replay-shaped paths refused), and the Bearer-only follow-up (the owning Customer refused `403` on their own open Order, who and when kept once, repeat is a no-op, bad bodies `400`, non-JSON `415`). Written test-first on 2026-12-10 (Ticket 52). Tags: `@t52` plus `@t52-T5` to `@t52-T8`.

Amended after Ticket 41 (2026-12-10): API-52-01 and 04 assert `occurrence` (1) and post triples; the invalid bodies add a missing, zero and string `occurrence`. New **API-52-05** (`@security`, `@cross-41-52`) on a guest Order: 201 distinct valid triples → `400` with nothing written; 200 → `200` within 16 KiB (size recorded as an annotation), the open one acknowledged and no absent triple creating an item; a valid body whitespace-padded to 17 KiB → `400 INVALID_REQUEST`.
