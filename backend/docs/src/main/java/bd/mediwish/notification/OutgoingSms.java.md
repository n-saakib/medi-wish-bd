# `OutgoingSms.java`

Source: [`src/main/java/bd/mediwish/notification/OutgoingSms.java`](../../../../../../../src/main/java/bd/mediwish/notification/OutgoingSms.java)

Public record `(to, text, dedupeKey)`: the Order's delivery mobile, the rendered English text and the delivery's stable message id (the same on every attempt). `toString` shows only the dedupe key, so a logged value never carries the mobile or the text.
