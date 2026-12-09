# `GuestOrderSearchIT.java`

Source: [`src/test/java/bd/mediwish/catalog/GuestOrderSearchIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/GuestOrderSearchIT.java)

Ticket 44 IT C1 to C7, C10 and C12 on real PostgreSQL over HTTP, with guest and account Orders seeded by SQL (`seedOrder`, shared with the other Ticket 44 ITs): the newest-first unfiltered list without account Orders; mobile (typed in several forms) and Tracking Number filters, an account Order never found; exact projection keys and no credential in the search or the staff detail; Moderator equals Admin, Customer and DeliveryPerson `403`, anonymous `401`, a demoted Moderator `401` then `403`; pages of 20 with the real total; bounded `400`, `415`; the captured log holds no mobile or Tracking Number; and a shifted row between two pages without an error.

Ticket 37 (cross-44-37): a rejected guest Order is found with status `CANCELLED` and the same keys, without the reason.
