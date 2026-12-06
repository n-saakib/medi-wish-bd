# `CheckoutFreshnessIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CheckoutFreshnessIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CheckoutFreshnessIT.java)

Ticket 25 IT-5: a price change, a Discount starting or ending, a deactivated, unpriced or unknown Product, a tampered total, and an account cart changed in another tab are each `409 CHECKOUT_CHANGED` with every Order table unchanged (fingerprint taken before the call) and the cart kept; the same placement id then succeeds at the new total. A placed Order's rows stay byte-equal after its Product is repriced, renamed and deactivated. 5 tests.
