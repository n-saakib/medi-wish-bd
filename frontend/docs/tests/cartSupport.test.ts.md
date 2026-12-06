# Cart browser-helper unit tests

Source: [`../../tests/cartSupport.test.ts`](../../tests/cartSupport.test.ts)

`tests/cartSupport.test.ts` checks the Ticket 23 and Ticket 24 browser helpers whose failure would silently weaken the specs, without a running application or PostgreSQL:

- `paddedJson` reaches an exact UTF-8 byte length (including 16 KiB and 16 KiB + 1) with the same JSON value, and refuses to shrink.
- `storedLine` stores the shown price as `seenPrice`; `requestLines` keeps only `productId` and `quantity`.
- `cartCopy.headerCount` uses the singular for one Product.

- `expectAccountCart` accepts a valid response (with and without a merge outcome, a closing account, and a replay naming a removed line) and rejects 16 malformed ones: extra or missing keys, a missing or unknown account state, seen prices that are misplaced, malformed or out of order, inconsistent merge lists, duplicate lines and a quantity above 99.
- `appliedCalls` leaves out `401` and failed attempts and filters by method and path; `accountCartSuffix` recognises only account-cart URLs of the test API.
- The three merge-notice sentences carry the name and Sale Unit and differ from each other.

23 tests; run with `npx vitest run --project unit tests/cartSupport.test.ts`. Written test-first on 2026-12-04; the Ticket 24 group was added on 2026-12-05.
