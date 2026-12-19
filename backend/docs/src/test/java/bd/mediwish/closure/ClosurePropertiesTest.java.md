# `ClosurePropertiesTest.java`

Source: [`src/test/java/bd/mediwish/closure/ClosurePropertiesTest.java`](../../../../../../../src/test/java/bd/mediwish/closure/ClosurePropertiesTest.java)

Binder tests of `ClosureProperties` (Ticket 47 U-B6): `app.closure.sweep-enabled` defaults to `true` and `app.closure.sweep-interval` to `PT1M`; both can be overridden; `validate()` refuses a zero, negative or missing interval with the constant `INTERVAL_RULE` message (`IllegalStateException`) that names the setting and does not echo the value, whether or not the sweep is enabled; a positive interval passes. 5 tests.
