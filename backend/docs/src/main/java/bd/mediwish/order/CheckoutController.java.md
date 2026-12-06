# `CheckoutController.java`

Source: [`src/main/java/bd/mediwish/order/CheckoutController.java`](../../../../../../../src/main/java/bd/mediwish/order/CheckoutController.java)

The four Ticket 25 routes (contract 4.1 to 4.4), registered only in a servlet web application:

| Route | Access | Answer |
| --- | --- | --- |
| `GET /api/checkout/delivery-fee` | public | `200 {"deliveryFee":"17.25"}` |
| `POST /api/checkout/guest-binding` | anonymous, CSRF | `204`, sets `MW_GUEST_CHECKOUT` |
| `POST /api/checkout/guest-orders` | anonymous, CSRF, binding cookie | `201` new / `200` replay |
| `POST /api/user/me/orders` | Bearer, any role | `201` new / `200` replay |

The guest route checks the binding cookie before parsing; the account route takes the owner only from the principal. A placement answers `{order: {trackingNumber, status: PLACED, paymentMethod: COD, placedAt, summary: {items, saving, deliveryFee, total}}, replayed}`, plus `guestPassword` for a new guest Order only. Money is a 2-decimal string.
