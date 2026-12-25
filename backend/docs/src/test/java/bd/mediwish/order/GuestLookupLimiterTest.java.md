# `GuestLookupLimiterTest.java`

Source: [`src/test/java/bd/mediwish/order/GuestLookupLimiterTest.java`](../../../../../../../src/test/java/bd/mediwish/order/GuestLookupLimiterTest.java)

Ticket 30 U-B2 for [`GuestLookupLimiter`](../../../../../main/java/bd/mediwish/order/GuestLookupLimiter.java.md) with a `MutableClock` (reused by other unit tests): the Tracking Number bucket is per client; the client bucket counts every Tracking Number; a refused attempt takes no slot; the window resets at its boundary and expired entries are pruned; an expired window behind a live head (the clock stepped back) is not counted; at the cap the oldest entry is evicted but never the current call's own client or pair entry; the production cap is 100,000; invalid limits stop construction; concurrent attempts never pass the limit; IPv4, mapped IPv4 and IPv6 `/64` keys.

Ticket 77: the direct `clientKey` assertions moved to `AttemptWindowsTest`; the rest is unchanged and shows that extracting `AttemptWindows` kept the limiter's behavior.
