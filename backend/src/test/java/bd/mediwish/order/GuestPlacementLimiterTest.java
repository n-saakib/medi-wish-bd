package bd.mediwish.order;

import bd.mediwish.auth.TooManyAttemptsException;
import bd.mediwish.order.GuestLookupLimiterTest.MutableClock;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatIllegalStateException;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Ticket 78: the guest placement limiter's three buckets, client key, window and configuration. */
class GuestPlacementLimiterTest {
    private static final Duration WINDOW = Duration.ofHours(1);
    private final MutableClock clock = new MutableClock(Instant.parse("2026-12-25T09:00:00Z"));

    @Test
    void eachLimitRefusesAloneAndARefusedPlacementTakesNoSlotAnywhere() {
        var limiter = new GuestPlacementLimiter(clock, WINDOW, 1, 1, 2);
        allowed(limiter, "01700000001", "browser1", "10.0.0.1");

        refused(limiter, "01700000001", "browser2", "10.0.0.2"); // the mobile
        refused(limiter, "01700000002", "browser1", "10.0.0.2"); // the browser
        allowed(limiter, "01700000002", "browser2", "10.0.0.1");
        refused(limiter, "01700000003", "browser3", "10.0.0.1"); // the address

        // The three refusals left the third mobile and browser free, and both places of the second address.
        allowed(limiter, "01700000003", "browser3", "10.0.0.2");
        allowed(limiter, "01700000004", "browser4", "10.0.0.2");
        refused(limiter, "01700000005", "browser5", "10.0.0.2");
    }

    @Test
    void ipv6AddressesOfOneSlash64ShareACount() {
        var limiter = new GuestPlacementLimiter(clock, WINDOW, 1, 1, 1);
        allowed(limiter, "01700000001", "browser1", "2001:db8:1:2::1");
        refused(limiter, "01700000002", "browser2", "2001:db8:1:2:ffff::9");
        allowed(limiter, "01700000003", "browser3", "2001:db8:1:3::1");
    }

    @Test
    void aNewWindowAllowsPlacementAgain() {
        var limiter = new GuestPlacementLimiter(clock, WINDOW, 1, 1, 1);
        allowed(limiter, "01700000001", "browser1", "10.0.0.1");
        clock.advance(WINDOW.minusNanos(1));
        refused(limiter, "01700000001", "browser1", "10.0.0.1");
        clock.advance(Duration.ofNanos(1));
        allowed(limiter, "01700000001", "browser1", "10.0.0.1");
    }

    @Test
    void aLimitBelowOneIsRefused() {
        assertThatIllegalStateException().isThrownBy(() -> new GuestPlacementLimiter(clock, WINDOW, 0, 1, 1));
        assertThatIllegalStateException().isThrownBy(() -> new GuestPlacementLimiter(clock, WINDOW, 1, 0, 1));
        assertThatIllegalStateException().isThrownBy(() -> new GuestPlacementLimiter(clock, WINDOW, 1, 1, 0));
    }

    private static void allowed(GuestPlacementLimiter limiter, String mobile, String browser, String client) {
        assertThatCode(() -> limiter.acquire(mobile, browser, client)).doesNotThrowAnyException();
    }

    private static void refused(GuestPlacementLimiter limiter, String mobile, String browser, String client) {
        assertThatThrownBy(() -> limiter.acquire(mobile, browser, client)).isInstanceOf(TooManyAttemptsException.class);
    }
}
