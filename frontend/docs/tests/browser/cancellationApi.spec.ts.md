# `tests/browser/cancellationApi.spec.ts`

Source: [`../../../tests/browser/cancellationApi.spec.ts`](../../../tests/browser/cancellationApi.spec.ts)

Ticket 38 T5 Playwright API contract, Chrome only. **API-38-01** reads carry `cancellation` and no `version` and write nothing; customer, guest and staff cancels answer exact projections with the matching status row; the cutoff `PUT` echoes the value and lists the change, then the default is restored. **API-38-02** another owner and a random id give identical `404` bodies; Customer, DeliveryPerson and Moderator get `403`; anonymous callers and a guest without access get `401`; a positive control cancels. **API-38-03** single-cause `409`s (past the cutoff, Failed, Cancelled) share one body except `requestId`; staff Out is `409`; bad reasons and cutoff values are `400`; non-JSON is `415`; nothing written, money unchanged; a paired positive control.

Tags: `@t38`, `@t38-T5`, `@security`, `@cross-33-38`, `@cross-30-38`, `@cross-34-38`. Written test-first on 2026-12-13 ([`ticket-38-e2e.md`](../../ticket-38-e2e.md)); it fails at its first positive control until the Ticket 38 implementation lands.
