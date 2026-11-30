package bd.mediwish.auth;

import bd.mediwish.testsupport.TestAuthSettings;
import org.junit.jupiter.api.Test;

import java.time.Duration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class AuthPropertiesTest {
    @Test
    void eachTokenLifetimeMustBeAtLeastOneSecond() {
        for (Duration invalid : new Duration[]{null, Duration.ZERO, Duration.ofSeconds(-1), Duration.ofMillis(999)}) {
            assertThatThrownBy(() -> properties(invalid, Duration.ofDays(30)))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessage("auth access-token lifetime must be at least one second");
            assertThatThrownBy(() -> properties(Duration.ofMinutes(15), invalid))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessage("auth refresh-token lifetime must be at least one second");
        }
        assertThat(properties(Duration.ofSeconds(1), Duration.ofSeconds(1)).accessTokenLifetime()).hasSeconds(1);
    }

    @Test
    void currentPasswordSettingsAreRequiredAndBounded() {
        assertThatThrownBy(() -> new AuthProperties(Duration.ofMinutes(15), Duration.ofDays(30), "medi-wish",
                "medi-wish-api", "unused", new AuthProperties.Cookie(true), null))
                .isInstanceOf(IllegalStateException.class)
                .hasMessage("auth current-password settings are required");
        for (int attempts : new int[]{0, -1}) {
            assertThatThrownBy(() -> new AuthProperties.CurrentPassword(attempts, Duration.ofHours(1)))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessage("auth current-password attempts-per-window must be at least one");
        }
        for (Duration invalid : new Duration[]{null, Duration.ZERO, Duration.ofMillis(999)}) {
            assertThatThrownBy(() -> new AuthProperties.CurrentPassword(5, invalid))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessage("auth current-password window lifetime must be at least one second");
        }
        assertThat(new AuthProperties.CurrentPassword(1, Duration.ofSeconds(1)).attemptsPerWindow()).isOne();
        assertThat(TestAuthSettings.currentPassword())
                .isEqualTo(new AuthProperties.CurrentPassword(5, Duration.ofHours(1)));
    }

    private static AuthProperties properties(Duration access, Duration refresh) {
        return new AuthProperties(access, refresh, "medi-wish", "medi-wish-api", "unused", new AuthProperties.Cookie(true),
                TestAuthSettings.currentPassword());
    }
}
