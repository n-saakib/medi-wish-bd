# `tests/releaseBaseline.test.ts`

Source: [`tests/releaseBaseline.test.ts`](../../tests/releaseBaseline.test.ts)

Ticket 56 U-56-01 (Vitest `unit` project). Checks [`fixtures/releaseBaseline.json`](fixtures/releaseBaseline.json.md), the frozen list of "spec story -> existing tests that prove it", so a deleted or renamed test, or a quietly changed exclusion, fails here.

| Check | What fails it |
| --- | --- |
| Stories 1 to 72 once each | a missing, repeated or extra story row |
| Row shape | a row with neither or both of `tests` (1 to 3 entries, each with a `behavior`, an id shaped `E2E-NN-NN[a]` or `IT-NN-NN[a]`, no repeated file and `named`/id pair) and a non-empty `excluded`; a row without `tickets`; a `note` or `tests` on an excluded row |
| `note` | a note on a row without tests, or one not shaped `<what is not covered> - <owner ticket or gate>` |
| Files and ids | a `file` (repository-relative, so it may be a frontend spec or a backend `*IT`) that does not exist, is a demo, or has no case title naming its `id` as a whole token: only the title string of a `test(`, `test.describe(`, `it(`, `describe(`, a fixture-bound opener such as `emailTest(` or `cartTest(`, or a `@DisplayName(` line counts, so the id in a comment or a body line does not keep a deleted test passing (a non-alphanumeric character or the string edge on each side, so `E2E-25-08` is not found in `E2E-25-08a`) |
| Whole-token title match | the local `namesCase` accepts `E2E-25-08` in `test('E2E-25-08 ...')`, `test.describe(` and `@DisplayName(` titles and refuses it in `E2E-25-08a`, `E2E-25-080`, `XE2E-25-08`, a trailing comment and a body line |
| Accepted sets | an excluded set other than 5, 28 to 31, 36, 58, 60 to 63 (11), or a noted set other than 6, 8, 27, 32, 49, 50, 54, 55, 59 (9) |

A test with `named` (a Java method, or a phrase inside a Vitest case title) is a case that Tickets 67 to 72 moved into a lower suite; its `id` stays the old case id. `namesMethodOrTitle` checks `void <named>(` in a `.java` file and the phrase inside a case title elsewhere, so a comment does not keep a deleted test passing.

The remaining 52 stories are covered. Ticket 56 re-mapped the rows to the merged tests on 2026-12-24 after Tickets 67 to 72 and 74 reached `dev` (`cc68ebe7`), from the Ticket 67 to 72 coverage maps, and reran this test: 7 of 7 pass.
