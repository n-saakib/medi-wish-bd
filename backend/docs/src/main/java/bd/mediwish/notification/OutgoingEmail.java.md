# `OutgoingEmail.java`

Source: [`src/main/java/bd/mediwish/notification/OutgoingEmail.java`](../../../../../../../src/main/java/bd/mediwish/notification/OutgoingEmail.java)

Public record `(to, subject, body, dedupeKey)` for one email: the owner's current email, the rendered subject and plain-text body, and the stable message id. `toString` shows only the dedupe key.
