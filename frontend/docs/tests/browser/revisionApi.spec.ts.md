# `browser/revisionApi.spec.ts`

Source: [`../../../tests/browser/revisionApi.spec.ts`](../../../tests/browser/revisionApi.spec.ts)

**API-39-01 to API-39-03**, Chrome only: the revision answer and the staff, customer, guest and delivery projections (reads change no table); identical `404` for a random and a malformed id, `403` for Customer and DeliveryPerson, `401` anonymous; the single-cause `409` and `400` matrix (stale version, Out, Cancelled; increase, addition, replacement, `unitPrice`, `saleUnit`, blank note, all-zero), `415`, nothing written. Tags `@t39`, `@t39-T5`, `@security`. Written test-first on 2026-12-13.
