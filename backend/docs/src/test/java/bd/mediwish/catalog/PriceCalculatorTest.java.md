# `PriceCalculatorTest.java`

Source: [`src/test/java/bd/mediwish/catalog/PriceCalculatorTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/PriceCalculatorTest.java)

One table of candidate lists for the pure price boundary, expected values as literals: the accepted worked examples 1 to 18 (greatest saving without stacking, tie order, date window, ended Discount, rounding, the largest price at 99 percent), another Product's Discount, a Product moved to another Category, no candidate and a winner in the middle of three. Each row checks the price, the saving, the winning Discount and that the price stays within the MRP.

Worked example 13 requires `IllegalStateException` when the stored Selling Price exceeds the MRP.
