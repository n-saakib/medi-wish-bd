# `MostSoldPropertiesTest.java`

Source: [`src/test/java/bd/mediwish/order/MostSoldPropertiesTest.java`](../../../../../../../src/test/java/bd/mediwish/order/MostSoldPropertiesTest.java)

Ticket 49 U-B3 (UT-49-03a), written test-first: the compact-constructor rules of `MostSoldProperties` (`app.most-sold.*`). `run-at` is a whole-minute time (`03:00`, `00:00` and `23:00` with `PT1H` accepted; null and second or sub-second precision refused); `check-interval` is positive and at most one hour (`PT5M`, `PT1S`, `PT1H` accepted; zero, negative and longer refused); `run-at` is no later than midnight minus `check-interval` (`23:59` with `PT1M` accepted; `23:59` or `23:01` with `PT1H`, `23:59` with `PT2M` refused). Each refusal is a runtime exception at construction, so a bad configuration fails the start, and its message does not echo the value.
