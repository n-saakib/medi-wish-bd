# `CheckoutSecurityIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CheckoutSecurityIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CheckoutSecurityIT.java)

Ticket 25 IT-8 (tag `security`): anonymous, forged and role-change-revoked Bearer tokens are `401` with nothing written, and Customer, Delivery Person, Moderator and Admin may each place; guest commands without the CSRF pair, with a mismatched token, without a binding or with two bindings are `403 ACCESS_DENIED`; oversized and malformed bodies are bounded `400`s that echo nothing; under `OutputCaptureExtension`, placements and refusals leave no password, binding, address, Tracking Number or body word in the logs, which do hold the positive control. 4 tests.
