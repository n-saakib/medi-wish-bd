# `tests/browser/cartOutage.spec.ts`

Source: [`../../../tests/browser/cartOutage.spec.ts`](../../../tests/browser/cartOutage.spec.ts)

Ticket 23 **E2E-23-06** (`@recovery`): `/cart` while the quote is held shows "Updating prices…" and no price; after one failed quote the alert "We couldn't update prices. Try again." keeps each line's stored name, Sale Unit and quantity and hides every price and total; **Try again** sends a new quote and restores the prices, leaving the stored quantities unchanged. The real database outage is the backend Rec-2.

Tags: `@t23`, `@t23-T5`, `@t23-ui`. Written test-first on 2026-12-04: fails on the missing Add button.
