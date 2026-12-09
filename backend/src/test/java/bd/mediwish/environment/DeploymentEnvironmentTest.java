package bd.mediwish.environment;

import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Ticket 54 U-54-01: the identity accepts exactly {@code production} and {@code testing} and echoes no input. */
@Tag("regression")
class DeploymentEnvironmentTest {
    @Test
    void acceptsExactlyTheTwoNames() {
        assertThat(DeploymentEnvironment.parse("production")).isEqualTo(DeploymentEnvironment.PRODUCTION);
        assertThat(DeploymentEnvironment.parse("testing")).isEqualTo(DeploymentEnvironment.TESTING);
        assertThat(DeploymentEnvironment.PRODUCTION.value()).isEqualTo("production");
        assertThat(DeploymentEnvironment.TESTING.value()).isEqualTo("testing");
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {" testing", "testing ", "Testing", "TESTING", "prod", "staging", "testing' OR '1'='1"})
    void refusesAnythingElseWithTheFixedRule(String configured) {
        // Pinned once here; every other test asserts by constant.
        assertThat(DeploymentEnvironment.RULE).isEqualTo("app.environment must be production or testing");
        assertThatThrownBy(() -> DeploymentEnvironment.parse(configured))
                .isInstanceOf(IllegalStateException.class)
                .hasMessage(DeploymentEnvironment.RULE);
    }
}
