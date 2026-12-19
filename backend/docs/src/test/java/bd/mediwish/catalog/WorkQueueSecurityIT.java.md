# `WorkQueueSecurityIT.java`

Source: [`src/test/java/bd/mediwish/catalog/WorkQueueSecurityIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/WorkQueueSecurityIT.java)

Ticket 48 IT-48-06 (security) and the R1 API check (regression): the work-queue route through the real server. Anonymous, signed-out, expired, Customer and Delivery person are refused (every test Customer is registered before the table snapshot, so the no-write comparison covers only the refused reads); demotion and a closure-requested Moderator; the query matrix including a bare `?` over a raw socket; an over-long query; other methods with and without CSRF; other path shapes; the handler inventory (one `GET`); and the logs carry no body, with a positive control that the response log line exists.
