# `tests/notificationFailuresSupport.test.ts`

Source: [`../../tests/notificationFailuresSupport.test.ts`](../../tests/notificationFailuresSupport.test.ts)

Unit checks of the contract helpers: item and body shape, the status and reason mapping, open triples, ordering and drift cases, row text, copy, forbidden-text scan (SMS recipients excluded by default), microsecond instant normalising and request matchers. Amended after Ticket 41 (2026-12-10): the seven event types and bounds match the shared contract fixture; `occurrence` 1–200 and unique triples, 397 items accepted and 398 refused; `openTriples` sends the first 200 open known-type items in server order; `itemOf` needs the occurrence of a repeated event; `rowStart` never lets "Delivered" match "Not delivered"; `expectFollowUpRequest` checks the order, the item keys and 16 KiB (the largest 200-triple body fits); every copy table equals `messages/en.json` (the former "fails until T3" check now passes). The 397/398-item case has its own 60 s timeout, as it makes about 4 000 Playwright assertions and ran past the default 5 s in a full parallel unit run. 32 tests.

Also: `expectMessageResponse` tolerates only a cleared `XSRF-TOKEN` cookie (any other cookie fails). Added 2026-12-10.

## Ticket 38

The event inventory and labels now include `ORDER_CANCELLED` (eight events, as the shared contract fixture).


## Ticket 39

Nine events, the `Order revised` label and the 437-item bound (the generator spreads occurrences over both channels to stay within 200).

## Ticket 35

The event list and labels have eleven entries (`ORDER_CANCELLED`, then the three refund events at the end); merged with Ticket 39 (2026-12-14) they have twelve, `Order revised` between `Order cancelled` and `Refund requested`.

## Ticket 36

The event inventory and labels include `REFUND_COMPLETED` ("Refund sent"), last; thirteen in all with Ticket 39's "Order revised".
