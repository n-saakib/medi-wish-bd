# `DiagnosticsAccessIT.java`

Source: [`src/test/java/bd/mediwish/health/DiagnosticsAccessIT.java`](../../../../../../../src/test/java/bd/mediwish/health/DiagnosticsAccessIT.java)

Ticket 53 access over real HTTP and PostgreSQL, one application per class (monitor off). IT-53-11: for the three diagnostics routes, anonymous, forged, expired, revoked and role-API-demoted tokens are `401` (the demoted reader is a Moderator: a plain Admin may change only non-Admin roles), Customer and Delivery Person `403`, Moderator and Admin read (OQ1); `POST`/`DELETE` are `401` or `403`; an unknown metric and unmatched `tag` values are Actuator `404`, a `tag` without a colon `400` under 512 bytes, and no tag value is echoed. R-53-02: actuator tooling, `/v3/api-docs`, `/dashboard` and `/jobrunr` are `401` for anonymous, Customer, Moderator and Admin. S-53-03 (sanity): health refuses anonymous and Customer with bounded envelopes; a Moderator reads it with the `operations` component. 4 tests.
