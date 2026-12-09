package bd.mediwish.environment;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 54 U-54-03: the claim's pure ownership decision. Creating, inserting and locking are real-SQL behavior,
 * proven by the PostgreSQL integration tests, not mocked here.
 */
class DatabaseEnvironmentClaimTest {
    @Test
    void theOwnIdentityIsAccepted() {
        assertThatCode(() -> DatabaseEnvironmentClaim.requireOwned("testing", DeploymentEnvironment.TESTING))
                .doesNotThrowAnyException();
        assertThatCode(() -> DatabaseEnvironmentClaim.requireOwned("production", DeploymentEnvironment.PRODUCTION))
                .doesNotThrowAnyException();
    }

    @Test
    void anotherOrUnknownOwnerIsRefusedWithTheFixedRule() {
        // Pinned once here; every other test asserts by constant.
        assertThat(DatabaseEnvironmentClaim.RULE).isEqualTo("the database belongs to another environment");
        assertThat(DatabaseEnvironmentClaim.LOCK_CLASS).isEqualTo(54);
        String[][] refused = {{"production", "TESTING"}, {"testing", "PRODUCTION"}, {"staging", "TESTING"},
                {"Testing", "TESTING"}, {null, "PRODUCTION"}};
        for (String[] row : refused) {
            assertThatThrownBy(() -> DatabaseEnvironmentClaim.requireOwned(row[0], DeploymentEnvironment.valueOf(row[1])))
                    .as("%s claimed, %s starting", row[0], row[1])
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessage(DatabaseEnvironmentClaim.RULE);
        }
    }
}
