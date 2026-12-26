# `tests/fixtures/releaseBaseline.json`

Source: [`tests/fixtures/releaseBaseline.json`](../../../tests/fixtures/releaseBaseline.json)

## Purpose

Ticket 56 release baseline (R1): one row per spec story, 1 to 72, naming the existing tests that prove it. Read by [`releaseBaseline.test.ts`](../releaseBaseline.test.ts.md) and by the readiness report. It adds no test of its own and is not a tag: "tagged" means this list plus the existing `@regression` and `@Tag("regression")` tags.

## Shape

An array of rows, one of three shapes:

- covered: `{ "story", "tickets", "tests": [{ "file", "id", "behavior", "named"? }] }` with one to three tests (52 stories);
- partial: the same plus `"note": "<what is not covered> - <owner ticket or gate>"` (stories 6, 8, 27, 32, 49, 50, 54, 55, 59);
- excluded: `{ "story", "tickets", "excluded": "<reason>" }` (stories 5, 28 to 31, 36, 58, 60 to 63: guest OTP, online payment, staff MFA and recovery, offline Admin recovery).

`file` is repository-relative (`frontend/tests/browser/...spec.ts` or `backend/src/test/java/...IT.java`) and never a `*Demo.spec.ts`. `tickets` are the owning tickets of the tests, or the ticket that will deliver an excluded story. `behavior` is a short statement of what the test proves, so a renamed or merged test can be re-mapped. `named` marks a case that Tickets 67 to 72 moved into a lower suite: a Java test method or a phrase inside a Vitest case title; `id` then stays the old case id. Stories 2 and 23 cite E2E-56-03 for the accepted Order after catalog and Discount changes; E2E-30-01 (story 2) proves only that the guest's own pair opens the Order. E2E-47-02 is a `@t47-sweep` case: a row citing it is proven only by the sweep run.
