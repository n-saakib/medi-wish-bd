package bd.mediwish.auth;

import bd.mediwish.auth.AttemptWindows.Bucket;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * Ticket 77: giving a slot back, and the client address key. Window boundaries, pruning, eviction and concurrency are
 * proven through {@code GuestLookupLimiterTest}.
 */
class AttemptWindowsTest {
    private static final Duration WINDOW = Duration.ofMinutes(10);
    private static final Instant START = Instant.parse("2026-12-25T09:00:00Z");

    private final Clock clock = mock(Clock.class);
    private final AttemptWindows windows = new AttemptWindows(clock, WINDOW, AttemptWindows.MAX_ENTRIES);

    @BeforeEach
    void setUp() {
        when(clock.instant()).thenReturn(START);
    }

    @Test
    void aReleasedSlotIsFreeAgain() {
        var bucket = new Bucket("a", 2);
        windows.tryAcquire(bucket);
        var second = windows.tryAcquire(bucket);
        assertThat(windows.tryAcquire(bucket)).isNull();

        windows.release(second);

        assertThat(windows.tryAcquire(bucket)).isNotNull();
        assertThat(windows.tryAcquire(bucket)).as("only one slot was given back").isNull();
    }

    @Test
    void aWindowThatReplacedAnExpiredOneIsNotReduced() {
        var bucket = new Bucket("a", 1);
        var old = windows.tryAcquire(bucket);
        when(clock.instant()).thenReturn(START.plus(WINDOW));
        assertThat(windows.tryAcquire(bucket)).isNotNull();

        windows.release(old);

        assertThat(windows.tryAcquire(bucket)).isNull();
    }

    @Test
    void releasingAnEvictedSlotChangesNothing() {
        var capped = new AttemptWindows(clock, WINDOW, 2);
        var evicted = capped.tryAcquire(new Bucket("a", 1));
        capped.tryAcquire(new Bucket("b", 1));
        capped.tryAcquire(new Bucket("c", 1));
        assertThat(capped.tryAcquire(new Bucket("a", 1))).as("a was forgotten").isNotNull();

        capped.release(evicted);

        assertThat(capped.tryAcquire(new Bucket("a", 1))).isNull();
        assertThat(capped.size()).isEqualTo(2);
    }

    @Test
    void aWindowGivenBackToZeroIsRemoved() {
        var slot = windows.tryAcquire(new Bucket("a", 5), new Bucket("b", 5));
        assertThat(windows.size()).isEqualTo(2);

        windows.release(slot);

        assertThat(windows.size()).isZero();
    }

    @Test
    void aRefusedCallCreatesAndCountsNothing() {
        windows.tryAcquire(new Bucket("full", 1));

        assertThat(windows.tryAcquire(new Bucket("new", 1), new Bucket("full", 1))).isNull();

        assertThat(windows.size()).isEqualTo(1);
        assertThat(windows.tryAcquire(new Bucket("new", 1))).isNotNull();
    }

    @Test
    void ipv6IsKeyedByItsSlash64AndIpv4MappedAddressesAsIpv4() {
        assertThat(AttemptWindows.clientKey("::ffff:192.0.2.1")).isEqualTo("192.0.2.1");
        assertThat(AttemptWindows.clientKey("2001:db8:1:2::1")).isEqualTo("20010db800010002/64");
        assertThat(AttemptWindows.clientKey("not an address")).isEqualTo("not an address");
    }
}
