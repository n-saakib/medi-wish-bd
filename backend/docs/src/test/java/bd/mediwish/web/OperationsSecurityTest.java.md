# `OperationsSecurityTest.java`

Source: [`src/test/java/bd/mediwish/web/OperationsSecurityTest.java`](../../../../../../../src/test/java/bd/mediwish/web/OperationsSecurityTest.java)

Ticket 53 U-53-10: the 4.1 route and role matrix through the production [`SecurityConfiguration`](../../../../../main/java/bd/mediwish/web/SecurityConfiguration.java.md) chain with a stub controller in place of Actuator. `GET /actuator/health`, `/actuator/metrics` and `/actuator/metrics/{name}` are in `OPERATIONS_DIAGNOSTICS` and `PROTECTED_ROUTES` (GET only); anonymous and a revoked session `401 AUTHENTICATION_REQUIRED`, Customer and Delivery Person `403 ACCESS_DENIED`, Moderator and Admin `200` (OQ1, owner decision 2026-12-09); other actuator paths `401` even with an Admin token; the liveness and readiness probes stay public; `POST`/`DELETE` are `401` or `403`. Malformed metric tags are IT-53-11. 6 tests.
