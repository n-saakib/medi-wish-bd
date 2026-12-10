# `tests/browser/notificationFailuresPages.spec.ts`

Source: [`../../../tests/browser/notificationFailuresPages.spec.ts`](../../../tests/browser/notificationFailuresPages.spec.ts)

E2E-52-01–06: the **Failed messages** tab, the alert and **Customer messages** section, a failed read with **Try again**, the pending/uncertain/no-contact/other-event states, the optional real-retry case (E2E-52-04, polls until the first attempt is recorded; skipped when the capture directory cannot be set aside), wrong actors (the signed-out visitor opens the queue with `?messages=FAILED`), and **Mark followed up** (one request, no reload, focus, the Order leaves the tab, a newer failure returns it, double click, waiting until every request is answered and comparing times at microsecond precision). Alert sentences are matched on the alert's text-only element, not the alert with its button. Deviation: Orders are placed through the API. Written test-first on 2026-12-10 (Ticket 52). Tags: `@t52` plus `@t52-T5` to `@t52-T8`.

Browser-run fixes (2026-12-10): the list failure step looks for the row or the disabled Next button as one element; D's card is on the **On the way** tab; after the confirm the primary action is **Mark ready for delivery** and the collapsed state is checked before the section is opened.
