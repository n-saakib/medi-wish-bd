# `AuthRequestBodyLimitFilterTest.java`

Source: [AuthRequestBodyLimitFilterTest.java](../../../../../../../src/test/java/bd/mediwish/web/AuthRequestBodyLimitFilterTest.java)

A JSON body exactly at 16 KiB reaches the chain intact; oversized bodies are refused regardless of declared length. Other methods, routes and content types, a malformed `Content-Type` and a bodyless Bearer DELETE without one pass unchanged. `RouteSecurityTest` covers which routes are bounded.
