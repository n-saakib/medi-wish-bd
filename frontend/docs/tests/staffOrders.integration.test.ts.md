# `tests/staffOrders.integration.test.ts`

Source: [`../../tests/staffOrders.integration.test.ts`](../../tests/staffOrders.integration.test.ts)

## Purpose and behavior

The staff Order client (`src/lib/staffOrders.ts`) against the packaged jar. Every case needs the [test API](browser/testApi.ts.md) harness (skipped without `MEDI_WISH_TEST_SCHEMA`) and has a 120-second limit. A Product, a Customer without email and a Moderator are shared; each case places its own account Order through [`integrationSupport.ts`](integrationSupport.ts.md).

- `N-34-01`: the Moderator finds the Order on the Placed tab, reads it (`ACCOUNT`, version 0), confirms it and reads the history with their name; a confirm at the old version is `409 STALE_UPDATE`; then cancels it with a reason, which the last history entry keeps.
- `N-37-01`: an Order of a Product that needs validation is found under Review; a blank reject reason is `400 INVALID_REQUEST`; the approval at the same version records one review by the Moderator.
- `N-39-01`: a revision lowers a line from 3 packs to 2 (revision 2); the saved revision, read again, has the Moderator, the note as sent and the change.

Queue pages, the detail, the approval and the revision are `no-store`. The refusal of a Customer is in [`refusals.integration.test.ts`](refusals.integration.test.ts.md).

## Verification

Run it with `npm run test:integration` against the test API, as described on the [test API page](browser/testApi.ts.md). All three cases passed there on 2026-12-24.
