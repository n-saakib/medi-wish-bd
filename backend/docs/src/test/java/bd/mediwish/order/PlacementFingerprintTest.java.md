# `PlacementFingerprintTest.java`

Source: [`src/test/java/bd/mediwish/order/PlacementFingerprintTest.java`](../../../../../../../src/test/java/bd/mediwish/order/PlacementFingerprintTest.java)

Ticket 25 U-B5 for [`PlacementFingerprint`](../../../../../main/java/bd/mediwish/order/PlacementFingerprint.java.md): identical requests share a fingerprint and every single change (mode, line, quantity, order, address field, saved id, total) gives another; moving text between two address fields differs; trailing spaces and upper-case ids normalize to the same value. 3 tests.
