# `StoreSettingsSecurityTest.java`

Source: [`src/test/java/bd/mediwish/web/StoreSettingsSecurityTest.java`](../../../../../../../src/test/java/bd/mediwish/web/StoreSettingsSecurityTest.java)

Ticket 32 U1 for the Admin option routes through the production filter chain without PostgreSQL: the matchers, Admin `200` and Moderator, Customer and Delivery Person `403` and anonymous or invalid `401` on both GET and PUT, the Bearer PUT without CSRF, and the 16 KiB body limit applied only after authorization. A probe handler stands in for the controller. 3 tests.

Ticket 38 U-B8: the cancellation cutoff route sits in the same matchers and gets the same Admin-only, CSRF-exempt, post-authorization body-limit answers.
