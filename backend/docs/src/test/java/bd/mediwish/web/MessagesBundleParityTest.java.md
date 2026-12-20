# `MessagesBundleParityTest.java`

Source: [`src/test/java/bd/mediwish/web/MessagesBundleParityTest.java`](../../../../../../../src/test/java/bd/mediwish/web/MessagesBundleParityTest.java)

## Purpose and test boundary

Ticket 65 U-B3 and U-B4 on `messages.properties` and `messages_bn.properties`, read as UTF-8 without a context. U-B4: the Bengali file holds exactly the 33 `error.*` keys of the English file; each message is non-blank, Bengali script, at most 200 characters, with the same MessageFormat arity and no doubled apostrophe (the messages take no arguments, so Spring returns them as written); none of the `notification.`, `guestPasswordEmail.` or `monitoring.` keys is translated and those keys remain in English. The checker is itself tested with mutated copies (a missing, extra, blank, Latin, wrong-arity, malformed, doubled-apostrophe and translated-notification entry), each reported by key. U-B3: with the JVM default set to `bn-BD`, `en-US`, `fr-FR`, `ja-JP` or root (restored in `finally`), a message source configured like Boot (UTF-8, no system-locale fallback) gives English for English, root and French requests and Bengali for `bn`.

## Verification

Red until T4 adds `messages_bn.properties`; the English-only checks pass today.
