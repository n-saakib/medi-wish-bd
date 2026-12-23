# `IntegrationHelperGuardTest.java`

Source: [`src/test/java/bd/mediwish/catalog/IntegrationHelperGuardTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/IntegrationHelperGuardTest.java)

Holds only what would let an integration test pass wrongly: a helper check that accepts a leak or a wrong figure, a counter or scan that says "none" without looking, and a fake provider that swallows a delivery. No application, database or network.

- **Helper checks, one table.** Each of 13 small views (refund, payment, cancellation request, delivery and outcome item, Most Sold, report, work queues) passes its check, and each corrupted field is refused with the check's own message.
- **Scans and guards.** Evidence reads refuse an empty Order set and keep nanoseconds; keys are collected at every depth; the money-table rule; the Asia/Dhaka midnight guard passes on a failure; report equality; the failed-notification page scan reads to the last page; the time window.
- **Drivers and fakes.** The Most Sold run driver refuses an early or repeated `asOf`; the notification drive refuses another delivery or an unnamed repeated event; the controlled SMS and email providers record every call and hold until released.
- **Fixtures.** Search filler rows cannot match a relevance query and a typo never equals its word.
