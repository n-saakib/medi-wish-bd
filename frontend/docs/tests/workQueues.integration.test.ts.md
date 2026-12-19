# `tests/workQueues.integration.test.ts`

Source: [`tests/workQueues.integration.test.ts`](../../tests/workQueues.integration.test.ts)

## Purpose

N-48-01 to 03 of Ticket 48 against the real API (Vitest `integration` project): the refusals (401 without a Bearer token, 403 for a Customer and a DeliveryPerson, 400 `INVALID_REQUEST` for any query string after authorization), the quiet-window parity of every queue count with the Orders list `totalItems` (N-48-02: baseline fingerprints, two reads and an Admin read, accepted only when nothing changed; otherwise an error prefixed `ENVIRONMENT BLOCK`), and the read-only guarantee (N-48-03: refusals and reads write nothing, with a control bracket that tells noise from a real write).

Written test-first on 2026-12-19; fails until the route exists. Not run: needs the harness API.
