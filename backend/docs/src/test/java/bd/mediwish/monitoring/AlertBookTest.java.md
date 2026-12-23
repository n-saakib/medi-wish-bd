# `AlertBookTest.java`

Source: [`src/test/java/bd/mediwish/monitoring/AlertBookTest.java`](../../../../../../../src/test/java/bd/mediwish/monitoring/AlertBookTest.java)

`AlertBook`, the alert dedupe state machine (Ticket 53 U-53-02). One alert queues one FIRING notice per recipient and, once it clears, one RESOLVED notice, with no reminder. An unaccepted notice is due again with the same key; alerts are independent; a clear drops unsent FIRING notices and resolves only for recipients who accepted one; an earlier episode's unsent RESOLVED notice is due before the reopened FIRING notice, and each notice has its own key.
