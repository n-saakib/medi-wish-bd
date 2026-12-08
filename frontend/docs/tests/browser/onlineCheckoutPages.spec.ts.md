# `tests/browser/onlineCheckoutPages.spec.ts`

Source: [`../../../tests/browser/onlineCheckoutPages.spec.ts`](../../../tests/browser/onlineCheckoutPages.spec.ts)

Ticket 27 **E2E-27-01** (`@t27-T5`, `@sanity`, `@cross-23-27`, `@cross-25-27`): a guest chooses **Pay online**, places one `ONLINE` Order, presses **Pay ৳X online** and lands on the stub's gateway page at the Order total; one initiation, one `OPEN` attempt, one stub call with the right store credential, the guest cart emptied, and a context with CSRF but no binding refused (`403 ACCESS_DENIED`). **E2E-27-02** (`@cross-12-27`, `@cross-24-27`, `@cross-33-27`): a Customer pays online to the saved default address, the account cart is emptied, and **My orders** shows Online payment and no attempt data.

Every test resets the [gateway stub](paymentGatewayStub.ts.md) first and uses [`paymentSupport.ts`](paymentSupport.ts.md). Contract, tags and status: [`ticket-27-e2e.md`](../../ticket-27-e2e.md). Written test-first on 2026-12-08; run and passed on Chrome and Edge in the focused run at `8a936ee` (2026-12-08) and again after the Ticket 44 merge at `05c1e2e` (2026-12-09); counts in the [verification record](../../ticket-27-e2e.md#verification-record).
