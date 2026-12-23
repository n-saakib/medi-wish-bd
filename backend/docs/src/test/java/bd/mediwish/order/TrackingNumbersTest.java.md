# `TrackingNumbersTest.java`

Source: [`src/test/java/bd/mediwish/order/TrackingNumbersTest.java`](../../../../../../../src/test/java/bd/mediwish/order/TrackingNumbersTest.java)

Ticket 25 U-B10, Ticket 30 D7 and Ticket 65 U-B8 for [`TrackingNumbers`](../../../../../main/java/bd/mediwish/order/TrackingNumbers.java.md): numbers match `MW-XXXX-XXXX` over the Crockford alphabet without `I`, `L`, `O` or `U`, and a fixed-seed sequence is neither repeated nor ordered; `normalize` strips, upper-cases and maps Bengali digits, and refuses null, wrong shapes (too short, too long, wrong prefix, inner space, missing dash), `I`/`L`/`O`/`U`, `ſ` and other non-ASCII look-alikes, Bengali letters and Arabic-Indic digits. 2 tests.
