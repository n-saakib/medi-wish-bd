# `CancellationIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CancellationIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CancellationIT.java)

Ticket 38 IT-38-01, 02, 04 b-f, 05, 07 and 09 on the cancel commands (tag `integration`; methods also `contract`, `regression`, `security` or `performance`; `OutputCaptureExtension`). Each test starts from the default cutoff with an empty audit table. The cutoff setting is [`CancellationCutoffIT`](CancellationCutoffIT.java.md); caller, role, media type, body limit and path rules of the routes are [`RouteAccessIT`](RouteAccessIT.java.md).

- **Matrix** (`theEligibilityMatrix...`). One table of cutoff rounds: the last accepted and first refused status for customer, guest and staff. Accepted cells check the status row, version + 1, one `ORDER_CANCELLED` and unchanged money, lines and catalog; refused customers and guests get one `409` naming no status or cutoff; a widened cutoff never reopens a dispatched or closed Order.
- **Commands.** The owner and the guest cancel Placed and Confirmed; staff cancel Placed, Confirmed and Ready with a stripped 500-unit reason; a stale version is `409`, a customer body with a `version`, a 501-unit reason or an extra key is `400`.
- **Views.** Exact keys; no reason, actor or cutoff in account and guest views; markup stays literal and staff-only.
- **Interplay.** A pending review does not block and a rejection stays `ORDER_REJECTED`; a cancelled Order leaves the delivery list and refuses later commands.
- **Denied paths.** Another owner's, an unknown and a malformed id answer the same `404`; guest cancel without, with a tampered, expired or revoked cookie or with Bearer only is `401`, without CSRF `403`.
- **Logs and counts.** No reason, actor, contact, line name, Tracking Number or token in the log; statement counts constant across cutoffs; customer payloads hold no private key.
- **Notices and replay.** Exact SMS and email texts, sent once, none for refusals or a rejection; a failed send keeps the cancellation; a placement replay after Confirm or cancellation answers the stored status.
