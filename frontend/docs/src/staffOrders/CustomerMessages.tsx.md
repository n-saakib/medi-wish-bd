# `src/staffOrders/CustomerMessages.tsx`

Source: [`src/staffOrders/CustomerMessages.tsx`](../../../src/staffOrders/CustomerMessages.tsx)

## Purpose and behavior

The customer-message parts of the staff Order page (Ticket 52). Design deviation: the design's warn alert has no action; here it carries one secondary **Mark followed up** button, and there is no resend control.

- `useCustomerMessages(orderId, version)`: loads through [`loadCustomerMessages`](../lib/customerMessages.ts.md) once `version` is known and again when it changes; returns `{state, retry, replace}` (`loading`, `failed` or `loaded`).
- `FollowUpAlert`: a polite warn `status` region, not focused, while a message is open (failed or may not have arrived, not followed up). The sentence (`data-testid="customer-messages-alert-message"`) names the message and channel, or the count, and tells staff to call the customer on the delivery mobile; the Order itself is unchanged. **Mark followed up** posts exactly the open `{event, channel}` pairs shown and is disabled while saving. The returned messages replace the state: the alert goes, or stays for a newer failure the staff member had not seen. When it goes after a save, focus moves to the **Customer messages** summary. A `403` or `404` shows the shared error text, anything else "Couldn’t save. Try again."
- `CustomerMessagesSection`: a collapsed `details` "Customer messages" with one line per message (`event · channel · status chip · reason · tries · time`) and "Followed up by {username}, {time}" (or "a former staff member") under a followed-up one. Loading is a status line; a failed read is "Couldn’t load customer messages." with **Try again**; an Order without messages says so.

Status is always text in a chip, never colour alone. "Sent" means accepted by the provider, not delivered.

Verified by [`tests/CustomerMessages.test.tsx`](../../tests/CustomerMessages.test.tsx.md) and [`tests/StaffOrderDetail.test.tsx`](../../tests/StaffOrderDetail.test.tsx.md).
