# `MostSoldConfiguration.java`

Registers `MostSoldProperties` with `@EnableConfigurationProperties`, as `WorkQueueConfiguration` does. It has no web condition, so a non-web provisioning start still binds and validates the properties (the defaults are valid) while `MostSoldJob`, which is servlet-only, is not created.
