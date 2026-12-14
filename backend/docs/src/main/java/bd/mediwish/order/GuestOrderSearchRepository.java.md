# `GuestOrderSearchRepository.java`

Source: [`src/main/java/bd/mediwish/order/GuestOrderSearchRepository.java`](../../../../../../../src/main/java/bd/mediwish/order/GuestOrderSearchRepository.java)

Ticket 44 native SQL in the caller's transaction. Every statement has `WHERE o.customer_user_id IS NULL`, so an account Order never matches, even with the same mobile or its own Tracking Number (D6). The optional `AND o.mobile = :mobile` and `AND o.tracking_number = :tracking` conditions are fixed fragments with bound values, never input text.

- `count(mobile, tracking)`: matching guest Orders; a `null` filter is not applied.
- `page(mobile, tracking, offset, limit)`: `placed_at DESC, id DESC`; `offset` is a `long`. Reads only `id`, `tracking_number`, `placed_at`, `recipient_name`, `mobile`, `status` and `original_total`; never the guest credentials, placement identity, customer or address.

The mobile-filtered page is ordered by `ix_orders_guest_mobile`; the Tracking Number filter uses `uk_orders_tracking`. Covered by `GuestOrderSearchIT` and `GuestOrderSearchPerformanceIT`.

Ticket 39: the list `total` is the current payable through the `rev` join of `RevisionSql`; the filters, order and statement count are unchanged.
