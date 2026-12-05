# `src/shell/trapFocus.ts`

Source: [`src/shell/trapFocus.ts`](../../../src/shell/trapFocus.ts)

## Purpose

Keeps keyboard focus inside a modal `<dialog>`. Shared by the dialogs so the focus-trap rule exists once.

## Export

### `trapFocus(event)`

An `onKeyDown` handler for a `<dialog>`. On Tab from the last enabled control (an enabled `input` or `button`, or an element with `tabindex="0"`) it focuses the first; on Shift+Tab from the first it focuses the last. An unchecked radio whose group has a checked radio is not a tab stop and is skipped, as in the browser's own order. Other keys are ignored.

## Use cases

[`AddressDialog`](../account/AddressDialog.tsx.md) and [`AccountRecoveryDialog`](../admin/AccountRecoveryDialog.tsx.md).

## Verification

Tab wrapping is covered by [`tests/AddressBook.test.tsx`](../../tests/AddressBook.test.tsx.md) and, with a checked radio group, [`tests/AccountRecoveryDialog.test.tsx`](../../tests/AccountRecoveryDialog.test.tsx.md); `addresses.spec.ts` checks it in a browser. `accountRecoveryA11y.spec.ts` only checks that focus stays out of the page behind the modal, which the native modal also ensures.
