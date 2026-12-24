# `cartCheckoutHelpers.test.ts`

Source: [`../../tests/cartCheckoutHelpers.test.ts`](../../tests/cartCheckoutHelpers.test.ts)

Unit checks of the cart and checkout browser helpers whose failure would let a defect or a leak pass, with no running application or PostgreSQL (`node:child_process` is mocked; the SQL cases need `TEST_DB_HOST` and `TEST_DB_PORT`). One top-level `describe` per helper:

- [`cartSupport.ts`](browser/cartSupport.ts.md): `expectAccountCart` accepts a valid response with or without a merge outcome and refuses one wrong value per check (answer and lines, line limit, seen prices, merge outcome); `appliedCalls` leaves `401` and failed attempts out; `accountCartSuffix` recognises only account-cart URLs of the test API.
- [`checkoutSupport.ts`](browser/checkoutSupport.ts.md): the Tracking Number and guest password shapes, `secretForms` and escaped ILIKE patterns; `expectPlacementBody` for guest, replay and account answers, fees, totals and `passwordEmail`; `parseStoredPlacement` never echoes a malformed value; every Order scope value is checked before it reaches SQL; the request matchers take the exact method and path on the API origin.

Run with `npx vitest run --project unit tests/cartCheckoutHelpers.test.ts`.
