# `AccountCartRequests.java`

Source: [`src/main/java/bd/mediwish/cart/AccountCartRequests.java`](../../../../../../../src/main/java/bd/mediwish/cart/AccountCartRequests.java)

Strict parsing of account cart path ids and bodies (Ticket 24, plan section 4.3), reusing the public `catalog` helpers (E14). Every failure is an `InvalidCatalogException` naming only a field, so the answer is `400 INVALID_REQUEST` and nothing is echoed. Parsing happens in the controller, before the write transaction.

- `productId(String)`: a `{productId}` path segment, a UUID in either case (`CatalogRequests.uuid`).
- `quantity(JsonNode)`: an object with only `quantity`, an integral JSON number 1-99 (`PublicCartRequests.quantity`).
- `merge(JsonNode)`: an object with only `mergeId` (a UUID string, either case) and `lines`; `lines` follows the guest quote rules (`PublicCartRequests.lines`: only `productId` and `quantity`, no duplicate id in any case, at most 50) and must have at least one line. Returns `MergeRequest(mergeId, lines)`.

A client price, name or user id is refused as an unknown key. Verification: `AccountCartRequestsTest` (U-B13, U-B14 and path ids) and `AccountCartControllerTest` (U-B27).
