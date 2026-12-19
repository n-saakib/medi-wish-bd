# `WorkQueueConfiguration.java`

Registers `WorkQueueProperties` with `@EnableConfigurationProperties`, as the other feature configurations do. Nothing else depends on a web context, so there is no condition and no start-check bean: binding the properties runs the boundary rules, which fail the start.
