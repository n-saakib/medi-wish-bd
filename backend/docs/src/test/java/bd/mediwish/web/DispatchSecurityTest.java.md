# `DispatchSecurityTest.java`

Source: [`src/test/java/bd/mediwish/web/DispatchSecurityTest.java`](../../../../../../../src/test/java/bd/mediwish/web/DispatchSecurityTest.java)

Ticket 40 route security through the production filter chain with a probe controller, without PostgreSQL (same harness as [`StaffOrderSecurityTest`](StaffOrderSecurityTest.java.md)):

- Matchers: ready and assignment in `STAFF_ORDER_DISPATCH`, the picker in `STAFF_DELIVERY_PEOPLE`, the list in `DELIVERY_ORDER_READS`, pickup in `DELIVERY_ORDER_PICKUP`; all protected, the three commands Bearer commands; no staff pickup, unassign, trailing slash or other method matches.
- Actor matrix: anonymous or invalid `401`; Customer `403` everywhere; DeliveryPerson `403` on staff routes and allowed on delivery routes; Moderator and Admin allowed on all. Every answer is `no-store` with a request id and no cookie.
- The command bodies are bounded (16 KiB) only after authorization.
- Other methods and path shapes stay denied (`401` reads, `403` commands).

Ticket 41 (U-B7): the five outcome routes join the matcher, role matrix, body-limit and denied-path checks (staff routes Moderator and Admin; delivery routes DeliveryPerson, Moderator and Admin).
