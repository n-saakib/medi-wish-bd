# Cart browser-helper unit tests

Source: [`../../tests/cartSupport.test.ts`](../../tests/cartSupport.test.ts)

`tests/cartSupport.test.ts` checks the Ticket 23 browser helpers whose failure would silently weaken the specs, without a running application or PostgreSQL:

- `paddedJson` reaches an exact UTF-8 byte length (including 16 KiB and 16 KiB + 1) with the same JSON value, and refuses to shrink.
- `storedLine` stores the shown price as `seenPrice`; `requestLines` keeps only `productId` and `quantity`.
- `cartCopy.headerCount` uses the singular for one Product.

3 tests; run with `npx vitest run tests/cartSupport.test.ts`. Written test-first on 2026-12-04.
