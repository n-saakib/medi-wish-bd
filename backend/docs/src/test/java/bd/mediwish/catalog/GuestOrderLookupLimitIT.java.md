# `GuestOrderLookupLimitIT.java`

Source: [`src/test/java/bd/mediwish/catalog/GuestOrderLookupLimitIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/GuestOrderLookupLimitIT.java)

Ticket 30 IT-3: after a restart with lowered limits, the third lookup of one Tracking Number from one address is refused even with the right password, and the fourth lookup from one address is refused on any Tracking Number (`429 TOO_MANY_ATTEMPTS`, no cookie). 2 tests.
