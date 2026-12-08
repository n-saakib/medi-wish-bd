# `PlacementFingerprint.java`

Source: [`src/main/java/bd/mediwish/order/PlacementFingerprint.java`](../../../../../../../src/main/java/bd/mediwish/order/PlacementFingerprint.java)

The request fingerprint stored in `orders.request_fingerprint` (Ticket 25). `of(mode, request)` is the SHA-256 hex of a versioned canonical string: `v1|MODE|METHOD|total|lines=N|<uuid>x<qty>...` followed by `|saved:<uuid>` or `|manual|` and each address field as `length:value`. Length prefixes keep field boundaries unambiguous. A replay with the same fingerprint answers the stored Order; a different fingerprint under the same placement identity is `409 PLACEMENT_CONFLICT`. `sha256(text)` is shared with `GuestCheckoutCookie`.

## Ticket 27 online payment start

The payment method is written where Ticket 25 wrote the constant `COD`, so every stored COD fingerprint is unchanged (D2) and an `ONLINE` request with otherwise equal fields differs.
