# `GuestPasswordEmailRepository.java`

Source: [`src/main/java/bd/mediwish/order/GuestPasswordEmailRepository.java`](../../../../../../../src/main/java/bd/mediwish/order/GuestPasswordEmailRepository.java)

Ticket 32 native SQL for the send: the guest credential of a Tracking Number under the caller's binding hash (account Orders never match), the `orders` row lock with the credential version and the stored `guest_email`, the command lookup, the per-Order attempt count, the insert of a `SENDING` outcome row and the one-time finish (`WHERE state = 'SENDING'`). The `Credential` and `Locked` records redact their `toString`. No recipient, subject, body, password or hash is written to `guest_password_emails`.
