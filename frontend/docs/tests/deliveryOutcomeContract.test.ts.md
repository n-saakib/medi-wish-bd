# `tests/deliveryOutcomeContract.test.ts`

Source: [`tests/deliveryOutcomeContract.test.ts`](../../tests/deliveryOutcomeContract.test.ts)

## Purpose

Ticket 41 C1 shape assertions over [`fixtures/deliveryOutcomeContract.json`](fixtures/deliveryOutcomeContract.json.md): the delivery items project unchanged, `previousAttempt` is last in key order, the Delivered and Failed answers are accepted by `projectOutcomeAnswer` at the next version and refused as list items, the staff detail projects with its failure note and eligible assignee, and the delivery and staff clients send exactly the command bodies of plan 4.4.

## Ticket 42

The staff detail example carries the widened payment (`payable` `316.00`, `collected` and `excess` `0.00`, no collections).

## Ticket 35

The expected staff `payment` carries the six refund keys (nothing completed, open or requested).

## Ticket 43

The key-order pin now ends with `previousAttempt`, then `cancellationRequested`; the fixture items carry the flag.
