# `tests/browser/onlineCheckoutSecurity.spec.ts`

Source: [`../../../tests/browser/onlineCheckoutSecurity.spec.ts`](../../../tests/browser/onlineCheckoutSecurity.spec.ts)

Ticket 27 **E2E-27-07** (`@t27-T6`, `@security`): guest A places online and reaches the gateway; guest B posts A's exact initiation body on its own binding and gets `404 NOT_FOUND`, opening nothing; web storage writes, URLs, tables, the API log and the recorded gateway call hold no `attemptKey`, session key, gateway URL or store password. Guest A's binding cookie is read at its `/api/checkout` path (`apiUrl + checkoutRoutes.guestOrders`), as the Ticket 25 specs do. Secrets are compared as booleans, so no report prints them.

Every test resets the [gateway stub](paymentGatewayStub.ts.md) first and uses [`paymentSupport.ts`](paymentSupport.ts.md). Contract, tags and status: [`ticket-27-e2e.md`](../../ticket-27-e2e.md). Written test-first on 2026-12-08; run and passed on Chrome and Edge in the focused run at `8a936ee` (2026-12-08) and again after the Ticket 44 merge at `05c1e2e` (2026-12-09); counts in the [verification record](../../ticket-27-e2e.md#verification-record).
