# `src/shell/trapFocus.ts`

Source: [`src/shell/trapFocus.ts`](../../../src/shell/trapFocus.ts)

## Purpose

Keeps keyboard focus inside a modal `<dialog>`. Shared by the dialogs so the focus-trap rule exists once.

## Export

### `trapFocus(event)`

An `onKeyDown` handler for a `<dialog>`. On Tab from the last enabled control (an enabled `input` or `button`, or an element with `tabindex="0"`) it focuses the first; on Shift+Tab from the first it focuses the last. Other keys are ignored.

## Use cases

[`AddressDialog`](../account/AddressDialog.tsx.md) and [`AccountRecoveryDialog`](../admin/AccountRecoveryDialog.tsx.md).

## Verification

Tab wrapping is covered by [`tests/AddressBook.test.tsx`](../../tests/AddressBook.test.tsx.md) and the browser keyboard checks in `addresses.spec.ts` and `accountRecoveryA11y.spec.ts`.
