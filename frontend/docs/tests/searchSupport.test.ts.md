# Search browser-helper unit tests

Source: [`../../tests/searchSupport.test.ts`](../../tests/searchSupport.test.ts)

`tests/searchSupport.test.ts` checks the two Ticket 19 browser helpers whose failure would silently weaken the specs, without a running application or PostgreSQL:

- `word()` yields distinct 10-letter words from the allowed letters, so specs never match each other's Products.
- `typo()` changes exactly one letter and never returns its input, also when the fifth letter is already `x`, so typo cases really test a typo.

Assertion helpers, copy mirrors and patterns are not tested here: the specs that use them fail if they are wrong.

2 tests; run with `npx vitest run tests/searchSupport.test.ts`.
