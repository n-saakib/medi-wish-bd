# `ReportSecurityTest.java`

Source: [`src/test/java/bd/mediwish/web/ReportSecurityTest.java`](../../../../../../../src/test/java/bd/mediwish/web/ReportSecurityTest.java)

Ticket 50 U-B3, written test-first: the report routes through the production filter chain without PostgreSQL. `GET` is for Admin and Moderator, other methods are `403` without CSRF and `401` with it, other paths stay denied, and the handler is not reached before authorization.

Ticket 51 U-B7 (deliberate edit, `@cross-50-51`): `STAFF_REPORT_READS` now matches both `GET .../summary` and `GET .../summary/export`; every other method (HEAD included) and `/summary/export/` and `/summary/export/x` do not match and are `401`; the HEAD answer also carries `WWW-Authenticate: Bearer`. The probe controller also maps the export paths so allowed requests reach a handler and are counted.
