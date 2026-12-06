# `CheckoutPricingTest.java`

Source: [`src/test/java/bd/mediwish/order/CheckoutPricingTest.java`](../../../../../../../src/test/java/bd/mediwish/order/CheckoutPricingTest.java)

Ticket 25 U-B6 to U-B9 for [`CheckoutPricing`](../../../../../main/java/bd/mediwish/order/CheckoutPricing.java.md): each line copies every Product, price and Discount value in request order (null Discount fields without one); totals follow the cart summary rules and may exceed the per-Product price bound; a missing, inactive or unpriced Product or a different `expectedTotal` is `CheckoutChangedException`. 3 tests.
