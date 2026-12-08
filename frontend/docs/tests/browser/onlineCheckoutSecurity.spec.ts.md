# `tests/browser/onlineCheckoutSecurity.spec.ts`

Source: [`../../../tests/browser/onlineCheckoutSecurity.spec.ts`](../../../tests/browser/onlineCheckoutSecurity.spec.ts)

Ticket 27 **E2E-27-07** (`@t27-T6`, `@security`): guest A places online and reaches the gateway; guest B posts A's exact initiation body on its own binding and gets `404 NOT_FOUND`, opening nothing; web storage writes, URLs, tables, the API log and the recorded gateway call hold no `attemptKey`, session key, gateway URL or store password. Guest A's binding cookie is read at its `/api/checkout` path (`apiUrl + checkoutRoutes.guestOrders`), as the Ticket 25 specs do. Secrets are compared as booleans, so no report prints them.

Every test resets the [gateway stub](paymentGatewayStub.ts.md) first and uses [`paymentSupport.ts`](paymentSupport.ts.md). Contract, tags and status: [`ticket-27-e2e.md`](../../ticket-27-e2e.md). Written test-first on 2026-12-08; not yet run (the feature does not exist; `--list` collects it). It fails at its first positive control: checkout has no **Pay online** radio.
