# `ApiErrors.java`

Source: [`src/main/java/bd/mediwish/web/ApiErrors.java`](../../../../../../../src/main/java/bd/mediwish/web/ApiErrors.java)

## Purpose

Package-private component that builds the bounded error envelope for `ApiExceptionHandler`, `ApiErrorController`, the security handlers and the web filters. The envelope is exactly `{ code, message, requestId }`; exception text, URLs, queries, headers, bodies and configuration values are never copied into it.

## Members

| Member | Behavior |
| --- | --- |
| `Body(ApiError code, String message, String requestId)` | The complete public error payload; `code` serializes as the enum name. |
| `ApiErrors(messages, json, i18n)` | Takes the [`I18nProperties`](I18nProperties.java.md) default language (`bn` or `en`); also registers that properties record (`@EnableConfigurationProperties`). |
| `locale(request)` | The language of this request's error text (Ticket 65): the best `Accept-Language` match over `bn` and `en` by RFC 4647 lookup (`en-US,en;q=0.9` gives `en`, `bn-BD` gives `bn`, `en;q=0` is excluded), else the configured default. An absent, blank, over-256-character, unmatched (`fr`, `*`) or malformed header gives the default and never fails the request. Filters, security handlers and the error page already pass the request, so no `LocaleResolver` bean is needed. |
| `body(error, request)` | Resolves the error's `messageKey` from `messages_bn.properties` or `messages.properties` in `locale(request)` and reads the `requestId` request attribute set by `RequestCorrelationFilter`. Only `message` changes with the language; `code`, the status and `requestId` do not. |
| `write(error, request, response)` | Sets the error's status and `application/json`, then serializes the body **without closing the output stream** (`StreamWriteFeature.AUTO_CLOSE_TARGET` disabled). Closing it would make Tomcat complete the response at once, so a client could receive it before `RequestCorrelationFilter` logs `HTTP response status=` on the way out. Used where no controller is involved: filters and security handlers. |

`ApiErrors` does not set `Cache-Control` or `X-Request-ID`; `RequestCorrelationFilter` writes both on every response before any handler runs.

## Verification

`ApiErrorsTest` checks the exact envelope, that `write` leaves the stream open, and absence of private request data, that every `ApiError` has a message, the status classification and the correlated error page. `HealthIT` verifies the envelope over real HTTP.

## Ticket 65

Bangla text is UTF-8 on the wire and about three times the bytes of English, so every Bangla message is written short enough that the envelope stays under the 512-byte bound with a 64-character request ID (`ApiErrorsTest` U-B6). Only the 33 `error.*` keys have a Bangla text; notification, guest-password-email and alert text never goes through this class.
