# `RefundRouteSecurityTest.java`

Source: [`src/test/java/bd/mediwish/web/RefundRouteSecurityTest.java`](../../../../../../../src/test/java/bd/mediwish/web/RefundRouteSecurityTest.java)

Ticket 35 U-B7: the three refund routes through the production filter chain: matcher groups; the account route for every role and the staff route for Moderator and Admin (`401`/`403` bodies); the guest route needs the CSRF pair and never reads a Bearer token; body limits before (account, guest) and after (staff) authorization; trailing slashes, other methods and encoded paths stay denied.
