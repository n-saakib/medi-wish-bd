# `GuestOrderSearchRegressionIT.java`

Source: [`src/test/java/bd/mediwish/catalog/GuestOrderSearchRegressionIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/GuestOrderSearchRegressionIT.java)

Ticket 44 R1 (C11), tagged `integration`, `regression`, `security`: no anonymous or Customer route returns Orders by mobile. Guest tracking still needs the Tracking Number and password; My orders lists only the customer's own Order and refuses a `mobile` parameter; the staff search is `403` for a Customer and `401` for anonymous; and the handler inventory for `guest-orders` paths is exactly the search, the guest checkout route and the three Ticket 30 routes.

Ticket 32 extends the exact `guest-orders` route inventory with `POST /api/checkout/guest-orders/password-email`, the guest's own send, not a staff route.

Ticket 38 extends the exact `guest-orders` route inventory with `POST /api/guest-orders/current/cancel`, the guest's own cancel, not a staff route.

Ticket 35 (W21): the guest-orders route inventory gains `POST /api/guest-orders/current/refund-request`, the guest's own refund request (not a staff route).
