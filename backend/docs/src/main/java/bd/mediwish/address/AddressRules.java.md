# AddressRules.java

Source: [AddressRules.java](../../../../../../../src/main/java/bd/mediwish/address/AddressRules.java)

Pure normalization rejects controls and line separators before trimming, checks trimmed lengths before collapsing ASCII spaces, and permits only an optional label. The code cap is three. Successor preserves PostgreSQL creation/id order. Dhaka calendar week and month windows are half-open; configured limits enforce both periods and remaining allowance clamps at zero.

Ticket 65: `validate` maps Bengali digits in the mobile to Latin before the length and `IdentifierFormats.isMobile` checks, so the address book and the checkout delivery address (which reaches this method through `CheckoutRequests.address`) store the Latin 11 digits. Address lines, labels, names and the city are never mapped.
