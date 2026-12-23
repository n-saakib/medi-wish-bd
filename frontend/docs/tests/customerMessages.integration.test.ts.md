# `tests/customerMessages.integration.test.ts`

Source: [`../../tests/customerMessages.integration.test.ts`](../../tests/customerMessages.integration.test.ts)

## Purpose

**N-52-01**, part of the post-merge sanity set: the real `src/lib/customerMessages.ts` client against the running backend, with the scheduled notification worker of the packaged jar. The Customer's `403` is a row of [`refusals.integration.test.ts`](refusals.integration.test.ts.md).

## Cases covered

- `N-52-01` (harness): an account Order of a Customer with an email is placed; the worker sends its SMS, which the Ticket 52 stand-in seed turns into a refusal. A Moderator reads the messages (`no-store`, no Tracking Number echo, the exact item keys, `FAILED`/`REFUSED`, occurrence 1, no follow-up), finds the Order under the Failed messages filter and reads it still `PLACED`. `markFollowedUp` with the keys of `followUpMessages` then answers the same message, still `FAILED`, followed up by the Moderator.

The case is skipped without `MEDI_WISH_TEST_SCHEMA` (operator SQL) and has a 120-second limit. The shared steps are in [`integrationSupport.ts`](integrationSupport.ts.md); the seed and the delivery poll come from `tests/browser/`.

## Verification

Run it with `npm run test:integration` against the test API, as described on the [test API page](browser/testApi.ts.md). The case passed there on 2026-12-24.
