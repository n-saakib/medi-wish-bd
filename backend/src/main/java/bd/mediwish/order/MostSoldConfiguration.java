package bd.mediwish.order;

import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Configuration;

/** Ticket 49 wiring: binds {@link MostSoldProperties}; the rules fail the start from its constructor. */
@Configuration
@EnableConfigurationProperties(MostSoldProperties.class)
class MostSoldConfiguration {}
