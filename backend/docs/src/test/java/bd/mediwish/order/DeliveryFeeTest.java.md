# `DeliveryFeeTest.java`

Source: [`src/test/java/bd/mediwish/order/DeliveryFeeTest.java`](../../../../../../../src/test/java/bd/mediwish/order/DeliveryFeeTest.java)

Ticket 25 U-B18 for [`DeliveryFee`](../../../../../main/java/bd/mediwish/order/DeliveryFee.java.md): a missing, blank, negative, three-decimal, non-numeric or over-bound value fails with the rule message and no value echoed; valid values (`0.00`, `17`, `17.2`, `17.25`, `9999999.99`) are served at scale 2. 2 tests.
