# `CodCollectionRulesTest.java`

Source: [`src/test/java/bd/mediwish/order/CodCollectionRulesTest.java`](../../../../../../../src/test/java/bd/mediwish/order/CodCollectionRulesTest.java)

Ticket 42 U-B1 over `CodCollectionRules`: every status for `record` (only `DELIVERED` with nothing active at the expected version is `OK`); `voidable` only with an active collection at the expected version; the time bounds (the floored pickup minute and `now` accepted, one microsecond outside either refused, no pickup time refused); the note rule with payable 316.00 (equal amounts at any scale need no note, a differing amount without a note is `INVALID`); and the `figures` table (none, 316.00, 300.00, 3160.00 → excess 2844.00) plus a sweep checking scale 2, `0 ≤ excess ≤ collected` and no excess at or below the payable total; `Figures.toString()` holds the state and no amount (D18).
