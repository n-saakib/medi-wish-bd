# `CheckoutPricing.java`

Source: [`src/main/java/bd/mediwish/order/CheckoutPricing.java`](../../../../../../../src/main/java/bd/mediwish/order/CheckoutPricing.java)

Pure Order pricing (Ticket 25). `price(lines, listed, prices, deliveryFee, expectedTotal)` turns one pricing snapshot into a `PricedOrder`:

- `LineSnapshot` per requested line, in request order: the item reference, name, generic name, sale unit, `requireValidation`, quantity, selling price, MRP, unit price and saving, the applied Discount (id, target type, kind, value; all `null` without one) and `lineTotal = unitPrice x quantity`.
- `items` is the sum of line totals, `saving` the sum of unit saving x quantity (the cart summary rules), `deliveryFee` the fee at scale 2, and `total = items + deliveryFee`. `pricedOn` is the effective-price date.

A Product that is missing, inactive or without an effective price, or a total that differs from `expectedTotal` (`compareTo`), throws `CheckoutChangedException`. The inactive check repeats the service's listing filter on purpose.
