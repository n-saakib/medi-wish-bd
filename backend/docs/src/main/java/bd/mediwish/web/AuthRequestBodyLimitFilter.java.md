# `AuthRequestBodyLimitFilter.java`

Source: [AuthRequestBodyLimitFilter.java](../../../../../../../src/main/java/bd/mediwish/web/AuthRequestBodyLimitFilter.java)

Package-private filter bounds JSON command bodies of the supplied route matcher to MAX_BODY_BYTES (16 KiB) before MVC/Jackson. SecurityConfiguration creates two instances: one right after CORS for the credential routes, the public Product search (`POST /api/products/search`) and guest cart quote (`POST /api/cart/quote`) routes, and the Admin User search, role, profile, address and account-recovery check commands, and one after authorization for the staff catalog commands and pricing, so a denied catalog request keeps its authentication or authorization error whatever its body size or syntax.

A declared oversize is refused before reading; otherwise the filter reads at most one byte beyond the limit, covering chunked/under-declared bodies. Valid JSON content types include application/*+json. Accepted bytes are replayed through a request wrapper; nonmatching/non-JSON requests continue to MVC. Rejections use the bounded INVALID_REQUEST envelope and log no body.

## Behavior

- It runs only for requests the matcher accepts, which matches paths as Spring MVC routes them (so `/api/auth/%6Cogin` is bounded like `/api/auth/login`), with an `application/json` or `application/*+json` content type. Other methods, paths, missing, malformed or non-JSON content types continue to normal MVC handling (for example `415`).
- A declared `Content-Length` over the limit is rejected before reading. Otherwise it reads at most one byte beyond the limit, so chunked or under-declared bodies are also bounded.
- A rejected body returns `400 INVALID_REQUEST` through `ApiErrors.write`. An accepted body is replayed through a request wrapper (`getInputStream`, `getReader` using the request charset or UTF-8, and corrected content length); asynchronous reads are unsupported.

The filter never logs request bodies and does not buffer any other request.

## Verification

`AuthRequestBodyLimitFilterTest` covers a body exactly at the limit reaching the controller intact, oversized JSON rejection whatever `Content-Length` declares, and pass-through of other methods, paths and content types.

Profile PUT is included through BEARER_COMMAND_ROUTES and capped at 16 KiB; a bodyless request without Content-Type passes unchanged. ProfileBodyLimitTest checks the exact byte boundary.
AuthRequestBodyLimitFilterTest verifies exact limits, declared-size variants, pass-through and both administrative command routes.
CatalogSecurityTest proves 17 KiB rejection on every authorized catalog command and that Moderator pricing stays 403 before buffering.

Ticket 24 adds `USER_CART_COMMANDS` (PUT/DELETE `/api/user/me/cart/lines/*`, POST `/merges`, PUT `/seen-prices`) to the first (pre-authentication) route list in `SecurityConfiguration`. `AccountCartSecurityTest` and `AccountCartIT` IT-7 prove that exactly 16 KiB passes and one byte more is 400.
