# `tests/Alert.test.tsx`

Source: [`tests/Alert.test.tsx`](../../tests/Alert.test.tsx)

## Purpose

Mounted jsdom coverage of the shared [`Alert`](../src/shell/Alert.tsx.md), added with Ticket 30's `info` tone, `icon` and `urgent` props so a change there fails before it reaches other pages.

- The `info` and `danger` tones render `alert alert-<tone>`, their icon (`info`, `alert`) and their role: `alert` for danger, `status` otherwise; without `focusOnShow` it has no `tabindex`.
- `urgent` turns a warn alert into `role="alert"`, and `icon="clock"` replaces the tone's icon.
- `focusOnShow` sets `tabindex="-1"` and focuses the alert.

Run with `npx vitest run --project unit tests/Alert.test.tsx`.
