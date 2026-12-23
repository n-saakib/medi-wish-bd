# `DiscountRequestsTest.java`

Source: [`src/test/java/bd/mediwish/catalog/DiscountRequestsTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DiscountRequestsTest.java)

Ticket 65 U-B8 for the Discount create and update bodies, parsed from JSON without a context. A `PERCENTAGE` or `FLAT` value typed in Bengali digits reads like its Latin form (`১০৪০.৫০` gives `1040.50`). Every refusal has a Latin and a Bengali row, so the mapping never loosens a bound; a bad percentage is `InvalidCatalogException` and a bad flat amount is the money parser's `InvalidMoneyException`.
