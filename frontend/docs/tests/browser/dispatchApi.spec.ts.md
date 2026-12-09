# `tests/browser/dispatchApi.spec.ts`

Source: [`../../../tests/browser/dispatchApi.spec.ts`](../../../tests/browser/dispatchApi.spec.ts)

Ticket 40 T5 API contract on the packaged jar, Chrome only ([`ticket-40-e2e.md`](../../ticket-40-e2e.md)):

- **API-40-01** (`@cross-34-40`): delivery people include the fresh DeliveryPerson and not the Moderator, and the read writes nothing; confirm, then ready (exact keys, `deliveryPerson`, `assignments`); the DeliveryPerson lists exactly the Order, matching the stored values; pickup; the detail History, assignment rows, dispatched revision 1, one `ORDER_OUT_FOR_DELIVERY` notice, money unchanged.
- **API-40-02** (`@security`): another DeliveryPerson's list is empty and its `404` on the Order equals the `404` on a random id; the Moderator's list is empty and its pickup `404`; Customer `403`, anonymous `401`, DeliveryPerson `403` on staff routes; table fingerprints unchanged; positive control.
- **API-40-03** (`@security`): `409 STALE_UPDATE` with one cause each at the current version (review gate with the version unchanged, stale version, wrong status, ineligible and unknown assignee, same-person reassign); `400 INVALID_REQUEST` bodies and `415`; nothing written; positive control: one pickup, then the replay is `409`.

Tags: `@t40`, `@t40-T5`. Written test-first on 2026-12-09.
