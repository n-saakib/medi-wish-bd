# `tests/browser/accountOrdersDemo.spec.ts`

Source: [`../../../tests/browser/accountOrdersDemo.spec.ts`](../../../tests/browser/accountOrdersDemo.spec.ts)

Ticket 33 T8 demonstration **E2E-33-30**, opt-in: skipped unless `MEDI_WISH_DEMO_DIR` is set to an absolute folder outside the repository. It runs plan section 1's demo steps 1–10 with synthetic values: a guest Order with mobile M; K registered with M placing K1 (saved address) and K2 (typed address) in the browser; My orders showing K2, K1 only; K1 unchanged after the Admin's reprice, rename and Discount end and K's saved-address edit (the page text compared, then the disclosure reopened for the original recipient, mobile, address and city); four identical `404`s; K's email change leaving the history unchanged; 21 more Orders paged by Next and `?page=99` empty; a closing account still reading with checkout `409`; a Moderator seeing only their own Order; and the API log, with the sign-out's correlated status line as positive control, holding no Order value (K1's and K2's ids included). It writes `steps.txt` per browser project with the revision and one PASS line per step in fixed phrases, holding no Tracking Number, Order id, password, mobile or address.

Tags: `@t33`, `@t33-T8`. Written test-first on 2026-12-07.
