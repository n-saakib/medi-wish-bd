# `CheckoutAddressIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CheckoutAddressIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CheckoutAddressIT.java)

Ticket 25 IT-7: the saved address is copied, so editing or deleting it later leaves the Order unchanged; another User's or an unknown address id is `404` with nothing written; saving the delivery address after placement is refused with `ADDRESS_BOOK_FULL` for a full book and `ADDRESS_CHANGE_LIMIT_REACHED` once the weekly limit is used, and the Order rows stay unchanged. 3 tests.
