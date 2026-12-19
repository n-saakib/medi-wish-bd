# `AccountClosureView.java`

Source: [`src/main/java/bd/mediwish/closure/AccountClosureView.java`](../../../../../../../src/main/java/bd/mediwish/closure/AccountClosureView.java)

The closure answer of both routes (Ticket 46): record `(state, requestedAt, openItems)`, serialized as exactly those three keys. `state` is `ACTIVE` or `CLOSURE_REQUESTED`; `requestedAt` is the stored request time at microsecond precision, `null` while active and for a closing account set outside the request (older fixtures); `openItems` is always a number (the count of open Orders). No Order identifier, password or personal data is returned.
