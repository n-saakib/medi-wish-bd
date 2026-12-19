# `WorkQueueAgingIT.java`

Source: [`src/test/java/bd/mediwish/catalog/WorkQueueAgingIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/WorkQueueAgingIT.java)

Ticket 48 IT-48-04 (contract): the aging buckets and oldest anchor. Placed Orders aged just under and exactly at 24 h and 72 h and at 400 days, Refunds and Refunds to send anchored on their own timestamps, exact boundary equality through `atBoundary`, the oldest moving when it leaves, ties and a future anchor, delivery-load order (`p-a`, `p-b`, `pa`, with the database collation recorded), the 50-person cap, the SQL time control itself, and restarts with configured boundaries (`PT12H,PT48H`) and with every invalid configuration refused (each failed start must name `app.work-queues` in its exception chain).
The delivery-load test renames its three delivery people in SQL only after their Orders exist, because the setup helpers assert the assignee by the username the account registered with.
