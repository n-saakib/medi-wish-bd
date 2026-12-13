# `tests/browser/guestTrackingPages.spec.ts`

Source: [`../../../tests/browser/guestTrackingPages.spec.ts`](../../../tests/browser/guestTrackingPages.spec.ts)

Ticket 30 page cases, built on [`guestTrackingSupport.ts`](guestTrackingSupport.ts.md):

- **E2E-30-01 (I1):** guest Orders A and B share one mobile; only each right pair opens its Order (`204`, the access cookie, then the tracked view); crossed pairs get the generic refusal; the `/track` and `/track/order` document titles are "Track your order" and "Order details"; the view survives reload, Back (the empty form) and Forward; **Track another order** ends access.
- **E2E-30-02:** the tracked Order shows every line, Delivery, Total, recipient and the "Placed" chip as accepted, after the Admin reprices and renames a Product and ends its Discount; the API body passes `expectTrackedOrder`. The view's only buttons are **Track another order** and Ticket 38's **Cancel order** (Placed under the default cutoff is `SELF_SERVICE`), with no refund, payment or saving text and the read-only tracker.
- **E2E-30-04:** a failed lookup and a direct `/track/order` without access each survive a reload (form in place, notice, no Order data); the in-place form opens the Order.

Tags: `@t30`, `@t30-T5`. Written test-first on 2026-12-08: fails until the Ticket 30 feature exists. Coverage and steps: [ticket-30-e2e.md](../../ticket-30-e2e.md).

Ticket 41 (2026-12-10): the old "no progress tracker" assertion is replaced by `expectTracker` for the Order's stored status (the read-only Ticket 41 tracker; full coverage in E2E-41-06).
