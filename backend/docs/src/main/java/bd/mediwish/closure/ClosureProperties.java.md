# `ClosureProperties.java`

Source: [`src/main/java/bd/mediwish/closure/ClosureProperties.java`](../../../../../../../src/main/java/bd/mediwish/closure/ClosureProperties.java)

Record bound to `app.closure.*` (Ticket 47): `sweepEnabled` (default `true`; only decides whether this process runs the scheduled sweep) and `sweepInterval` (default `PT1M`; the delay between passes). Both default in the record and in `application.yaml` (`APP_CLOSURE_SWEEP_ENABLED`, `APP_CLOSURE_SWEEP_INTERVAL`). `validate()` throws `IllegalStateException` with the constant `INTERVAL_RULE` (`app.closure.sweep-interval must be positive`) when the interval is missing or not positive, whether or not the sweep runs here; the message names the setting and never the value. The page size is a constant of `ClosureSweep`, not a property. Covered by `ClosurePropertiesTest`; the start check is [`ClosureConfiguration`](ClosureConfiguration.java.md).
