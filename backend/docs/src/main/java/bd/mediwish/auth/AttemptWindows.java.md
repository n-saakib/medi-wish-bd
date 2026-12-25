# `AttemptWindows.java`

Source: [`src/main/java/bd/mediwish/auth/AttemptWindows.java`](../../../../../../../src/main/java/bd/mediwish/auth/AttemptWindows.java)

Ticket 77: the fixed attempt windows in process memory, taken from the Ticket 30 lookup limiter so that [`PublicAuthLimiter`](PublicAuthLimiter.java.md), [`GuestLookupLimiter`](../order/GuestLookupLimiter.java.md) and (Ticket 78) [`GuestPlacementLimiter`](../order/GuestPlacementLimiter.java.md) share one set of rules. Public because `order` uses it; it is not a bean, and each limiter owns one instance.

| Member | Behavior |
| --- | --- |
| `AttemptWindows(clock, window, maxEntries)` | A window below 1 second or a cap below 2 stops startup. `MAX_ENTRIES` is 100,000. |
| `tryAcquire(buckets...)` | Takes one slot in every `Bucket(key, limit)`, or none. Buckets are checked in the given order; when one is full it returns `null`, counts nothing and creates no entry. Otherwise it returns the `Slot`. |
| `release(slot)` | Takes one back from each window the slot was counted in, not from whatever now has the same key, so a window that replaced an expired or evicted one is never reduced. A window left at zero is removed. |
| `clientKey(address)` | IPv4 (and IPv4-mapped IPv6) by address, other IPv6 by its `/64`, so one host cannot rotate addresses inside its prefix. A value that is not an IP literal is used as is; no DNS lookup. |
| `size()` | Current entry count, for tests. |

All methods that touch the windows are `synchronized`, so parallel attempts cannot pass a limit, and no caller holds the lock while hashing or querying. A call prunes expired windows from the head and treats an expired window behind a live head (the wall clock stepped back) as absent. Past the cap the oldest entries are evicted, never the current call's own keys, so a flood can forget a counter early (accepted). Keys exist only here: they, `Bucket` and `Slot` are never logged or stored. Counts are lost on restart and are not shared between instances.

Covered by `AttemptWindowsTest` (give-back, client key) and `GuestLookupLimiterTest` (windows, pruning, eviction, concurrency).
