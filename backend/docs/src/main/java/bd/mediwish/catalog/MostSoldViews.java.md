# `MostSoldViews.java`

Response of `GET /api/staff/most-sold` (Ticket 49 C2). `Staff(calculatedAt, windowStart, windowEnd, items)` serializes in record order with `null` kept (never calculated: three nulls and `items: []`); `windowStart` and `windowEnd` are the inclusive Asia/Dhaka dates of the Order placed window (`D-30` and `D-1`). `Item(productId, name, saleUnit, units)` carries the only figure staff see that the public body omits. No Order, Customer or Tracking Number data is present.
