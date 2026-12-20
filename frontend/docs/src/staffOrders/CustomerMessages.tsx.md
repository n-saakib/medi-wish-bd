# `src/staffOrders/CustomerMessages.tsx`

Source: [`src/staffOrders/CustomerMessages.tsx`](../../../src/staffOrders/CustomerMessages.tsx)

## Purpose and behavior

The customer-message parts of the staff Order page (Ticket 52). Design deviation: the design's warn alert has no action; here it carries one secondary **Mark followed up** button, and there is no resend control.

- `useCustomerMessages(orderId, version)`: loads through [`loadCustomerMessages`](../lib/customerMessages.ts.md) once `version` is known and again when it changes; returns `{state, retry, replace}` (`loading`, `failed` or `loaded`). `retry` reads again. Every read and `replace` takes a new request number, so a read that finishes after a follow-up's `replace` is dropped.
- `FollowUpAlert`: a polite warn `status` region (`aria-live="polite"`) named by its sentence (`aria-labelledby`), not focused, while a message is open (failed or may not have arrived, not followed up). The sentence (`data-testid="customer-messages-alert-message"`) names the message and channel, or the count (each open occurrence counts, so two failed Out-for-delivery SMS read "2 customer messages"), and tells staff to call the customer on the delivery mobile; the Order itself is unchanged. **Mark followed up** posts the first 200 open `{event, channel, occurrence}` triples of known event types and is disabled while saving; with more open, the alert stays with the remaining count (announced politely) and the next click sends the rest; a second click before it re-renders sends nothing (a ref guards the save). When only unknown event types are open the alert has no button. The returned messages replace the state: the alert goes, or stays for a newer failure the staff member had not seen. Because a disabled button loses focus in real browsers, focus moves once the save settles: to the **Customer messages** summary when the save cleared the alert, otherwise back to the button (or the summary if no button is left); a later read never moves it. A `404` calls `onNotFound`, so the page shows its not-found view, as the sibling staff commands do; a `403` shows the shared error text inline, anything else "Couldn’t save. Try again."; the text clears when the next save starts.
- `CustomerMessagesSection`: a collapsed `details` "Customer messages" with one line per message (`event · channel · status chip · reason · tries · time`), keyed by `(event, channel, occurrence)`; the occurrence is not shown, repeated notices differ by their time and "Followed up by {username}, {time}" (or "a former staff member") under a followed-up one. Loading is a status line; a failed read is "Couldn’t load customer messages." with **Try again**, which moves focus to the summary; an Order without messages says so.

Status is always text in a chip, never colour alone. "Sent" means accepted by the provider, not delivered.

Verified by [`tests/CustomerMessages.test.tsx`](../../tests/CustomerMessages.test.tsx.md) and [`tests/StaffOrderDetail.test.tsx`](../../tests/StaffOrderDetail.test.tsx.md).

**Ticket 65.** Money and dates are formatted for the active language (`useLocale()` passed to `formatTaka`/`formatDateTime`/`formatDate`), so Bangla shows Bengali digits and month names; English output is unchanged.
