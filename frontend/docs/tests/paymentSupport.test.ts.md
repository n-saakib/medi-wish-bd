# Payment browser-helper unit tests

Source: [`../../tests/paymentSupport.test.ts`](../../tests/paymentSupport.test.ts)

Checks [`browser/paymentSupport.ts`](browser/paymentSupport.ts.md) without a running application: the route names and matchers; `OPEN` and `VERIFYING` answers with their exact keys, and refusal of a reference, an id, a foreign origin, another amount, a wrong replay flag or a `VERIFYING` URL; `initiationBody` keys; guest initiation with CSRF and account initiation with Bearer; the copy templates; the environment readers; the attempt and reduction SQL and their guards (`node:child_process` mocked); and the stub client (including the `callsFor` and `callsForRecipient` filters) against a live in-process stub.

13 tests; run with `npx vitest run --project unit tests/paymentSupport.test.ts` (no database settings needed). Written test-first on 2026-12-08.
