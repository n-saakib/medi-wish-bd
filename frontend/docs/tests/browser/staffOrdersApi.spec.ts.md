# `tests/browser/staffOrdersApi.spec.ts`

Source: [`../../../tests/browser/staffOrdersApi.spec.ts`](../../../tests/browser/staffOrdersApi.spec.ts)

Ticket 34 T5 API specs against the real jar and PostgreSQL.

- **E2E-34-04** (`@security`): exact queue and detail projections; the Admin and Moderator details are equal and hold no profile value of the Customer; bad queries answer `400` without echoing the input, a page past the end `200` with no items; an unknown, upper-case or malformed id answers the same `404 NOT_FOUND` on detail and confirm; malformed confirm bodies (empty, `{}`, `null`, an array, bad JSON, a string, negative or fractional version, `null` version, an extra key, `{"version":0}` padded with whitespace past the 16 KiB body limit) answer `400 INVALID_REQUEST`, `text/plain` and form bodies `415`; the Order is unchanged; table fingerprints are unchanged across the reads.
- **E2E-34-06** (`@cross-26-34`, Chrome only, skipped on Edge as API-only): a confirmation of Customer K's account Order (with email) adds one `ORDER_CONFIRMED` event with one `EMAIL` delivery and one capture to K; a Customer without an email adds no event and no message; K's notification status read answers `403 ACCESS_DENIED`.

Tags: `@t34`, `@t34-T5`. Written test-first on 2026-12-08: fails at its first positive control, the queue route answers `404`.
