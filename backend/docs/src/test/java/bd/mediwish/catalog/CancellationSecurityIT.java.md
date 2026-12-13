# `CancellationSecurityIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CancellationSecurityIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CancellationSecurityIT.java)

Ticket 38 IT-38-05 (tags `integration`, `security`; `OutputCaptureExtension`): the cancellation denied-path matrix.

- Anonymous and signed-out callers `401` on every new route; non-Admins `403` on the setting; Customers and DeliveryPeople `403` on the staff cancel.
- Another owner's, an unknown and a malformed id: identical `404` bodies, as K and as a Moderator.
- Guest cancel: no, tampered, expired (forged token; the same forger's token issued now is accepted on `GET /current` as a positive control) or revoked cookie (after a real Ticket 45 staff regeneration; the new password then cancels) and Bearer only `401` with a valid CSRF pair; no CSRF `403`; a malformed body without a grant `400`; one cookie affects only its own Order.
- Demoted Admin and Moderator: old token `401`, new session `403`.
- Exact bodies and the reason rule `400`; oversized body on all four command routes (guest included) as an otherwise valid body padded with whitespace past 16 KiB, so `400` proves the size limit; `text/plain` `415` on all four; trailing slash and encoded path forms as Ticket 40/41; a 500-unit reason is accepted.
- Markup in a reason is literal and staff-only; customer refusals are identical `409` bodies naming no cutoff.
- The captured log has the status line but no reason, Tracking Number, guest password, contact, address, line name, cookie, token or Admin id.

Ticket 38 implementation fix (2026-12-13): the log probe's stale staff cancel sends the current version + 1 (a negative version is a `400` under the existing staff version rule). Review fix (2026-12-13): `demotedAdminsAndModeratorsLoseTheRoutesAtOnce` names a fresh Admin as the schema's super Admin (one `staff_bootstrap` row) and makes both demotions as that actor, since the Ticket 13 role rule refuses an Admin's role change by any other Admin with `409`.
