# `tests/browser/onlineCheckoutCrossStory.spec.ts`

Source: [`../../../tests/browser/onlineCheckoutCrossStory.spec.ts`](../../../tests/browser/onlineCheckoutCrossStory.spec.ts)

Ticket 27 cross-story read-back (`@t27-T5`). **E2E-27-09** (`@cross-25-27`, `@cross-26-27`, `@cross-30-27`): an `ONLINE` guest Order placed and initiated through the API replays as `ONLINE`; its placement SMS is `SENT` with the online copy and the total; `/track` shows Online payment and no attempt data. **E2E-27-10** (`@cross-25-27`, `@cross-34-27`): for a Customer's online Order with an attempt, the staff queue says Online, the detail says Online payment and the confirm dialog uses the online body; a guest whose placement answer was lost replays after a staff confirm, gets `CONFIRMED`/`ONLINE` and is still offered **Pay**, with no attempt or gateway call for its own recipient.

Every test resets the [gateway stub](paymentGatewayStub.ts.md) first and uses [`paymentSupport.ts`](paymentSupport.ts.md). Contract, tags and status: [`ticket-27-e2e.md`](../../ticket-27-e2e.md). Written test-first on 2026-12-08; not yet run (the feature does not exist; `--list` collects it). It fails at its first positive control: checkout has no **Pay online** radio.
