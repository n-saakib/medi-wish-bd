# `PublicCartServiceTest.java`

Source: [`src/test/java/bd/mediwish/catalog/PublicCartServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/PublicCartServiceTest.java)

Mockito tests of `PublicCartService.quote` (Ticket 23 U-B16 to U-B22): inactive, unpriced and unknown ids give identical UNAVAILABLE lines; lines keep request order, and the date, the Products and the prices are each read once, for one day returned as `pricedOn`; the discounted `EffectivePrice` sets the line price and money; an empty list reads no repository; main images are read once for the listed ids only; a listed Product whose price vanished is UNAVAILABLE. The SQL is proven by the cart ITs.
