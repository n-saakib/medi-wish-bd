# `MostSoldWindow.java`

The date rules of the nightly Most Sold run (Ticket 49 D3, D6), pure and free of Spring, so `MostSoldWindowTest` needs no context. The record holds the window `start` and exclusive `end` instants.

- `businessDate(Instant)`: the Asia/Dhaka date (`DiscountCalendar.ZONE`). It turns over at 18:00 UTC.
- `due(now, runAt, stored, today)`: true at or after `runAt` when nothing is stored yet or the stored date is earlier than today. A stored date of today (already done) or later (the clock moved back) is not due. The stored date is the durable work marker, so a failed or missed run stays due.
- `of(runDate)`: `[runDate - 30 days 00:00, runDate 00:00)` Dhaka, exactly 30 x 24 h (Dhaka has no daylight saving). The run day is excluded, and a late run or a retry on the same day gets the same window.

The window is applied to `orders.placed_at`, never to the Delivered, collection or refund time (owner decision OQ1).
