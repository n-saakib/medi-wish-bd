# `PlacementFingerprintTest.java`

Source: [`src/test/java/bd/mediwish/order/PlacementFingerprintTest.java`](../../../../../../../src/test/java/bd/mediwish/order/PlacementFingerprintTest.java)

Ticket 25 U-B5 for [`PlacementFingerprint`](../../../../../main/java/bd/mediwish/order/PlacementFingerprint.java.md): identical requests share a fingerprint and every single change (mode, line, quantity, order, address field, saved id, total) gives another; moving text between two address fields differs; trailing spaces and upper-case ids normalize to the same value. 3 tests.

Ticket 32 fixes the pre-032 vector of a guest manual placement without an email and checks that only a given email changes the fingerprint.
## Ticket 27 online payment start

U-B4: `ONLINE` changes the fingerprint, and a pinned golden value proves the COD fingerprint is byte-identical to Ticket 25's (`v1|MODE|COD|...`).
