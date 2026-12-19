package bd.mediwish.order;

import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Configuration;

/** Ticket 48 wiring: binds {@link WorkQueueProperties}; the boundary rules fail the start from its constructor. */
@Configuration
@EnableConfigurationProperties(WorkQueueProperties.class)
class WorkQueueConfiguration {}
