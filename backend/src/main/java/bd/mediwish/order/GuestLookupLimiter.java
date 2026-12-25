package bd.mediwish.order;

import bd.mediwish.auth.AttemptWindows;
import bd.mediwish.auth.AttemptWindows.Bucket;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Duration;

/**
 * The guest lookup rate limit (Ticket 30 D9, D10): one bucket per client address and one per (Tracking Number, client
 * address), in {@link AttemptWindows}. An attempt takes one slot in both buckets or in neither.
 */
@Component
class GuestLookupLimiter {
    private final AttemptWindows windows;
    private final int perClient;
    private final int perTrackingNumberAndClient;

    @Autowired
    GuestLookupLimiter(Clock clock, @Value("${app.guest-orders.lookup-limits.window}") Duration window,
                       @Value("${app.guest-orders.lookup-limits.per-client}") int perClient,
                       @Value("${app.guest-orders.lookup-limits.per-tracking-number-and-client}")
                       int perTrackingNumberAndClient) {
        this(clock, window, perClient, perTrackingNumberAndClient, AttemptWindows.MAX_ENTRIES);
    }

    GuestLookupLimiter(Clock clock, Duration window, int perClient, int perTrackingNumberAndClient, int maxEntries) {
        if (perClient < 1 || perTrackingNumberAndClient < 1) {
            throw new IllegalStateException("guest-orders lookup limits must be at least one");
        }
        this.windows = new AttemptWindows(clock, window, maxEntries);
        this.perClient = perClient;
        this.perTrackingNumberAndClient = perTrackingNumberAndClient;
    }

    /**
     * Takes one slot for this lookup, or none: false when either bucket is full. The client bucket is checked first, so
     * a full client never creates a Tracking Number entry; a refused call creates no entry at all.
     */
    boolean tryAcquire(String trackingNumber, String client) {
        String clientKey = "c|" + AttemptWindows.clientKey(client);
        return windows.tryAcquire(new Bucket(clientKey, perClient),
                new Bucket("t|" + trackingNumber + "|" + clientKey, perTrackingNumberAndClient)) != null;
    }

    /** Current entry count, for tests. */
    int size() {
        return windows.size();
    }
}
