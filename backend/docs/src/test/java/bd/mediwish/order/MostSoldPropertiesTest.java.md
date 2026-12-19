# `MostSoldPropertiesTest.java`

Source: [`src/test/java/bd/mediwish/order/MostSoldPropertiesTest.java`](../../../../../../../src/test/java/bd/mediwish/order/MostSoldPropertiesTest.java)

Ticket 49 U-B3 (UT-49-03a), written test-first: the compact-constructor rules of `MostSoldProperties` (`app.most-sold.*`). `run-at` is a whole-minute time (`03:00` and `00:00` accepted; null and second or sub-second precision refused); `check-interval` is positive and at most one hour (`PT5M`, `PT1S`, `PT1H` accepted; zero, negative and longer refused). Each refusal is a runtime exception at construction, so a bad configuration fails the start, and its message does not echo the value.
