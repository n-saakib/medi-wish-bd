# `tests/browser/staffOrdersDemo.spec.ts`

Source: [`../../../tests/browser/staffOrdersDemo.spec.ts`](../../../tests/browser/staffOrdersDemo.spec.ts)

Ticket 34 T8 demonstration **E2E-34-30**, opt-in: skipped unless `MEDI_WISH_DEMO_DIR` is set to an absolute folder outside the repository. With synthetic values: (1) a guest Order G with a flagged line and an account Order A placed by K (with an email) through `/checkout`, then a capture baseline once the placement deliveries are `SENT`; (2) a Moderator follows **Orders** and finds both rows in the Placed tab where the API reports them, with review and payment text; (3) confirms G, whose review stays pending and COD uncollected, with one audit row and no event; (4) G leaves Placed and shows under Confirmed; (5) the Moderator confirms A and an Admin's stale confirm answers `409` and reloads with the neutral alert; one audit row by the Moderator and one `ORDER_CONFIRMED`; (6) exactly one confirmation email to K for A, nothing for G and no SMS; (7) K's history shows A Confirmed; (8) the Moderator has no **Users and roles** link, sees the access-denied state on `/admin/users`, and user search, a full profile and a price change answer `403`; (9) the accepted snapshots are unchanged. It writes `steps.txt` per browser project with the revision and one PASS line per step in fixed phrases, holding no Tracking Number, Order id, password, mobile or address.

Tags: `@t34`, `@t34-T8`. Written test-first on 2026-12-08.

Ticket 42 (2026-12-10, e2e plan section 12): step 3 checks G's `payment` with `expectPayment` (the widened C4 object, nothing collected) and the Payment chip "COD · not collected" (`paymentChip`).
