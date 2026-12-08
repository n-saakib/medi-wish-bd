# `CheckoutRequestsTest.java`

Source: [`src/test/java/bd/mediwish/order/CheckoutRequestsTest.java`](../../../../../../../src/test/java/bd/mediwish/order/CheckoutRequestsTest.java)

Ticket 25 U-B1 to U-B4 for [`CheckoutRequests`](../../../../../main/java/bd/mediwish/order/CheckoutRequests.java.md): minimal guest and account bodies with 1 and 50 lines parse; unknown keys (`price`, `userId`), bad or upper-case ids, a payment method other than `COD`, 0 or 51 lines, duplicate Products and quantities 0 or 100 are refused; `expectedTotal` must be a two-decimal string; exactly one address source, no `savedAddressId` for a guest, and manual addresses normalized and validated by the address book rules. 4 tests.

Ticket 32 adds the optional guest email: normalized (trim, lower case), a 254-character edge, blank as absent, invalid strings and non-string nodes refused, and any `email` on an account body refused.
## Ticket 27 online payment start

U-B5: `ONLINE` is accepted (and `COD` parsed); `online`, `CARD`, `Cod`, ` ONLINE`, blank, a number and a missing key are refused.
