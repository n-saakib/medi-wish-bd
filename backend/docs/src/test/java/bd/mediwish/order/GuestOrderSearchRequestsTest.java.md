# `GuestOrderSearchRequestsTest.java`

Source: [`src/test/java/bd/mediwish/order/GuestOrderSearchRequestsTest.java`](../../../../../../../src/test/java/bd/mediwish/order/GuestOrderSearchRequestsTest.java)

Ticket 44 U1 for [`GuestOrderSearchRequests`](../../../../../main/java/bd/mediwish/order/GuestOrderSearchRequests.java.md): each filter alone, together, absent or explicit `null`; the accepted mobile forms (`+880 1711-000000` and others) map to the stored eleven digits and refused forms (wrong length, letters, misplaced `+`, `.`, `()`, non-ASCII digits) are `400`; the 32-accepted and 33-refused length limit for both filters; every other body (bad Tracking Number, non-string or blank filter, unknown key, bad page, non-object) is `400`.

Ticket 65 U-B8: the search mobile and Tracking Number map Bengali digits to the stored Latin form; 10 or 12 digits, a Bengali letter, `ſ`, Arabic-Indic digits and other non-ASCII text are refused.
