# `DiscountRequestsTest.java`

Source: [`src/test/java/bd/mediwish/catalog/DiscountRequestsTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DiscountRequestsTest.java)

## Purpose and test boundary

Ticket 65 U-B8 for the Discount create and update bodies, parsed from JSON by `DiscountRequests` without a context. A `PERCENTAGE` value maps Bengali digits before the whole-number rule (`১০` gives 10, `৯৯` gives 99); a `FLAT` amount maps them before the money rule (`১০৪০.৫০` gives `1040.50`). Every refusal is shown with a Latin and a Bengali counterpart so the mapping never loosens a bound: `0`, `100`, `1.5`, a leading zero, a letter, three decimals and a zero flat amount stay invalid in both scripts.

## Verification

The Bengali acceptance cases are red until T4 maps digits in the Discount parser; the refusals pass today.
