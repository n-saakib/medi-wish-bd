package bd.mediwish.auth;

import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThatIllegalStateException;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** Ticket 77: the four auth limits, their separate counts and a new window. */
class PublicAuthLimiterTest {
    private static final Duration WINDOW = Duration.ofMinutes(10);
    private static final Instant START = Instant.parse("2026-12-25T09:00:00Z");
    private static final String CLIENT = "192.0.2.1";

    private final Clock clock = mock(Clock.class);

    @Test
    void eachLimitRefusesPerAddressUntilANewWindow() {
        when(clock.instant()).thenReturn(START);
        // Sign-in per identifier 2 and per address 3, registration 4, recovery 5.
        var limiter = new PublicAuthLimiter(clock, WINDOW, 2, 3, 4, 5);

        limiter.signIn("alice", CLIENT);
        limiter.signIn("alice", CLIENT);
        assertRefused(() -> limiter.signIn("alice", CLIENT));
        limiter.signIn("bob", CLIENT);
        assertRefused(() -> limiter.signIn("carol", CLIENT));
        limiter.signIn("alice", "192.0.2.2");
        // Registration and recovery have counts of their own, untouched by the full sign-in bucket.
        for (int i = 0; i < 4; i++) limiter.registration(CLIENT);
        assertRefused(() -> limiter.registration(CLIENT));
        limiter.registration("192.0.2.2");
        for (int i = 0; i < 5; i++) limiter.recovery(CLIENT);
        assertRefused(() -> limiter.recovery(CLIENT));
        limiter.recovery("192.0.2.2");

        when(clock.instant()).thenReturn(START.plus(WINDOW));

        limiter.signIn("alice", CLIENT);
        limiter.registration(CLIENT);
        limiter.recovery(CLIENT);
    }

    @Test
    void aReleasedSignInSlotIsFreeAgainAndAddressesOfOneSlash64ShareACount() {
        when(clock.instant()).thenReturn(START);
        var limiter = new PublicAuthLimiter(clock, WINDOW, 1, 100, 1, 1);

        var slot = limiter.signIn("alice", "2001:db8:1:2::1");
        assertRefused(() -> limiter.signIn("alice", "2001:db8:1:2:ffff::9"));
        limiter.release(slot);
        limiter.signIn("alice", "2001:db8:1:2:ffff::9");

        limiter.registration("2001:db8:1:2::1");
        assertRefused(() -> limiter.registration("2001:db8:1:2:ffff::9"));
        limiter.recovery("2001:db8:1:2::1");
        assertRefused(() -> limiter.recovery("2001:db8:1:2:ffff::9"));
    }

    @Test
    void aLimitBelowOneIsRefused() {
        assertThatIllegalStateException().isThrownBy(() -> new PublicAuthLimiter(clock, WINDOW, 0, 1, 1, 1));
        assertThatIllegalStateException().isThrownBy(() -> new PublicAuthLimiter(clock, WINDOW, 1, 0, 1, 1));
        assertThatIllegalStateException().isThrownBy(() -> new PublicAuthLimiter(clock, WINDOW, 1, 1, 0, 1));
        assertThatIllegalStateException().isThrownBy(() -> new PublicAuthLimiter(clock, WINDOW, 1, 1, 1, 0));
    }

    private static void assertRefused(Runnable attempt) {
        assertThatThrownBy(attempt::run).isInstanceOf(TooManyAttemptsException.class);
    }
}
