package bd.mediwish.environment;

import liquibase.integration.spring.SpringLiquibase;
import org.springframework.beans.factory.config.BeanFactoryPostProcessor;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;

import java.util.stream.Stream;

/**
 * Ticket 54 environment identity for every application type (web start and first-Admin command). A static
 * {@link BeanFactoryPostProcessor} runs after every initializer and before any singleton, so a refused start opens no
 * database connection and writes nothing. It parses {@code app.environment} into the {@link DeploymentEnvironment}
 * singleton, then requires exactly one {@link SpringLiquibase} definition and no Liquibase url, user or password (found with relaxed binding, so any spelling Boot would bind), so
 * the migration (and with it the {@link DatabaseEnvironmentClaim}) always runs on the application datasource.
 */
@Configuration
public class EnvironmentConfiguration {
    public static final String LIQUIBASE_RULE = "the database claim requires Liquibase on the application datasource";

    private static final String[] LIQUIBASE_CONNECTION_PROPERTIES =
            {"spring.liquibase.url", "spring.liquibase.user", "spring.liquibase.password"};

    /** Refuses the start with {@link DeploymentEnvironment#RULE}, then {@link #LIQUIBASE_RULE}, echoing no value. */
    @Bean
    static BeanFactoryPostProcessor deploymentEnvironmentCheck(Environment environment) {
        return beanFactory -> {
            var identity = DeploymentEnvironment.parse(environment.getProperty("app.environment"));
            var binder = Binder.get(environment);
            // Definitions only: auto-configured beans are registered by now, and no bean is created by this lookup.
            if (beanFactory.getBeanNamesForType(SpringLiquibase.class, true, false).length != 1
                    || Stream.of(LIQUIBASE_CONNECTION_PROPERTIES).anyMatch(name -> binder.bind(name, String.class).isBound())) {
                throw new IllegalStateException(LIQUIBASE_RULE);
            }
            beanFactory.registerSingleton("deploymentEnvironment", identity);
        };
    }

    @Bean
    static DatabaseEnvironmentClaim databaseEnvironmentClaim(DeploymentEnvironment environment) {
        return new DatabaseEnvironmentClaim(environment);
    }
}
