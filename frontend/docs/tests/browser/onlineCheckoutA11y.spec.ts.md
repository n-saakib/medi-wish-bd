# `tests/browser/onlineCheckoutA11y.spec.ts`

Source: [`../../../tests/browser/onlineCheckoutA11y.spec.ts`](../../../tests/browser/onlineCheckoutA11y.spec.ts)

Ticket 27 **E2E-27-08** (`@t27-T7`, `@a11y`, `@compat`). **08a** at 320 and 1280 px: keyboard only, one tab stop for the payment radio group, Arrow to **Pay online** (accessible description "bKash, Nagad, Rocket, card"), Enter places, focus on the Order placed heading, **Pay ৳X online** is at least 44 px with the amber `:focus-visible` ring (`hasFocusRing`) and Enter reaches the gateway; no horizontal overflow. **08b** at 320 px with a held stub call: the verifying notice takes focus and holds a heading; **Track order** and **Check again** are reachable from the focused notice by Tab or, if they come before it, Shift+Tab; the notice is a `region` named "Confirming your payment" and described by "Please don’t pay again.", with a visible level-2 heading; the focused element is recorded as an annotation.

Every test resets the [gateway stub](paymentGatewayStub.ts.md) first and uses [`paymentSupport.ts`](paymentSupport.ts.md). Contract, tags and status: [`ticket-27-e2e.md`](../../ticket-27-e2e.md). Written test-first on 2026-12-08; not yet run (the feature does not exist; `--list` collects it). It fails at its first positive control: checkout has no **Pay online** radio.
