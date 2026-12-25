# `GuestPlacementLimiterTest.java`

Source: [`src/test/java/bd/mediwish/order/GuestPlacementLimiterTest.java`](../../../../../../../src/test/java/bd/mediwish/order/GuestPlacementLimiterTest.java)

Ticket 78 unit tests for [`GuestPlacementLimiter`](../../../../../main/java/bd/mediwish/order/GuestPlacementLimiter.java.md), with the `MutableClock` of `GuestLookupLimiterTest`: the mobile, browser and address limits each refuse alone, and a refused placement takes no slot in any of the three; two addresses of one IPv6 `/64` share a count; a new window allows placement again at its boundary; a limit below 1 is refused. The window rules themselves are covered through the other users of `AttemptWindows`. 4 tests.
