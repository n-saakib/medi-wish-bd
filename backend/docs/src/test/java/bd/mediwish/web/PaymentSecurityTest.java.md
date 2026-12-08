# `PaymentSecurityTest.java`

Source: [`src/test/java/bd/mediwish/web/PaymentSecurityTest.java`](../../../../../../../src/test/java/bd/mediwish/web/PaymentSecurityTest.java)

Ticket 27 U-B11: the two routes through the production filter chain without PostgreSQL. Matcher inventory (`GUEST_PAYMENT_START` in `GUEST_CHECKOUT_COMMANDS`; `USER_PAYMENT_START` in `PROTECTED_ROUTES` and `BEARER_COMMAND_ROUTES`, not in the placement or history matchers); the account route admits all four roles without CSRF and refuses anonymous with `401`; the guest route is anonymous but needs CSRF; both bodies are limited to 16 KiB before authentication; other methods and `/api/payments/sslcommerz/return` stay denied.
