# `I18nProperties.java`

Source: [`src/main/java/bd/mediwish/web/I18nProperties.java`](../../../../../../../src/main/java/bd/mediwish/web/I18nProperties.java)

## Purpose

The `app.i18n` settings (Ticket 65, decisions L6 and C4): `defaultLocale`, the language of the API error `message` when a request has no usable `Accept-Language`. It is the only language setting of the backend; notifications and alerts stay English.

## Behavior

- A `@ConfigurationProperties(prefix = "app.i18n")` record. The canonical constructor accepts exactly `bn` and `en` (case-sensitive) and throws `IllegalArgumentException` for anything else, `null`, blank, `EN`, `bn-BD` or `fr`, so a wrong `APP_I18N_DEFAULT_LOCALE` refuses the start instead of silently answering in another language.
- `application.yaml` sets `app.i18n.default-locale: ${APP_I18N_DEFAULT_LOCALE:bn}`: Bangla unless the operator sets `en` (an emergency default for API text; the documented values are `bn` and `en`). Integration tests pin `en` in `TestDatabase`; the packaged default is proved by `I18nPropertiesTest`, which binds the main file.
- Registered by `@EnableConfigurationProperties` on [`ApiErrors`](ApiErrors.java.md), its only consumer.

## Verification

`I18nPropertiesTest` (packaged default `bn`, environment override, refusals, no test copy of `application.yaml` on the classpath).
