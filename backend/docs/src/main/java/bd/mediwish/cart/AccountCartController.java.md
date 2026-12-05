# `AccountCartController.java`

Source: [`src/main/java/bd/mediwish/cart/AccountCartController.java`](../../../../../../../src/main/java/bd/mediwish/cart/AccountCartController.java)

The five account cart routes (Ticket 24, plan section 4.1). The owner is always `@AuthenticationPrincipal(expression = "userId")`; no body or path carries a user id. Path ids and bodies are parsed by `AccountCartRequests` before the write; each command calls its write method and then `AccountCartService.read`, so the answer is the freshly read cart (`AccountCartResponse`).

| Route | Write | `merge` in the answer |
| --- | --- | --- |
| `GET /api/user/me/cart` | none | `null` |
| `PUT /api/user/me/cart/lines/{productId}` (JSON only) | `setQuantity` | `null` |
| `DELETE /api/user/me/cart/lines/{productId}` | `remove` | `null` |
| `POST /api/user/me/cart/merges` (JSON only) | `merge` | the outcome |
| `PUT /api/user/me/cart/seen-prices` (no body read) | `markPricesSeen` | `null` |

A non-JSON body on the two JSON routes is `415 INVALID_REQUEST`. Security (Bearer-only, CSRF-exempt commands, 16 KiB bodies, the four roles) is in `SecurityConfiguration`; `RequestCorrelationFilter` adds `Cache-Control: no-store` and `X-Request-ID`, and no cookie is set. Verification: `AccountCartControllerTest` (U-B26, U-B27), `AccountCartSecurityTest` and `AccountCartIT`.
