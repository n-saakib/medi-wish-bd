# `tests/onlineCheckout.integration.test.ts`

Source: [source](../../tests/onlineCheckout.integration.test.ts).

**N-27-01** (Ticket 27, sanity): the real `src/lib/checkout.ts` client against the API started by [`browser/testApi.ts`](browser/testApi.ts.md), which also starts the [gateway stub](browser/paymentGatewayStub.ts.md). An Admin (granted with `grantRole`) seeds an active Product; a Customer fills the account cart and places an `ONLINE` Order through `placeAccountOrder`. `startAccountPayment` opens one `OPEN` attempt for the total in `BDT` whose `gatewayUrl` is on the stub origin (`MEDI_WISH_TEST_GATEWAY_URL`); the same body again replays it with `replayed: true` and the same URL. The account initiation route without a Bearer answers the bounded `401 AUTHENTICATION_REQUIRED` envelope (exact keys, `requestId` = `X-Request-ID`, `no-store`, request not echoed). URLs and keys are compared as booleans, never printed.

Skipped when `MEDI_WISH_TEST_SCHEMA` is unset. Written test-first on 2026-12-08: until T3 adds the `ONLINE` method and `startAccountPayment`, it fails at the placement or at the `startAccountPayment` export check (the client is loaded through a cast so the file typechecks today). Run it with the harness command in [`browser/testApi.ts`](browser/testApi.ts.md#running-the-other-live-checks).
