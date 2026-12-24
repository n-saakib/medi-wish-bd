package bd.mediwish.order;

import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalStateException;

/** Ticket 30 U-B2: the in-memory lookup limiter's two buckets, keys, windows and bounds (D9, D10). */
class GuestLookupLimiterTest {
    private static final Duration WINDOW = Duration.ofMinutes(10);
    private static final String A = "MW-7K3Q-92XD";
    private static final String B = "MW-8M4R-03YE";
    private final MutableClock clock = new MutableClock(Instant.parse("2026-12-08T09:00:00Z"));

    // U-B2: per (Tracking Number, client)
    @Test
    void theTrackingNumberBucketIsPerClientAddress() {
        var limiter = limiter(100, 3);
        for (int i = 0; i < 3; i++) assertThat(limiter.tryAcquire(A, "10.0.0.1")).isTrue();
        assertThat(limiter.tryAcquire(A, "10.0.0.1")).as("the fourth on one Tracking Number").isFalse();
        assertThat(limiter.tryAcquire(A, "10.0.0.2")).as("same Tracking Number, another address").isTrue();
        assertThat(limiter.tryAcquire(B, "10.0.0.1")).as("another Tracking Number, same address").isTrue();
    }

    // U-B2: per client
    @Test
    void theClientBucketCountsEveryTrackingNumber() {
        var limiter = limiter(3, 100);
        assertThat(limiter.tryAcquire(A, "10.0.0.1")).isTrue();
        assertThat(limiter.tryAcquire(B, "10.0.0.1")).isTrue();
        assertThat(limiter.tryAcquire(A, "10.0.0.1")).isTrue();
        assertThat(limiter.tryAcquire("MW-9N5S-14ZF", "10.0.0.1")).as("a new Tracking Number").isFalse();
        assertThat(limiter.tryAcquire(A, "10.0.0.2")).isTrue();
    }

    // U-B2: all or nothing
    @Test
    void aRefusedAttemptTakesNoSlotAndCreatesNoEntry() {
        var clientFull = limiter(2, 5);
        clientFull.tryAcquire(A, "10.0.0.1");
        clientFull.tryAcquire(A, "10.0.0.1");
        int size = clientFull.size();
        assertThat(clientFull.tryAcquire(B, "10.0.0.1")).isFalse();
        assertThat(clientFull.size()).as("a full client creates no Tracking Number entry").isEqualTo(size);

        var pairFull = limiter(3, 1);
        assertThat(pairFull.tryAcquire(A, "10.0.0.1")).isTrue();
        assertThat(pairFull.tryAcquire(A, "10.0.0.1")).isFalse();
        assertThat(pairFull.tryAcquire(A, "10.0.0.1")).isFalse();
        // The two refusals took no client slot: two more Tracking Numbers still fit the client's 3.
        assertThat(pairFull.tryAcquire(B, "10.0.0.1")).isTrue();
        assertThat(pairFull.tryAcquire("MW-9N5S-14ZF", "10.0.0.1")).isTrue();
        assertThat(pairFull.tryAcquire("MW-0P6T-25AG", "10.0.0.1")).isFalse();
    }

    // U-B2: keys
    @Test
    void ipv6IsKeyedByItsSlash64AndIpv4MappedAddressesAsIpv4() {
        var limiter = limiter(100, 1);
        assertThat(limiter.tryAcquire(A, "2001:db8:1:2::1")).isTrue();
        assertThat(limiter.tryAcquire(A, "2001:db8:1:2:ffff::9")).as("the same /64").isFalse();
        assertThat(limiter.tryAcquire(A, "2001:db8:1:3::1")).as("another /64").isTrue();
        assertThat(limiter.tryAcquire(A, "::ffff:192.0.2.1")).isTrue();
        assertThat(limiter.tryAcquire(A, "::ffff:192.0.2.2")).as("mapped clients do not share a bucket").isTrue();
        assertThat(limiter.tryAcquire(A, "192.0.2.1")).as("mapped is its IPv4 address").isFalse();
        assertThat(GuestLookupLimiter.clientKey("::ffff:192.0.2.1")).isEqualTo("192.0.2.1");
        assertThat(GuestLookupLimiter.clientKey("2001:db8:1:2::1")).isEqualTo("20010db800010002/64");
        assertThat(GuestLookupLimiter.clientKey("not an address")).isEqualTo("not an address");
    }

    // U-B2: windows
    @Test
    void theWindowResetsAtItsBoundaryAndExpiredEntriesArePruned() {
        var limiter = limiter(100, 2);
        limiter.tryAcquire(A, "10.0.0.1");
        clock.advance(Duration.ofMinutes(5));
        limiter.tryAcquire(A, "10.0.0.1");
        limiter.tryAcquire(B, "10.0.0.2");
        assertThat(limiter.tryAcquire(A, "10.0.0.1")).isFalse();
        clock.advance(Duration.ofMinutes(5).minusNanos(1));
        assertThat(limiter.tryAcquire(A, "10.0.0.1")).as("one instant before the boundary").isFalse();
        assertThat(limiter.size()).isEqualTo(4);
        clock.advance(Duration.ofNanos(1));
        assertThat(limiter.tryAcquire(A, "10.0.0.1")).as("at the boundary").isTrue();
        // The expired client and pair windows of 10.0.0.1 were pruned and created again; 10.0.0.2 is still live.
        assertThat(limiter.size()).isEqualTo(4);
        clock.advance(WINDOW);
        assertThat(limiter.tryAcquire(B, "10.0.0.3")).isTrue();
        assertThat(limiter.size()).as("every older window pruned").isEqualTo(2);
    }

    // U-B2: windows, when the wall clock steps back
    @Test
    void anExpiredWindowBehindALiveHeadIsNotCounted() {
        var limiter = limiter(100, 1);
        assertThat(limiter.tryAcquire(A, "10.0.0.1")).isTrue();
        clock.advance(Duration.ofMinutes(-1));
        assertThat(limiter.tryAcquire(B, "10.0.0.2")).isTrue();
        // 10.0.0.2's windows started one minute before the live head's, so they expire first and head pruning stops.
        clock.advance(WINDOW);
        assertThat(limiter.tryAcquire(A, "10.0.0.1")).as("the head is still live").isFalse();
        assertThat(limiter.tryAcquire(B, "10.0.0.2")).as("its own window has expired").isTrue();
        assertThat(limiter.size()).isEqualTo(4);
    }

    // U-B2: the cap
    @Test
    void atTheCapTheOldestEntryIsEvictedButNeverThisCallsOwn() {
        var limiter = new GuestLookupLimiter(clock, WINDOW, 1, 1, 4);
        assertThat(limiter.tryAcquire(A, "10.0.0.1")).isTrue();
        clock.advance(Duration.ofSeconds(1));
        assertThat(limiter.tryAcquire(A, "10.0.0.2")).isTrue();
        assertThat(limiter.size()).isEqualTo(4);
        clock.advance(Duration.ofSeconds(1));
        assertThat(limiter.tryAcquire(A, "10.0.0.3")).as("a new client is still served").isTrue();
        assertThat(limiter.size()).isEqualTo(4);
        assertThat(limiter.tryAcquire(A, "10.0.0.1")).as("the oldest client was forgotten").isTrue();
        assertThat(limiter.tryAcquire(A, "10.0.0.3")).as("this call's own entries were kept").isFalse();

        var tight = new GuestLookupLimiter(clock, WINDOW, 1, 1, 2);
        assertThat(tight.tryAcquire(A, "10.0.0.1")).isTrue();
        assertThat(tight.tryAcquire(A, "10.0.0.2")).isTrue();
        assertThat(tight.size()).isEqualTo(2);
        assertThat(tight.tryAcquire(A, "10.0.0.2")).isFalse();

        // The caller's own window is the oldest one: it is kept, or a client would clear its own count and go on.
        var ownClient = new GuestLookupLimiter(clock, WINDOW, 2, 1, 2);
        assertThat(ownClient.tryAcquire(A, "10.0.0.1")).isTrue();
        assertThat(ownClient.tryAcquire(B, "10.0.0.1")).isTrue();
        assertThat(ownClient.tryAcquire("MW-9N5S-14ZF", "10.0.0.1")).as("the client count survived").isFalse();

        var ownPair = new GuestLookupLimiter(clock, WINDOW, 5, 2, 3);
        assertThat(ownPair.tryAcquire(A, "10.0.0.1")).isTrue();
        assertThat(ownPair.tryAcquire(A, "10.0.0.2")).isTrue();
        assertThat(ownPair.tryAcquire(A, "10.0.0.1")).isTrue();
        assertThat(ownPair.tryAcquire(A, "10.0.0.1")).as("the Tracking Number count survived").isFalse();
    }

    @Test
    void theProductionCapIsOneHundredThousandEntries() {
        var limiter = new GuestLookupLimiter(clock, WINDOW, 1, 1);
        for (int i = 0; i < 60_000; i++) {
            assertThat(limiter.tryAcquire(A, "10." + (i >> 16) + "." + ((i >> 8) & 255) + "." + (i & 255))).isTrue();
        }
        assertThat(limiter.size()).isEqualTo(100_000);
    }

    // U-B2: configuration
    @Test
    void aLimitBelowOneOrAWindowBelowOneSecondIsRefused() {
        assertThatIllegalStateException().isThrownBy(() -> new GuestLookupLimiter(clock, WINDOW, 0, 5));
        assertThatIllegalStateException().isThrownBy(() -> new GuestLookupLimiter(clock, WINDOW, 100, 0));
        assertThatIllegalStateException().isThrownBy(() -> new GuestLookupLimiter(clock, Duration.ofMillis(999), 100, 5));
        assertThatIllegalStateException().isThrownBy(() -> new GuestLookupLimiter(clock, null, 100, 5));
        assertThat(new GuestLookupLimiter(clock, Duration.ofSeconds(1), 1, 1).tryAcquire(A, "10.0.0.1")).isTrue();
    }

    // U-B2: concurrency
    @Test
    void concurrentAttemptsNeverExceedTheLimit() throws Exception {
        var limiter = limiter(1000, 5);
        var start = new CountDownLatch(1);
        var calls = new ArrayList<Callable<Boolean>>();
        for (int i = 0; i < 50; i++) calls.add(() -> {
            start.await();
            return limiter.tryAcquire(A, "10.0.0.1");
        });
        try (var pool = Executors.newFixedThreadPool(50)) {
            var futures = calls.stream().map(pool::submit).toList();
            start.countDown();
            int allowed = 0;
            for (var future : futures) if (future.get()) allowed++;
            assertThat(allowed).isEqualTo(5);
        }
    }

    private GuestLookupLimiter limiter(int perClient, int perTrackingNumberAndClient) {
        return new GuestLookupLimiter(clock, WINDOW, perClient, perTrackingNumberAndClient);
    }

    static final class MutableClock extends Clock {
        private Instant now;

        MutableClock(Instant now) { this.now = now; }

        void advance(Duration duration) { now = now.plus(duration); }

        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return now; }
    }
}
