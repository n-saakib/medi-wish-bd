# `tests/fixtures/deliveryOutcomeContract.json`

Source: [`tests/fixtures/deliveryOutcomeContract.json`](../../../tests/fixtures/deliveryOutcomeContract.json)

The plan section 4 examples of Ticket 41 as one JSON file (C1): a delivery item with and without `previousAttempt`, the Delivered and Failed answers (next version), a staff detail whose History carries a failure note and a retry, and the five command bodies of 4.4. Read by the `Contract examples` tests of [`staffOrders.test.ts`](../staffOrders.test.ts.md) and [`deliveryOrders.test.ts`](../deliveryOrders.test.ts.md). All values are synthetic.

## Ticket 42

`staffDetailRetried.payment` is the widened C4 shape (`payable` `316.00`, `collected` `0.00`, `excess` `0.00`, `collections` empty).
## Ticket 38

The staff detail History entries carry `byCustomer: false`.

Ticket 39 (written test-first on 2026-12-13): the example Order detail is widened with the revision fields (see `fakeApi.ts`).

## Ticket 35

The staff `payment` carries the six A7 refund keys.

## Ticket 43

The delivery items and answers carry `"cancellationRequested": false` after `previousAttempt`, and the staff detail `"cancellationRequest": null`.
