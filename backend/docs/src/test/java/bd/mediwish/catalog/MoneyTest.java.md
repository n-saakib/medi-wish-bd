# `MoneyTest.java`

Source: [`src/test/java/bd/mediwish/catalog/MoneyTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/MoneyTest.java)

`Money.parse` on the public seam. Accepted Latin, Bengali and mixed digit amounts up to `9999999.99` are stored in Latin digits with two decimals, and amounts compare by value. Absent or blank text, zero, signs, scientific notation, separators, extra decimals or whole digits and other digit scripts are refused with `InvalidMoneyException` (Ticket 65 U-B8).
