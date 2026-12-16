# `tests/reports.integration.test.ts`

Source: [`tests/reports.integration.test.ts`](../../tests/reports.integration.test.ts)

## Purpose

Ticket 50 at the real API in plain Node (Vitest `integration`). Staff cases need the `startTestApi` harness; without it they are skipped.

- N-50-01 (Sanity failure path): anonymous `401` and Customer `403`; under the harness a Moderator reads `period=TODAY`, `from` after `to` is `400` and a DeliveryPerson is `403`.
- N-50-02: `loadReportSummary` accepts every preset and a custom range, Admin and Moderator agree and the table fingerprints are unchanged.
- N-50-03: the refusal matrix (single-cause `400`s, the 366/367-day and tomorrow pairs, roles, write methods and other path shapes).

Summary: [`ticket-50-e2e.md`](../ticket-50-e2e.md). Written test-first on 2026-12-16; 6 passed under the harness on 2026-12-16 (`ef139c4f`).
