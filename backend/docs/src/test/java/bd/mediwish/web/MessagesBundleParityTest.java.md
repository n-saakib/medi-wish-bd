# `MessagesBundleParityTest.java`

Source: [`src/test/java/bd/mediwish/web/MessagesBundleParityTest.java`](../../../../../../../src/test/java/bd/mediwish/web/MessagesBundleParityTest.java)

## Purpose and test boundary

Ticket 65 U-B4 on `messages.properties` and `messages_bn.properties`, read as UTF-8 without a context. The Bengali file holds exactly the `error.*` keys of the English file; each message is non-blank, Bengali script, at most 200 characters, with the same MessageFormat arity and no doubled apostrophe (the messages take no arguments, so Spring returns them as written); none of the `notification.`, `guestPasswordEmail.` or `monitoring.` keys is translated and no English value holds Bengali script. The checker is itself tested with mutated copies (a missing, extra, blank, Latin, wrong-arity, malformed, doubled-apostrophe and translated-notification entry), each reported by key.

## Verification

Passing since Ticket 65 T4 added `messages_bn.properties`.
