# `PlacementFingerprint.java`

Source: [`src/main/java/bd/mediwish/order/PlacementFingerprint.java`](../../../../../../../src/main/java/bd/mediwish/order/PlacementFingerprint.java)

The request fingerprint stored in `orders.request_fingerprint` (Ticket 25). `of(mode, request)` is the SHA-256 hex of a versioned canonical string: `v1|MODE|COD|total|lines=N|<uuid>x<qty>...` followed by `|saved:<uuid>` or `|manual|` and each address field as `length:value`. Length prefixes keep field boundaries unambiguous. A replay with the same fingerprint answers the stored Order; a different fingerprint under the same placement identity is `409 PLACEMENT_CONFLICT`. `sha256(text)` is shared with `GuestCheckoutCookie`.

Ticket 32 appends `|email:<length>:<email>` only when a guest email was given, so a placement without one keeps its exact pre-032 fingerprint (fixed vector in `PlacementFingerprintTest`) and replays across the upgrade; a replay with a different email is `409 PLACEMENT_CONFLICT`.
