# `MostSoldSecurityIT.java`

Source: [`src/test/java/bd/mediwish/catalog/MostSoldSecurityIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/MostSoldSecurityIT.java)

Ticket 49 E2E-49-16 (tag `security`), written test-first and modeled on `ReportSecurityIT`: the public read is the same for anonymous, Customer and staff, carries card keys only and ignores its query (an oversized URL is refused with a bounded answer); the staff read is `401` without, after sign-out or with an expired session, `403` for Customer and DeliveryPerson, `200` for Moderator and Admin, a demoted Moderator is `401` then `403`, and any query string, even a bare `?`, is `400 INVALID_REQUEST` with no ranking query run; the other methods are `403` without CSRF and `401` with it on both routes; path variants are `401` or the firewall's `400`; the logs hold no customer data, Tracking Number or token and show the one success line; and the handler inventory holds exactly the two `GET` routes, no run trigger.

Implementation run 2026-12-19: the bare `?` case of E2E-49-16d no longer goes through the HTTP client, which drops a trailing `?` and so sent the plain route (`200`); it is written to a socket by `MostSoldTestApi.staffBareQuery`, as `WorkQueueTestApi.socket` does for Ticket 48, and is `400 INVALID_REQUEST`.
