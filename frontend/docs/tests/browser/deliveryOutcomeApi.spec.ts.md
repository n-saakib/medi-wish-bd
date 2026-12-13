# `tests/browser/deliveryOutcomeApi.spec.ts`

Source: [`../../../tests/browser/deliveryOutcomeApi.spec.ts`](../../../tests/browser/deliveryOutcomeApi.spec.ts)

Ticket 41 T5 API contract on the packaged jar, Chrome only ([`ticket-41-e2e.md`](../../ticket-41-e2e.md)):

- **API-41-01** (`@cross-40-41 @cross-34-41`): D1 delivers P (DELIVERED at version +1, one Delivered row and notice, money, catalog and dispatched snapshot unchanged); D1 fails P2 with a note (the item carries `previousAttempt`); reads of the Failed Order change no table; M retries P2 to D1 (no assignment row for the same person, a second out-for-delivery notice, D1's list carries the previous attempt); D1 fails again; an Admin records Returned with the full History and both notes.
- **API-41-02** (`@security`): another DeliveryPerson's `404` equals the `404` on a random id; a non-assignee Moderator `404` on the delivery routes; Customer `403`; anonymous `401`; D1 `403` on retry, returned and staff failed; no table changed; positive control.
- **API-41-03** (`@security`): `409 STALE_UPDATE` with one cause each (one version below, wrong status, terminal Orders, ineligible and unknown retry target, a pickup of a Failed Order is `404`); `400 INVALID_REQUEST` note and body rows; `415`; nothing written, and no notice on any of the five Orders (D14); positive control: one accepted delivered, then the replay is `409`.

Tags: `@t41`, `@t41-T5`. Written test-first on 2026-12-10.

Ticket 42 (2026-12-10, e2e plan section 12): API-41-01's Returned answer checks `payment` with `expectPayment` (the widened C4 object, nothing collected) instead of the two-key `toEqual`.
