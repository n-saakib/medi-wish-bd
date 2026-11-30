# `AuthProperties.java`

Source: [`src/main/java/bd/mediwish/auth/AuthProperties.java`](../../../../../../../src/main/java/bd/mediwish/auth/AuthProperties.java)

## Purpose

Public immutable record bound from `app.auth`: `accessTokenLifetime`, `refreshTokenLifetime`, `issuer`, `audience`, `jwtSecret`, `cookie` (nested `Cookie(boolean secure)`) and `currentPassword` (nested `CurrentPassword(int attemptsPerWindow, Duration window)`). `AuthCoreConfiguration` enables the binding; `application.yaml` supplies `PT15M`, `P30D`, `medi-wish`, `medi-wish-api`, `APP_AUTH_JWT_SECRET`, `APP_AUTH_COOKIE_SECURE` (default `true`) and `current-password` `attempts-per-window: 5`, `window: PT1H`.

## Validation

- The compact constructor rejects a missing token lifetime or one shorter than one second with `IllegalStateException`, so startup fails. No upper bound is checked.
- `CurrentPassword` rejects `attemptsPerWindow` below one and a window shorter than one second. `CurrentPasswordConfirmation` uses it to throttle wrong current passwords on email or mobile changes.
- `jwtSecret` is validated where `JwtAccessTokenCodec` builds its signing key.
- `cookie.secure` may be `false` only when every active profile is `local` or `test`; `SecurityConfiguration` enforces this when it is constructed.

There is no dummy-verifier setting; `AuthenticationService` generates its own at startup. Error messages never include a secret.

## Verification

`AuthPropertiesTest` covers the token lifetime and current-password rules; `SecurityConfigurationTest` covers the Secure-cookie profile rule; `JwtAccessTokenCodecTest` covers secret validation. Unit tests build the record through `TestAuthSettings`.
