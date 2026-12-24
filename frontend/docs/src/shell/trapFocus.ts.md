# `src/shell/trapFocus.ts`

Source: [`src/shell/trapFocus.ts`](../../../src/shell/trapFocus.ts)

## Purpose

Keeps keyboard focus inside a modal `<dialog>`. Shared by the dialogs so the focus-trap rule exists once.

## Export

### `trapFocus(event)`

An `onKeyDown` handler for a `<dialog>`. The tab stops are its enabled `input` and `button` elements and elements with `tabindex="0"`; an unchecked radio whose group has a checked radio is skipped, as in the browser's own order. When no other stop lies ahead in the Tab direction (by document position), Tab focuses the first stop and Shift+Tab the last. Going by position makes a focused `tabIndex={-1}` heading or alert wrap too, and a radio group counts as one stop, so Shift+Tab wraps from whichever radio of an unchecked first group the browser entered on (its last). Other keys are ignored.

## Use cases

[`AddressDialog`](../account/AddressDialog.tsx.md) and [`AccountRecoveryDialog`](../admin/AccountRecoveryDialog.tsx.md).

## Verification

Tab wrapping is covered by [`tests/AddressBook.test.tsx`](../../tests/AddressBook.test.tsx.md) and [`tests/AccountRecoveryDialog.test.tsx`](../../tests/AccountRecoveryDialog.test.tsx.md) (a checked radio group; Shift+Tab from the last radio of an unchecked first group; the issued view's focused heading, where Tab is left to the browser and Shift+Tab, like Tab from Done, lands on Done); `addresses.spec.ts` checks it in a browser. `accountRecovery.spec.ts` (E2E-07-31) only checks that focus stays out of the page behind the modal, which the native modal also ensures.

## Ticket 40

Tab stops now also include enabled `select` and `textarea` elements, so the delivery-person picker in the [dispatch dialogs](../staffOrders/DispatchSection.tsx.md) is part of the wrap.
