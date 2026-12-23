# `PlacementFingerprintTest.java`

Source: [`src/test/java/bd/mediwish/order/PlacementFingerprintTest.java`](../../../../../../../src/test/java/bd/mediwish/order/PlacementFingerprintTest.java)

Ticket 25 U-B5 for [`PlacementFingerprint`](../../../../../main/java/bd/mediwish/order/PlacementFingerprint.java.md): identical requests share a fingerprint and every single change (mode, line, quantity, order, address field, saved id, total) gives another, including text moved from one address field to the next; trailing spaces and upper-case ids normalize to the same value. Ticket 32 fixes the pre-032 vector of a guest manual placement without an email and checks that only a given email changes the fingerprint. 3 tests.
