# `tests/browser/notificationFailuresSupport.ts`

Source: [`../../../tests/browser/notificationFailuresSupport.ts`](../../../tests/browser/notificationFailuresSupport.ts)

Ticket 52 contract and fixtures, not a spec: routes, enums and key sets for `GET /api/staff/orders/{id}/customer-messages` (`{items,totalItems}`, items `{event,channel,status,reason,attempts,updatedAt,followedUp}`), `POST …/follow-up`, `?messages=FAILED`; `expectMessageStatus`/`expectMessageResponse`; `messagesApi`; matchers for the read, the list and the follow-up; the `messageUi` page object (alert, its sentence alone by the test id `customer-messages-alert-message` that T3 must render inside the alert, **Mark followed up**, collapsed **Customer messages** section, rows, load and save errors); `openOrderWithMessages`; and Order fixtures (`accountOrder`, `guestOrder`, `stateOrders`, `dispatchOrder`, `awaitSent`). `microsecondInstant` pads a `Z` instant to six fraction digits so database and API times compare exactly; `forbiddenMessageText` collects captured texts, subjects, dedupe keys and email recipients (SMS recipients only with `withSmsRecipients`, because the delivery mobile is legitimately shown). The copy matches the implementation plan's pinned UI copy (section 8).

Browser-run fixes (2026-12-10): `expectMessageResponse` tolerates the cleared `XSRF-TOKEN` cookie the framework sends on the first staff read after a refresh (every staff route does; nothing else may be set), and `expectRow` compares rows with typographic apostrophes (the messages use ’).

Amended after Ticket 41 (2026-12-10): seven event types (`ORDER_DELIVERED`, `ORDER_DELIVERY_FAILED`, `ORDER_RETURNED` added); items carry `occurrence` (integer 1–200, `(event, channel, occurrence)` unique, at most 397 items, `maxMessagesBytes` 256 KiB); `note` is a forbidden key. `MessageTriple {event, channel, occurrence}` replaces the pair: `messageKey`, `tripleOf`, `openTriples` (the first 200 open items of a known type in server order), `followUpBody`, `acknowledge` and `messagesApi.followUp` take triples; `expectFollowUpRequest` checks the exact order, each item's keys and the 16 KiB limit, and returns the body size. `itemOf` takes an optional occurrence and fails when an unnumbered event and channel match more than one item; `messageUi.row` is anchored on the row's leading event and channel, case-sensitive (so "Delivered" never matches "Not delivered"), `rowTexts` lists repeated rows and `expectRow` accepts any of them. All copy is read from `messages/en.json` through next-intl's `createTranslator` (typographic apostrophes). Ticket 41 fixtures through the jar's real routes (`deliveryOutcomeSupport`, unedited): `retriedOrder` (Order R, nine deliveries), `largestOrder` (Order L: pickup, then 98 × failed attempt + retry, asserting 200 History entries) and `historyLength`.

## Ticket 38

`messageEvents` gains `ORDER_CANCELLED` (eight events), matching the shared contract fixture and the backend contract; the API spec's follow-up triples skip events an Order does not hold.


## Ticket 39

`messageEvents` gains `ORDER_REVISED` (nine events) and `maxMessageItems` is 437.

## Ticket 35

`messageEvents` has the three refund event types after `ORDER_CANCELLED` (eleven events), so `eventLabels` and the follow-up bound generators cover them. Merged with Ticket 39 (2026-12-14): twelve events, `ORDER_REVISED` before the refund three, `maxMessageItems` 437.

## Ticket 36

`messageEvents` gains `REFUND_COMPLETED` (thirteen events with Ticket 39, last in the list), so `eventLabels` covers "Refund sent".
