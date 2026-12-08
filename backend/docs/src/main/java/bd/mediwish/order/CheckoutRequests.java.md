# `CheckoutRequests.java`

Source: [`src/main/java/bd/mediwish/order/CheckoutRequests.java`](../../../../../../../src/main/java/bd/mediwish/order/CheckoutRequests.java)

Strict parser for both placement routes (Ticket 25, contract 4.3). `parse(mode, body)`:

- The body is an object whose keys are a subset of exactly `placementId`, `paymentMethod`, `lines`, `address`, `savedAddressId` and `expectedTotal`; any other key (for example `price` or `userId`) is refused.
- `placementId` is a lower-case UUID; `paymentMethod` must be `"COD"`.
- `lines` go through the shared `PublicCartRequests.lines` rules (1 to 50 distinct Products, quantity 1 to 99); an empty list is refused.
- `expectedTotal` is a string `[0-9]{1,11}\.[0-9]{2}`.
- Exactly one of `address` and `savedAddressId`; a guest may not send `savedAddressId`. The manual address allows only `recipientName`, `mobile`, `addressLine` and `city`, validated by `AddressRules.validate` (no label).

Shape failures throw `InvalidCatalogException` and address failures `InvalidAddressException`; both answer `400 INVALID_REQUEST` and echo nothing.

Ticket 32: a guest body may carry `email`, a string that is trimmed and lower-cased (blank is null) and must be a valid email of at most 254 characters; a non-string, an invalid address, or any `email` on an account body is `400 INVALID_REQUEST`.
## Ticket 27 online payment start

`paymentMethod` accepts exactly `COD` or `ONLINE` (D1); any other string (`online`, `CARD`, blank), a non-string or a missing key is `400 INVALID_REQUEST`.
