# `RefundRouteSecurityTest.java`

Source: [`src/test/java/bd/mediwish/web/RefundRouteSecurityTest.java`](../../../../../../../src/test/java/bd/mediwish/web/RefundRouteSecurityTest.java)

Ticket 35 U-B7: the three refund routes through the production filter chain: matcher groups; the account route for every role and the staff route for Moderator and Admin (`401`/`403` bodies); the guest route needs the CSRF pair and never reads a Bearer token; body limits before (account, guest) and after (staff) authorization; trailing slashes, other methods and encoded paths stay denied.

Ticket 36 U-B7: the record route `POST /api/staff/orders/{orderId}/refund/record` joins the review route in `STAFF_ORDER_REFUND`: matcher placement, every role and anonymous/invalid actors (`401`, `403` for Customer and Delivery person, `200` for Moderator and Admin with no CSRF pair), the post-authorization body limit, and denied shapes (other methods, trailing slash, `/records`, `/record/extra`, encoded slash).
