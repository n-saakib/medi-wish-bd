# `MostSoldWindowTest.java`

Source: [`src/test/java/bd/mediwish/order/MostSoldWindowTest.java`](../../../../../../../src/test/java/bd/mediwish/order/MostSoldWindowTest.java)

Ticket 49 U-B1 (UT-49-01), written test-first: the pure date rules of `MostSoldWindow`, no Spring and no database. The business date is the Asia/Dhaka date of an instant (turning over at `18:00Z`); a run is due at or after `run-at` (`00:00` is due all day) when the stored date is null or earlier than today, and a later stored date skips; `of(D)` is exactly 30 x 24 h, `[D-30 00:00, D 00:00)` Dhaka, including month, year and leap-day boundaries. Expected instants are written out by hand. 3 tests.
