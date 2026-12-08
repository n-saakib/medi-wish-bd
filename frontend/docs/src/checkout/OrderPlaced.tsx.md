# `src/checkout/OrderPlaced.tsx`

Source: [`src/checkout/OrderPlaced.tsx`](../../../src/checkout/OrderPlaced.tsx)

## Purpose and behavior

The "Order placed" view (Ticket 25, plan §7.3, `agent-docs/ui-design/order-confirmation.html`), shown in place of the checkout form.

- The h1 "Order placed" (`tabIndex={-1}`) receives focus on mount; "Pay ৳X in cash on delivery." shows under it for a COD Order unless the answer was a conflict. An ONLINE Order's "Pay ৳X online to complete your order." is rendered by [`PayOnline`](PayOnline.tsx.md) with the Pay button, so it disappears once the "don't pay again" notice shows.
- A `.secret` panel "Save these to track your order" holds the Tracking Number in one `<code>` inside a `.secret-value` with its **Copy** button in every variant, and an `aria-live` line. Each Copy button's accessible name names its value ("Copy Tracking Number", "Copy Password"); a successful copy announces "{label} copied." (the line is emptied first, so every press is announced again).
- New guest Order: "The password is shown only once." and the password in a second `.secret-value`. The password lives only in component state; it is removed on `pagehide` and on unmount and never written to storage, URLs or logs.
- Replay or conflict: "Your order {trackingNumber} was already placed." as plain text, no password; for a guest also "Contact Medi Wish support to get a new password.", and for a guest conflict "Your cart was emptied.".
- ONLINE Order, new or replayed (Ticket 27 plan §7.2; a conflict knows no amount, so it has no Pay): [`PayOnline`](PayOnline.tsx.md) below the secret panel is the one primary action, and **Continue shopping** becomes secondary.
- **Continue shopping** to `/`, the only primary action of a COD Order. Account only (new, replay and conflict; Ticket 33): a secondary **My orders** link to `/account/orders` (the list, since the placement answer carries no Order id). Account only: **View cart** once the store holds a cart copy newer than the one at the answer (`cartBefore`) that still has lines, so a stale copy or a failed reload never offers it.
- `SaveAddress` (account, typed New address only): reads the address book and, when it is ACTIVE with room, offers to save the address (`changeNotice` shown) with a stable `randomUUID`, `label: null`, `isDefault: false`; "Address saved." (which replaces the button and the now-stale `changeNotice`) or the refusal (`errors.addressBookFull`, `errors.addressChangeLimit`, …) shows under it while the Order stays shown.

## Verification

[`OrderPlaced.test.tsx`](../../tests/OrderPlaced.test.tsx.md) (U-F11–U-F12, Ticket 33 U-F4, Ticket 27 U-F4); **View cart** in [`CheckoutView.test.tsx`](../../tests/CheckoutView.test.tsx.md).
