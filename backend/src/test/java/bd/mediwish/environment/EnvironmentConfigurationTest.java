package bd.mediwish.environment;

import liquibase.integration.spring.SpringLiquibase;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import javax.sql.DataSource;
import org.junit.jupiter.params.provider.NullSource;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 54 U-54-02: the pre-bean identity and Liquibase check, in a plain non-web context. A probe {@link DataSource}
 * records whether any singleton was created before a refusal. The stub Liquibase definition is lazy, so it is counted
 * but never run. System environment and properties are removed, so an inherited {@code APP_ENVIRONMENT} or
 * {@code SPRING_LIQUIBASE_*} cannot change a row.
 */
@Tag("regression")
class EnvironmentConfigurationTest {
    private final AtomicBoolean probeCreated = new AtomicBoolean();
    private final ApplicationContextRunner runner = new ApplicationContextRunner()
            .withInitializer(context -> {
                var sources = context.getEnvironment().getPropertySources();
                sources.remove(StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME);
                sources.remove(StandardEnvironment.SYSTEM_PROPERTIES_PROPERTY_SOURCE_NAME);
            })
            .withUserConfiguration(EnvironmentConfiguration.class)
            .withBean("dataSource", DataSource.class, () -> {
                probeCreated.set(true);
                return new DriverManagerDataSource();
            });

    @ParameterizedTest
    @ValueSource(strings = {"production", "testing"})
    void aValidIdentityWithOneLiquibaseRegistersTheIdentity(String identity) {
        withLiquibase(runner).withPropertyValues("app.environment=" + identity,
                        "spring.liquibase.default-schema=mw_unit", "spring.liquibase.liquibase-schema=mw_unit")
                .run(context -> {
                    assertThat(context).hasNotFailed();
                    assertThat(context.getBean(DeploymentEnvironment.class).value()).isEqualTo(identity);
                    assertThat(context).hasSingleBean(DatabaseEnvironmentClaim.class);
                    assertThat(probeCreated).isTrue();
                });
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "staging", "Testing"})
    void anInvalidOrMissingIdentityFailsBeforeAnySingleton(String identity) {
        var configured = identity == null ? withLiquibase(runner)
                : withLiquibase(runner).withPropertyValues("app.environment=" + identity);
        refused(configured, DeploymentEnvironment.RULE);
    }

    @Test
    void noOrTwoLiquibaseDefinitionsAreRefused() {
        // Pinned once here; every other test asserts by constant.
        assertThat(EnvironmentConfiguration.LIQUIBASE_RULE)
                .isEqualTo("the database claim requires Liquibase on the application datasource");
        refused(runner.withPropertyValues("app.environment=testing"), EnvironmentConfiguration.LIQUIBASE_RULE);
        refused(withLiquibase(runner).withBean("otherLiquibase", SpringLiquibase.class, SpringLiquibase::new,
                        definition -> definition.setLazyInit(true)).withPropertyValues("app.environment=testing"),
                EnvironmentConfiguration.LIQUIBASE_RULE);
    }

    @ParameterizedTest
    @ValueSource(strings = {"spring.liquibase.url=jdbc:postgresql://other.invalid/other", "spring.liquibase.user=other",
            "spring.liquibase.password=other", "spring.liquibase.password=", "spring.liquibase.URL=jdbc:postgresql://other.invalid/other"})
    void aSeparateLiquibaseConnectionIsRefused(String property) {
        refused(withLiquibase(runner).withPropertyValues("app.environment=testing", property),
                EnvironmentConfiguration.LIQUIBASE_RULE);
    }

    private static ApplicationContextRunner withLiquibase(ApplicationContextRunner runner) {
        return runner.withBean("liquibase", SpringLiquibase.class, SpringLiquibase::new,
                definition -> definition.setLazyInit(true));
    }

    private void refused(ApplicationContextRunner refusedRunner, String rule) {
        refusedRunner.run(context -> {
            assertThat(context).hasFailed();
            Throwable cause = NestedExceptionUtils.getMostSpecificCause(context.getStartupFailure());
            assertThat(cause).isInstanceOf(IllegalStateException.class).hasMessage(rule);
            assertThat(cause.getMessage()).doesNotContain("other", "staging");
            assertThat(probeCreated).as("no singleton before the refusal").isFalse();
        });
    }
}
