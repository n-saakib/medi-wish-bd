# `tests/browser/onlineCheckoutRecovery.spec.ts`

Source: [`../../../tests/browser/onlineCheckoutRecovery.spec.ts`](../../../tests/browser/onlineCheckoutRecovery.spec.ts)

Ticket 27 **E2E-27-03** (`@t27-T5`, `@recovery`): a lost `ONLINE` placement locks the form and, after a reload, replays the same Order; a lost initiation answer is retried by **Try again** with the same body and opens the same session (one stub call); Back from the gateway shows no Order placed view, password or **Pay**. **E2E-27-04** (`@recovery`, `@outage`): an account Order with a held stub call: a double click sends one initiation and, past `PT2S`, the "Confirming your payment" notice takes focus; after release the row stays `UNKNOWN` and **Check again** replays `VERIFYING` with the same key; a new key is `409 PAYMENT_IN_PROGRESS` with no call; a `FAILED` session shows the unavailable message and **Try again** sends a new key and opens the gateway (rows `NOT_OPENED`, `OPEN`).

Every test resets the [gateway stub](paymentGatewayStub.ts.md) first and uses [`paymentSupport.ts`](paymentSupport.ts.md). Contract, tags and status: [`ticket-27-e2e.md`](../../ticket-27-e2e.md). Written test-first on 2026-12-08; not yet run (the feature does not exist; `--list` collects it). It fails at its first positive control: checkout has no **Pay online** radio.
