# `tests/cancellation.integration.test.ts`

Source: [`../../tests/cancellation.integration.test.ts`](../../tests/cancellation.integration.test.ts)

## Purpose and behavior

The Customer's cancel, the staff cancellation request and the cutoff setting through the real clients against the packaged jar. Every case needs the [test API](browser/testApi.ts.md) harness (skipped without `MEDI_WISH_TEST_SCHEMA`) and has a 120-second limit.

- `N-38-01` (owner): another Customer's cancel of a Placed Order is `notFound` (a `404` on the wire); the owner's cancel answers `CANCELLED` with option `NONE`, `no-store` and no `version`.
- `N-43-01`: on an Order out for delivery a Moderator records a cancellation request (still Out for delivery at the next version), then adds a coordination note, which carries its text and the Moderator.
- `N-38-01` (cutoff): an Admin changes the cancellation cutoff; the newest change names the old value, the new value and the Admin, and a second read is equal. The setting is global, so the first value is put back, also after a failure.

The refusal of a Customer's cutoff write is in [`refusals.integration.test.ts`](refusals.integration.test.ts.md).

## Verification

Run it with `npm run test:integration` against the test API, as described on the [test API page](browser/testApi.ts.md). All three cases passed there on 2026-12-24.
