# `CheckoutRequestsTest.java`

Source: [`src/test/java/bd/mediwish/order/CheckoutRequestsTest.java`](../../../../../../../src/test/java/bd/mediwish/order/CheckoutRequestsTest.java)

Ticket 25 U-B1 to U-B4 for [`CheckoutRequests`](../../../../../main/java/bd/mediwish/order/CheckoutRequests.java.md): minimal guest and account bodies with 1 and 50 lines parse; unknown keys (`price`, `userId`), bad or upper-case ids, a payment method other than `COD`, 0 or 51 lines, duplicate Products and quantities 0 or 100 are refused; `expectedTotal` must be a two-decimal string; exactly one address source, no `savedAddressId` for a guest, and manual addresses normalized and validated by the address book rules.

Ticket 32: the optional guest email is normalized (trim, lower case), with a 254-character edge and blank as absent; invalid strings and non-string nodes are refused, and so is any `email` on an account body.

Ticket 65 U-B8: an 11-digit Bengali delivery mobile is stored in Latin digits; 10 or 12 digits, a Bengali letter, `ſ`, a `+880` form and the other bad shapes are refused. 5 tests.
