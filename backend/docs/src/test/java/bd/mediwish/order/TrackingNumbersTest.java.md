# `TrackingNumbersTest.java`

Source: [`src/test/java/bd/mediwish/order/TrackingNumbersTest.java`](../../../../../../../src/test/java/bd/mediwish/order/TrackingNumbersTest.java)

Ticket 25 U-B10 for [`TrackingNumbers`](../../../../../main/java/bd/mediwish/order/TrackingNumbers.java.md): numbers match `MW-XXXX-XXXX` over the Crockford alphabet without `I`, `L`, `O` or `U`, and a fixed-seed sequence is neither ordered nor incrementing. 2 tests.

Ticket 30 adds a `normalize` test: display forms are stripped and upper-cased; null, wrong shapes, `I`/`L`/`O`/`U` and non-ASCII look-alikes (written as escapes) are refused. 3 tests.
