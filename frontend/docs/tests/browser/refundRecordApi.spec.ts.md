# `tests/browser/refundRecordApi.spec.ts`

Source: [`../../../tests/browser/refundRecordApi.spec.ts`](../../../tests/browser/refundRecordApi.spec.ts)

Ticket 36 API-36-01 to 03 (Playwright API, chrome project only) ([`ticket-36-e2e.md`](../../ticket-36-e2e.md), recorded at T8). Helpers: [`refundSupport.ts`](refundSupport.ts.md).

Tags: `@t36`, `@t36-T5`, plus `@security` per case.

- **API-36-01.** The record contract: M approves and records on an account Order (cycle one), then a second cycle with a short record and a note; the staff and customer `payment` keys and figures are exact, answers are `no-store`, the version moves once per record, the Refund row and the `REFUND_COMPLETED` notices are as stated, and reads change no table.
- **API-36-02.** A guest Order is approved and recorded; a record sent with the guest cookie and CSRF pair is `401` and writes nothing; no answer holds the guest password.
- **API-36-03.** Refusals: a table of bad bodies (amount above the approval, zero, exponent, a short record without a note, a date before the collection or after today, a date with a time, a blank, over-long or multi-line reference, an over-long note, a missing or extra key, a JSON array) is `400`; malformed JSON `400`; `text/plain` `415`; Customer and DeliveryPerson `403`; no or a bad token `401`; an unknown id `404`; the tab `403`/`401`; nothing changed; the positive control records (`200`); a stale version and a replay are `409`.

Each test reads Asia/Dhaka today with `dhakaDay()` (which refuses a start within five minutes of Dhaka midnight) and calls `assertSameDay()` last in its `finally`, so a crossing during the run fails as "crossed Asia/Dhaka midnight; rerun" (an environment block) instead of a stale-date assertion. The [`ticket-36-e2e.md`](../../ticket-36-e2e.md) link resolves once T8 records it.

Written test-first on 2026-12-14; not yet run against a server (the feature does not exist yet).
