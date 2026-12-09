# `AlertBookTest.java`

Source: [`src/test/java/bd/mediwish/monitoring/AlertBookTest.java`](../../../../../../../src/test/java/bd/mediwish/monitoring/AlertBookTest.java)

Ticket 53 U-53-02 for `AlertBook`, the E11 dedupe state machine: OK to FIRING queues one notice per recipient with a unique dedupe key; staying FIRING sends nothing; FIRING to OK queues one RESOLVED notice per recipient whose FIRING notice was accepted (an unsent FIRING notice is dropped); an unaccepted notice is due again with the same key; alerts are independent; a reopened alert is a new episode with new keys; an earlier episode's unsent RESOLVED notice is due before the reopened FIRING notice; without recipients the alert is tracked but nothing is queued. 8 tests.
