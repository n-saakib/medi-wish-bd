# `CheckoutSecurityIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CheckoutSecurityIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CheckoutSecurityIT.java)

Ticket 25 IT-8 (tag `security`): guest commands with a mismatched CSRF header, without a binding or with two bindings are `403 ACCESS_DENIED` with no binding echoed and nothing written; for guest and account, a marker as payment method or in `expectedTotal`, an unknown `userId` key and nesting 2,000 deep are `400` that echo nothing; under `OutputCaptureExtension`, placements and refusals leave no password, binding, address, Tracking Number or body word in the logs, which do hold the positive control. Callers, roles, a missing CSRF token and the 16 KiB bound are in [`RouteAccessIT`](RouteAccessIT.java.md). 3 tests.
