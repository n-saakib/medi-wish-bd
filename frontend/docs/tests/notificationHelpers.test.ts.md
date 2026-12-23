# `notificationHelpers.test.ts`

Source: [`../../tests/notificationHelpers.test.ts`](../../tests/notificationHelpers.test.ts)

Unit checks of the notification browser helpers whose failure would let a defect or a leak pass, with no running application or PostgreSQL (one file-wide `node:child_process` mock; `fetch` is stubbed and capture files use a temporary directory). One top-level `describe` per helper:

- `tests/browser/notificationFailureSeeds.ts`: seeds update only a `SENT` row of one Order (by occurrence for a repeated type) and refuse SQL before any query; `markDeliverySent`, the fingerprint SQL, `withCaptureUnavailable` and the bulk seed's counts.
- `tests/browser/notificationFailuresSupport.ts`: the customer-message item and response shape, order and expected triples, the forbidden-text scan, instants, row text, the request matchers and the follow-up body.
- [`notificationStatus.ts`](browser/notificationStatus.ts.md): the status projection (no error repeats a value from the body), the request, the delivery poll, the frozen capture formats and the row counts.

Run with `npx vitest run --project unit tests/notificationHelpers.test.ts`.
