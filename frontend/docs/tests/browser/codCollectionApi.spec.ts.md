# `tests/browser/codCollectionApi.spec.ts`

Source: [`../../../tests/browser/codCollectionApi.spec.ts`](../../../tests/browser/codCollectionApi.spec.ts)

Ticket 42 API-42-01 to 03 (Chrome only) ([`ticket-42-e2e.md`](../../ticket-42-e2e.md)). Helpers: [`codCollectionSupport.ts`](codCollectionSupport.ts.md).

Tags: `@t42`, `@t42-T5`, `@cross-34-42`, `@cross-41-42` (shapes), `@security` (authority and refusals).

- **API-42-01.** The Delivered and Out Orders carry the widened `payment` (exact keys and order through `expectPayment`); record at the total with no note, void with a reason and record again with an excess and a note change version, entries, `collection=DUE` membership and the totals as stated, and write no status row or notice; reads change no table; answers are `no-store` with a request id.
- **API-42-02.** The assignee and a Customer get `403` on both routes and the due read, anonymous `401`, a random id `404` identical to the Ticket 34 detail `404`, an Admin records (positive control); no refusal changes a table.
- **API-42-03.** Stale version, an Out Order and a void with nothing active are `409`; a three-key body, bad amounts, a shortfall or blank-note excess without a note, a future, pre-pickup, offset or zoneless time, a long note and bad void bodies are `400`; `text/plain` is `415`; the tables, versions and collection counts are unchanged after the refusals; one accepted record of B with B's own total at B's Delivered minute (A's minute may fall before B's pickup), then a second entry `409`.

Comparisons that involve amounts, notes or reasons are booleans (`expectSame`, `===` checks), so a failure prints none of them.

Written test-first on 2026-12-10; not yet run against a server.
