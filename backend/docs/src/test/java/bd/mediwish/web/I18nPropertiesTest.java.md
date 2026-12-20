# `I18nPropertiesTest.java`

Source: [`src/test/java/bd/mediwish/web/I18nPropertiesTest.java`](../../../../../../../src/test/java/bd/mediwish/web/I18nPropertiesTest.java)

## Purpose and test boundary

Ticket 65 U-B7 unit test of `app.i18n.default-locale` without an application context. The main `application.yaml` is loaded with `YamlPropertySourceLoader` and bound with Spring Boot's `Binder`: the packaged default is `bn`; `APP_I18N_DEFAULT_LOCALE` set to `en` or `bn` is honoured; `fr`, blank, other case and region forms are refused, and so is every invalid value given straight to the `I18nProperties` record. The main file also turns `spring.messages.fallback-to-system-locale` off, and the classpath holds exactly one `application.yaml` (not from `test-classes`), so the test-scope pin (a `TestDatabase` property, not a file) cannot hide the default.

## Verification

Passing since Ticket 65 T4 added `I18nProperties` and the two settings to `application.yaml`.
