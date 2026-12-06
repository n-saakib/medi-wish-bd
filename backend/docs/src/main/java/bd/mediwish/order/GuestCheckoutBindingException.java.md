# `GuestCheckoutBindingException.java`

Source: [`src/main/java/bd/mediwish/order/GuestCheckoutBindingException.java`](../../../../../../../src/main/java/bd/mediwish/order/GuestCheckoutBindingException.java)

Signal that a guest placement did not carry exactly one usable `MW_GUEST_CHECKOUT` cookie (Ticket 25). `ApiExceptionHandler` answers `403 ACCESS_DENIED`, the same code as a missing CSRF token, before the body is parsed.
