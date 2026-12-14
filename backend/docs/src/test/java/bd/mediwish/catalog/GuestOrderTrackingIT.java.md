# `GuestOrderTrackingIT.java`

Source: [`src/test/java/bd/mediwish/catalog/GuestOrderTrackingIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/GuestOrderTrackingIT.java)

Ticket 30 IT-1 over real HTTP and PostgreSQL: each Tracking Number and password pair opens only its own guest Order, and unknown, wrong-password, account-Order and cross-pair lookups fail with one identical `401`; a `guest_credential_version` increment or a regenerated password revokes the open access, and a token forged with the test secret is accepted while live (a positive control for key, issuer and `ver`) but refused once only its `iat`/`exp` are in the past; access survives an application restart and later catalog edits (snapshot answer) and ending it clears the cookie; tracking never touches an account, and a later registration with the same mobile sees no history. Also provides the static helpers (`placeGuest`, `open`, `tracked`, `mobile`, `unknownTrackingNumber`, `wrongPassword`) used by the other guest Order ITs; failure messages never contain a Tracking Number, password, cookie or Order id. 4 tests.

Ticket 37 (cross-30-37): a rejected guest Order tracks as `CANCELLED`, with no review data or reason.

Ticket 38: the `tracked` key list gains `cancellation` after `status` (the guest's cancellation option; no `version`).

Ticket 39: the exact line keys gain `originalQuantity` and the summary keys `originalTotal`.

Ticket 39: the stored-lines comparison adds `originalQuantity` (equal to `quantity` for an unrevised Order) and the tracked summary is compared with the placement answer plus `originalTotal`.

Ticket 35 (W21): `tracked` expects `payment` after `delivery`, checked by `OrderHistoryIT.customerPayment`.
