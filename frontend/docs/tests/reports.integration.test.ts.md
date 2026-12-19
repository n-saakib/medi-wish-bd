# `tests/reports.integration.test.ts`

Source: [`tests/reports.integration.test.ts`](../../tests/reports.integration.test.ts)

## Purpose

Ticket 50 at the real API in plain Node (Vitest `integration`). Staff cases need the `startTestApi` harness; without it they are skipped.

- N-50-01 (Sanity failure path): anonymous `401` and Customer `403`; under the harness a Moderator reads `period=TODAY`, `from` after `to` is `400` and a DeliveryPerson is `403`.
- N-50-02: `loadReportSummary` accepts every preset and a custom range, Admin and Moderator agree and the table fingerprints are unchanged.
- N-50-03: the refusal matrix (single-cause `400`s, the 366/367-day and tomorrow pairs, roles, write methods and other path shapes).

Summary: [`ticket-50-e2e.md`](../ticket-50-e2e.md). Written test-first on 2026-12-16; 6 passed under the harness on 2026-12-16 (`ef139c4f`).

Ticket 51 adds the export route `GET /api/staff/reports/summary/export`, read as bytes with a local `exportCsv` fetch (headers, no-token and raw-method legs) and through the client `downloadReportCsv` of `src/lib/reports.ts` (the same file name and figures; a refusal is the bounded `ApiError`):

- N-51-01 (Sanity failure path): no Bearer is `401` and a fresh Customer `403`, both bounded JSON envelopes; under the harness a fresh Moderator downloads `period=TODAY` (a CSV equal to the JSON summary read in the same phase), `from` after `to` and `include=customers` are `400`.
- N-51-02 (`@cross-34-51`, harness): Moderator and Admin export the three presets and a custom past week, each equal to the summary, with the header row and line count of the `export.csv` fixture string; refusals (`from` after `to`, `format=xlsx`, `columns=`), write methods (`403` without CSRF, `401` with it), a DeliveryPerson `403`, and the table fingerprints unchanged. The DeliveryPerson is created before the baseline fingerprint, so creating the user is not mistaken for an export write.

Summary: [`ticket-51-e2e.md`](../ticket-51-e2e.md). Written test-first on 2026-12-20; not yet run (needs the finished route).
