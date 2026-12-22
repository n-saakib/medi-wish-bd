# `tests/browser/dispatchA11y.spec.ts`

Source: [`../../../tests/browser/dispatchA11y.spec.ts`](../../../tests/browser/dispatchA11y.spec.ts)

Ticket 40 T7 accessibility and layout **E2E-40-21** ([`ticket-40-e2e.md`](../../ticket-40-e2e.md)): at 375 px, keyboard-only Mark ready (focus trapped, labelled "Delivery person" select, Escape returns focus and sends nothing), Change delivery person and pickup (card disclosure, "Picked up this parcel?" dialog); polite announcements; status as text; the amber focus ring; 44 px targets; no horizontal overflow on `/delivery` with the not-ready card, both empty states and the failure state (Try again reloads only the list), on the staff Delivery person card at 375 and 1280 px, and on the customer and guest Order pages with the new status text; focus on "My deliveries" after a pickup.

Tags: `@t40`, `@t40-T7`, `@a11y`, `@compat`. Written test-first on 2026-12-09.

Ticket 41 (2026-12-10): the default tab is **To deliver**; steps on the Ready list select **Ready to pick up** first.

Ticket 55 (2026-12-22): the 375 px `/delivery` step also checks that the header's language button keeps its text and padding beside the 18-character username.
