# `DispatchTestApiTest.java`

Source: [`src/test/java/bd/mediwish/catalog/DispatchTestApiTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DispatchTestApiTest.java)

Ticket 40 unit test (no application, no database) of the pure parts of `DispatchTestApi`, so the IT helper's own checks are trusted before the ITs rely on them. 3 tests:

- **Bodies.** `readyBody` holds exactly `version` and `deliveryPersonId` in that order (a null target kept as an explicit null); `pickupBody` is exactly `{version}`.
- **D14 item check.** `expectDeliveryItem` accepts a synthetic item with exactly the contract keys and rejects an extra `customerId`, a priced line (`unitPrice`) and an `OUT_FOR_DELIVERY` item with `pickupAllowed: true`.
- **Key walk.** `keys` collects keys at every depth of nested maps and lists; `FORBIDDEN_KEYS` shares no key with `ITEM_KEYS` or `LINE_KEYS`.

Ticket 41: the sample item carries `previousAttempt: null`.

Ticket 43 (test-first): the item builders carry `cancellationRequested: false`.
