# `tests/browser/manualReviewDemo.spec.ts`

Source: [`../../../tests/browser/manualReviewDemo.spec.ts`](../../../tests/browser/manualReviewDemo.spec.ts)

Ticket 37 T8 demonstration **E2E-37-30**, skipped unless `MEDI_WISH_DEMO_DIR` is an absolute path outside the repository. Steps: (1) flagged and mixed Orders wait in the Review tab, a plain Order does not; (2) a Moderator approval survives a confirmation; (3) an Admin rejection with a reason cancels a guest Order, sends one rejection SMS and the guest sees "Cancelled" on `/track` → `/track/order`; (4) a blank reason is refused without a request; (5) clearing the Product's `requireValidation` flag does not approve an existing Order, while a new Order of that Product reads `NOT_REQUIRED` (positive control); (6) a Customer is refused on the review route (`403`) and sent from the staff Order pages to `/account`. Writes `steps.txt` per browser project with the revision and one fixed-phrase PASS line per step, never a Tracking Number, id, password, mobile, address or reason.

Tags: `@t37`, `@t37-T8`. Written test-first on 2026-12-09.
