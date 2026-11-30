# `ProfileRequestAdvice.java`

Source: [ProfileRequestAdvice.java](../../../../../../../src/main/java/bd/mediwish/web/ProfileRequestAdvice.java)

Controller-scoped advice for `ProfileController` and `AddressBookController`: a non-JSON body returns bounded `400 INVALID_REQUEST` through `ApiErrors`, while older authentication controllers keep their `415` contract. Because `ApiExceptionHandler` also handles `HttpMediaTypeNotSupportedException`, this advice is `@Order(Ordered.HIGHEST_PRECEDENCE)` so it always wins for these controllers. Request correlation and no-store headers come from `RequestCorrelationFilter`; no private request values enter responses or logs.

`ProfileControllerTest` and the address controller tests check the write routes with `text/plain`.
