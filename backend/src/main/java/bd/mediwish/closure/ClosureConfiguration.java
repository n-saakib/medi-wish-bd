package bd.mediwish.closure;

import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.web.server.context.WebServerApplicationContext;
import org.springframework.context.SmartLifecycle;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Ticket 47 closure sweep wiring for the servlet application only: binds {@link ClosureProperties} and refuses a start
 * with a non-positive sweep interval. The check runs in the phase of the notification and monitoring start checks,
 * before the web server starts. The sweep's {@code @Scheduled} poll relies on the {@code @EnableScheduling} of the
 * notification configuration.
 */
@Configuration
@EnableConfigurationProperties(ClosureProperties.class)
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
class ClosureConfiguration {
    @Bean
    StartCheck closureStartCheck(ClosureProperties properties) {
        return new StartCheck(properties);
    }

    /** Runs {@link ClosureProperties#validate} when the context starts; holds no resource. */
    static final class StartCheck implements SmartLifecycle {
        private final ClosureProperties properties;
        private volatile boolean running;

        StartCheck(ClosureProperties properties) {
            this.properties = properties;
        }

        @Override
        public void start() {
            properties.validate();
            running = true;
        }

        @Override
        public void stop() {
            running = false;
        }

        @Override
        public boolean isRunning() {
            return running;
        }

        @Override
        public int getPhase() {
            return WebServerApplicationContext.START_STOP_LIFECYCLE_PHASE - 1;
        }
    }
}
