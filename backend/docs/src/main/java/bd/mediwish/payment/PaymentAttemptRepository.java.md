# `PaymentAttemptRepository.java`

Source: [`src/main/java/bd/mediwish/payment/PaymentAttemptRepository.java`](../../../../../../../src/main/java/bd/mediwish/payment/PaymentAttemptRepository.java)

Ticket 27. Native SQL through the `EntityManager` in the caller's transaction (counted by Hibernate statistics).

- `lockForGuest(bindingHash, trackingNumber)` / `lockForAccount(userId, trackingNumber)`: the Order by scope and Tracking Number, `FOR UPDATE OF o`, with (left join) the account email; no aggregate runs under the lock. An Order outside the scope is simply not found.
- `findByKey(orderId, key)` and `findLive(orderId)`.
- `insert(NewAttempt)`: `INITIATING`, `BDT`, `ON CONFLICT (merchant_reference) DO NOTHING`; returns 0 when the reference is taken.
- `record(id, state, url, session, now)`: fenced `WHERE id = :id AND state = 'INITIATING'`, so a late writer never overwrites an outcome; returns the updated count.

`NewAttempt.toString` prints only the id.
