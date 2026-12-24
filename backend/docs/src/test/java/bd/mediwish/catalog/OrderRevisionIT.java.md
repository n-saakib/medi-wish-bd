# `OrderRevisionIT.java`

Source: [`src/test/java/bd/mediwish/catalog/OrderRevisionIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/OrderRevisionIT.java)

Ticket 39 IT-39-01, IT-39-03, IT-39-05, IT-39-07, IT-39-09 and IT-39-10 on real PostgreSQL (`DiscountTestApi.start(3, ControlledNotificationProviders.class)`, `OutputCaptureExtension`), over HTTP and SQL. Source tags sit on each method. Expected amounts come from the accepted snapshot and literals.

- **The command:** Placed (pack to 2), Confirmed (plain line removed, by an Admin) and assigned Ready (both lines) Orders refuse "every line to zero" with `400`, then record the new quantities, saving, fee and total, keep accepted lines, `order_lines`, money fingerprint and status, and write one notice. Ready keeps its assignee.
- **Not revisable:** Out (also revised before dispatch, or with an open cancellation request), Failed, Delivered, Returned and the three kinds of Cancelled refuse a valid reduction and "every line to zero" with `409`; an extra key is `400` before the Order is read.
- **Order of checks:** unknown and malformed ids give one `404`; a bad type is `400` before the version, the version `409` before the content.
- **Only reductions:** increases, unchanged, unknown, repeated or removed lines, additions, price and unit keys; a 500-unit note and a note with a line break are accepted.
- **Views:** every reader shows the current figures; only staff see the `MARKUP` note; customer, guest and search answers name no note, staff member or request id; guest access is unchanged.
- **Review:** a change to a flagged line makes the Order pending (approved, pending, or flag switched off later), keeps the earlier approval and closes the pickup gate until the next approval; a change to unflagged lines keeps the approval.
- **Counts:** constant over lines, changes and revisions.
- **Notices:** one per accepted revision, Tracking Number only, sent once; a rejected send keeps the revision and counts in the signals; the out-for-delivery text asks for the revised payable.
- **Logs:** no note, actor, recipient, contents, Tracking Number or token.

The chain, cap, snapshot prices and replay are in [`OrderRevisionRegressionIT`](OrderRevisionRegressionIT.java.md). Callers, media types, the body bound and path shapes are `RouteAccessIT`; body values are `order/StaffOrderRequestsTest`.
