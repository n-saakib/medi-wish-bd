# `tests/browser/refundsApi.spec.ts`

Source: [`../../../tests/browser/refundsApi.spec.ts`](../../../tests/browser/refundsApi.spec.ts)

Ticket 35 API-35-01 to 03 (Chrome only) ([`ticket-35-e2e.md`](../../ticket-35-e2e.md)). Helpers: [`refundSupport.ts`](refundSupport.ts.md).

Tags: `@t35`, `@t35-T5`, `@cross-33-35`, `@cross-34-35`, `@cross-42-35` (shapes), `@cross-30-35` and `@security` (guest), `@security` (refusals).

- **API-35-01.** K reads collected A, submits, repeats, reads again; M reads the Refunds tab (`findRefund`) and the detail, approves P - 10.00; K reads again; M records P + 4.00 on E and the tab lists E with a pending `COLLECTION_EXCESS` entry. The customer `payment` and the staff refund keys are exact (`expectCustomerPayment`, `expectStaffRefunds`), answers are `no-store` with a request id; the version grows by one per accepted step and by none per repeat; refund rows and notices are as stated; `collectedMoney(A)` never changes; reads change no table.
- **API-35-02.** A guest looks up G (CSRF pair) and submits: the answer and `current` show the request with no id. A context with the CSRF pair but no cookie is `401`, the cookie holder without the CSRF header `403`; the refusals create nothing and change no table; no answer body or API log line holds a form of the guest password.
- **API-35-03.** Before any request: an uncollected Order `409`, bad submit bodies `400`, `text/plain` `415`, another owner and an unknown id the same `404`, a review with no pending request `409`. With a pending request: Customer and DeliveryPerson `403` on review and tab, anonymous `401`, three-key, extra-key, bad-amount (`0.00`, cap + 0.01 and others), unknown-outcome, amount-on-reject and missing-reason bodies `400`, stale versions `409`, a staff member's review of their own Order `403` with the wrong-role body (then another Moderator decides it, `200`), `0.01` accepted, a second review `409`, and a void after an approval `400` at the fresh and `409` at the stale version. Every refusal leaves the refund rows, versions, notices, collected money and tables unchanged.

Comparisons that involve amounts, reasons or passwords are booleans, so a failure prints none of them.

Written test-first on 2026-12-13; not yet run against a server.
