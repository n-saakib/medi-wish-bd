# `tests/browser/refundsDemo.spec.ts`

Source: [`../../../tests/browser/refundsDemo.spec.ts`](../../../tests/browser/refundsDemo.spec.ts)

Ticket 35 E2E-35-30 opt-in demonstration ([`ticket-35-e2e.md`](../../ticket-35-e2e.md)). Helpers: [`refundSupport.ts`](refundSupport.ts.md).

Tags: `@t35`, `@t35-T8`. Skipped unless `MEDI_WISH_DEMO_DIR` is an absolute path outside the repository.

Follows the implementation plan demo: account request, Refunds tab, partial approval, customer reload; an uncollected Order refused; a repeat returns one request; excess cash opens an Excess cash request and a void withdraws it; an approved request hides Void and a crafted void is refused; a guest request, a rejection with a reason and a second request; a stale second staff tab refused; a Customer refused on the staff routes; outbox rows and unchanged money. Writes `steps.txt` (per browser project) with the revision and fixed-phrase PASS lines: no Tracking Number, id, amount, reason, password or personal data.

Written test-first on 2026-12-13; not yet run against a server.
