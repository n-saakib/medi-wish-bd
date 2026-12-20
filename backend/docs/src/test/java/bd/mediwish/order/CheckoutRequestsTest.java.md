# `CheckoutRequestsTest.java`

Source: [`src/test/java/bd/mediwish/order/CheckoutRequestsTest.java`](../../../../../../../src/test/java/bd/mediwish/order/CheckoutRequestsTest.java)

Ticket 25 U-B1 to U-B4 for [`CheckoutRequests`](../../../../../main/java/bd/mediwish/order/CheckoutRequests.java.md): minimal guest and account bodies with 1 and 50 lines parse; unknown keys (`price`, `userId`), bad or upper-case ids, a payment method other than `COD`, 0 or 51 lines, duplicate Products and quantities 0 or 100 are refused; `expectedTotal` must be a two-decimal string; exactly one address source, no `savedAddressId` for a guest, and manual addresses normalized and validated by the address book rules. 4 tests.

Ticket 32 adds the optional guest email: normalized (trim, lower case), a 254-character edge, blank as absent, invalid strings and non-string nodes refused, and any `email` on an account body refused.

## Ticket 65 (Bangla default)

Ticket 65 U-B8 (inverted case 3): a Bengali-digit delivery mobile of 11 digits parses and is stored in Latin digits (`01712345678`); 10 or 12 digits, a Bengali letter, `ſ`, a `+880` form and the existing bad shapes are still refused. Red until Ticket 65 T4 (the production mapping) lands; the unchanged refusals pass today.
