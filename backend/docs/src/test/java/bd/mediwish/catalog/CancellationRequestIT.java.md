# `CancellationRequestIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CancellationRequestIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CancellationRequestIT.java)

Ticket 43 IT-43-01 to IT-43-05 and the log part of IT-43-07 on real PostgreSQL (`DiscountTestApi.start(3, ControlledNotificationProviders.class)`, `OutputCaptureExtension`), over HTTP and SQL; the contract, regression and security tags sit on each method. Every refusal writes nothing and is paired with an accepted command. Release 1 is COD only, so "no refund or fee" is asserted as no `refund_requests` and no `cod_collections` row.

- **Own rows only:** a request by the Moderator who also confirmed the Order and three notes (two Moderators and an Admin) on an Out Order, and a request and a note on a Failed Order, change the version and their own rows: no status, History, outbox, assignment, money or catalog change, and the failure note stays. After the Moderator is demoted the request, the notes, the confirmation and a revision they made on another Order still name them.
- **Refusals:** Placed, Confirmed, Ready, Delivered, Returned, Cancelled, a second request (Out and Failed, either reason), a version that is not current, and a collected Order with a pending refund request are `409` with nothing written or reversed.
- **Order of checks:** body `400`, then the Order `404` (unknown and malformed ids answer as the staff detail does), then state and version `409`, on both routes; one bad note, reason and extra key over HTTP; a 500-unit astral note and a note with a line break are accepted.
- **Note refusals:** no request, after Delivered or Returned, a stale version and the 21st note.
- **Outcomes:** a requested parcel delivered anyway keeps the fingerprint until Delivered, takes the normal collection of the payable and leaves no refund; a failed attempt keeps the request open. A requested parcel returned from Out writes one status row and one `ORDER_RETURNED`, no money row, and is in no cash queue. Out without a request cannot be returned; a request on a Failed Order survives the retry.
- **Views:** exact staff, queue and delivery keys, the `MARKUP` note literal for staff; customers and guests see only `REQUESTED` and cannot cancel by themselves; no customer, guest or delivery answer names the reason, note, actor or request id.
- **Logs:** no note, recipient, contact, line name, Tracking Number or token.

Callers, roles, media types, the body bound and path shapes are `RouteAccessIT`; body values are `order/StaffOrderRequestsTest`; statement counts are [`CancellationRequestPerformanceIT`](CancellationRequestPerformanceIT.java.md); races and recovery are [`CancellationRequestConcurrencyIT`](CancellationRequestConcurrencyIT.java.md).
