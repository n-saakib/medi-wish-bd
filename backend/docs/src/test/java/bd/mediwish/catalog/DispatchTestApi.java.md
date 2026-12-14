# `DispatchTestApi.java`

Source: [`src/test/java/bd/mediwish/catalog/DispatchTestApi.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DispatchTestApi.java)

Ticket 40 shared IT helper (e2e plan section 5), built over `ManualReviewTestApi`; everything goes through the real HTTP API and PostgreSQL, using no production type.

- **People.** `person(role)` and `deliveryPerson()` register a User with a known password and one session (`Person`), so `signIn` can open a new session after a role change; `changeRole`/`roleChange` use the real Admin role route (reading `rolesVersion` first); `accountState` sets the account state by SQL (test-only, for `CLOSURE_REQUESTED`).
- **Commands.** `ready`, `assignment` and `pickup`, each with a raw body or a version (and target); `readyBody` is exactly `{version, deliveryPersonId}` and `pickupBody` exactly `{version}`.
- **Builders.** `confirmed(kind, …)` places a `PLAIN`, `FLAGGED` or `APPROVED` Order (account or guest) and confirms it; `readyOrder` and `markReady` add `ready` and assert `READY_FOR_DELIVERY` with the assignee `eligible: true` (positive control); `pickedUp` asserts the `200` item at `OUT_FOR_DELIVERY` with `pickupAllowed: false`.
- **Reads.** `deliveryPeople` checks the D17 picker list (`items` of `{id, username}`, `totalItems`, `no-store`); `deliveryPage` and `deliveryItem` check the delivery answers (`no-store`, no cookie, size 20); `expectDeliveryItem` enforces the exact D14 `ITEM_KEYS`/`LINE_KEYS`, value forms and that no `FORBIDDEN_KEYS` entry appears at any depth (`keys`); `deliveryItems`, `item` and `listed` page through a caller's list.
- **SQL by Order id.** `assignmentRows`, `dispatchedRevision`, `dispatchedAt`, `assignee`, `statusRow` (exactly one change to a status), `outForDeliveryEvents`, `lineRows`, and `written` (Ticket 37's `written` plus `order_assignments`: equal values mean nothing was written).

Synthetic data only.

Ticket 41: `ITEM_KEYS` ends with `previousAttempt`.

Ticket 43 (test-first): `ITEM_KEYS` ends with `previousAttempt`, `cancellationRequested`; `FORBIDDEN_KEYS` adds `cancellationRequest` and `notes`; `expectDeliveryItem` requires a Boolean flag, `false` at Ready.
