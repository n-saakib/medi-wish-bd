# `AcceptLanguageHeaderIT.java`

Source: [`src/test/java/bd/mediwish/catalog/AcceptLanguageHeaderIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/AcceptLanguageHeaderIT.java)

Ticket 65 IT-65-04 (tags `integration`, `security`; AC3, narrowed; @cross-03-65, @cross-14-65; uses `OutputCaptureExtension`). The application runs with `app.i18n.default-locale=bn`. 1 test over a raw socket (because `java.net.http` refuses some values), on an unknown Product (`404`) and an unauthenticated staff route (`401`):

- **Never a 5xx.** Garbage, empty, `*;q=`, only separators, non-ASCII bytes, control characters, NUL, bare CR, obsolete line folding, an encoded line break, 8 KB and 64 KB values, three repeated headers and 200 repeated headers.
- **Same answer or a refusal.** Each is answered with the same status, `code` and `message` as a request without the header, or is refused as `400`/`431`; a control with `en` keeps the status.
- **Nothing reflected or logged.** No `X-Injected` or `Set-Cookie` response header, the marker value appears in no response header, body or log line, and `HTTP response status=` lines are logged.
