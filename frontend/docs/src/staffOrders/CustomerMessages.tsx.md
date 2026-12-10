# `src/staffOrders/CustomerMessages.tsx`

Source: [`src/staffOrders/CustomerMessages.tsx`](../../../src/staffOrders/CustomerMessages.tsx)

## Purpose and behavior

The customer-message parts of the staff Order page (Ticket 52). Design deviation: the design's warn alert has no action; here it carries one secondary **Mark followed up** button, and there is no resend control.

- `useCustomerMessages(orderId, version)`: loads through [`loadCustomerMessages`](../lib/customerMessages.ts.md) once `version` is known and again when it changes; returns `{state, retry, replace}` (`loading`, `failed` or `loaded`). Every read, `retry` and `replace` takes a new request number, so a read that finishes after a follow-up's `replace` is dropped.
- `FollowUpAlert`: a polite warn `status` region, not focused, while a message is open (failed or may not have arrived, not followed up). The sentence (`data-testid="customer-messages-alert-message"`) names the message and channel, or the count, and tells staff to call the customer on the delivery mobile; the Order itself is unchanged. **Mark followed up** posts exactly the open `{event, channel}` pairs of known event types and is disabled while saving; when only unknown event types are open the alert has no button. The returned messages replace the state: the alert goes, or stays for a newer failure the staff member had not seen. When the save itself clears it, focus moves to the **Customer messages** summary; a save that leaves a message open keeps focus, and a later read never moves it. A `403` or `404` shows the shared error text inline in the alert (the page stays usable and the next read reports the Order's own state), anything else "Couldn’t save. Try again."; the text clears when the number of open messages changes.
- `CustomerMessagesSection`: a collapsed `details` "Customer messages" with one line per message (`event · channel · status chip · reason · tries · time`) and "Followed up by {username}, {time}" (or "a former staff member") under a followed-up one. Loading is a status line; a failed read is "Couldn’t load customer messages." with **Try again**, which moves focus to the summary; an Order without messages says so.

Status is always text in a chip, never colour alone. "Sent" means accepted by the provider, not delivered.

Verified by [`tests/CustomerMessages.test.tsx`](../../tests/CustomerMessages.test.tsx.md) and [`tests/StaffOrderDetail.test.tsx`](../../tests/StaffOrderDetail.test.tsx.md).
