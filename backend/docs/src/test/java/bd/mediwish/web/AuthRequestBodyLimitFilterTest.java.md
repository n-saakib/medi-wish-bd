# `AuthRequestBodyLimitFilterTest.java`

Source: [AuthRequestBodyLimitFilterTest.java](../../../../../../../src/test/java/bd/mediwish/web/AuthRequestBodyLimitFilterTest.java)

A JSON body exactly at 16 KiB reaches the chain intact; oversized bodies are refused regardless of declared length. Other methods, routes and content types, and a missing or malformed `Content-Type`, pass unchanged. `RouteSecurityTest` covers which routes are bounded and sends the bodyless Bearer DELETE routes.
