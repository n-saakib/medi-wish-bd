# `TrackingNumbersTest.java`

Source: [`src/test/java/bd/mediwish/order/TrackingNumbersTest.java`](../../../../../../../src/test/java/bd/mediwish/order/TrackingNumbersTest.java)

Ticket 25 U-B10 for [`TrackingNumbers`](../../../../../main/java/bd/mediwish/order/TrackingNumbers.java.md): numbers match `MW-XXXX-XXXX` over the Crockford alphabet without `I`, `L`, `O` or `U`, and a fixed-seed sequence is neither ordered nor incrementing. 2 tests.

Ticket 30 adds a `normalize` test: display forms are stripped and upper-cased; null, wrong shapes, `I`/`L`/`O`/`U` and non-ASCII look-alikes (written as escapes) are refused. 3 tests.

## Ticket 65 (Bangla default)

Ticket 65 U-B8: `TrackingNumbers.normalize` maps Bengali digits (`MW-৭K৩Q-৯২XD` gives `MW-7K3Q-92XD`) and still refuses `ſ`, a Bengali letter, Arabic-Indic digits, a short value and a trailing Bengali digit that overflows the shape. Red until Ticket 65 T4 (the production mapping) lands; the unchanged refusals pass today.
