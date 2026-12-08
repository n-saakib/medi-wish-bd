package bd.mediwish.order;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * The guest lookup rate limit (Ticket 30 D9, D10): fixed windows in process memory, one bucket per client address and
 * one per (Tracking Number, client address). An attempt takes one slot in both buckets or in neither. Keys are held
 * only here: never logged or persisted. Counts reset on restart and are not shared between instances.
 */
@Component
class GuestLookupLimiter {
    static final int MAX_ENTRIES = 100_000;

    private final Clock clock;
    private final Duration window;
    private final int perClient;
    private final int perTrackingNumberAndClient;
    private final int maxEntries;
    /** Windows in insertion order; with a non-decreasing clock that is oldest start first. */
    private final LinkedHashMap<String, Window> windows = new LinkedHashMap<>();

    @Autowired
    GuestLookupLimiter(Clock clock, @Value("${app.guest-orders.lookup-limits.window}") Duration window,
                       @Value("${app.guest-orders.lookup-limits.per-client}") int perClient,
                       @Value("${app.guest-orders.lookup-limits.per-tracking-number-and-client}")
                       int perTrackingNumberAndClient) {
        this(clock, window, perClient, perTrackingNumberAndClient, MAX_ENTRIES);
    }

    GuestLookupLimiter(Clock clock, Duration window, int perClient, int perTrackingNumberAndClient, int maxEntries) {
        if (window == null || window.toSeconds() < 1) {
            throw new IllegalStateException("guest-orders lookup-limits window must be at least one second");
        }
        if (perClient < 1 || perTrackingNumberAndClient < 1) {
            throw new IllegalStateException("guest-orders lookup limits must be at least one");
        }
        if (maxEntries < 2) throw new IllegalStateException("guest-orders lookup limiter needs room for two entries");
        this.clock = clock;
        this.window = window;
        this.perClient = perClient;
        this.perTrackingNumberAndClient = perTrackingNumberAndClient;
        this.maxEntries = maxEntries;
    }

    /**
     * Takes one slot for this lookup, or none: false when either bucket is full. The client bucket is checked first, so
     * a full client never creates a Tracking Number entry; a refused call creates no entry at all.
     */
    synchronized boolean tryAcquire(String trackingNumber, String client) {
        Instant now = clock.instant();
        prune(now);
        String clientKey = "c|" + clientKey(client);
        String pairKey = "t|" + trackingNumber + "|" + clientKey;
        Window byClient = live(clientKey, now);
        if (byClient != null && byClient.count >= perClient) return false;
        Window byPair = live(pairKey, now);
        if (byPair != null && byPair.count >= perTrackingNumberAndClient) return false;
        if (byClient == null) windows.put(clientKey, byClient = new Window(now));
        if (byPair == null) windows.put(pairKey, byPair = new Window(now));
        byClient.count++;
        byPair.count++;
        evict(clientKey, pairKey);
        return true;
    }

    /** Current entry count, for tests. */
    synchronized int size() {
        return windows.size();
    }

    /**
     * This key's window, or null when it has none or it has expired. The wall clock can step back, so an expired window
     * may sit behind a live head that {@link #prune} stopped at; it is removed here and created again at the tail.
     */
    private Window live(String key, Instant now) {
        Window found = windows.get(key);
        if (found == null || now.isBefore(found.start.plus(window))) return found;
        windows.remove(key);
        return null;
    }

    /** Removes expired windows from the head only; the first live one ends the scan. */
    private void prune(Instant now) {
        Iterator<Window> head = windows.values().iterator();
        while (head.hasNext() && !now.isBefore(head.next().start.plus(window))) head.remove();
    }

    /** At the cap, drops the oldest entries, never one of this call's. */
    private void evict(String clientKey, String pairKey) {
        Iterator<Map.Entry<String, Window>> head = windows.entrySet().iterator();
        while (windows.size() > maxEntries && head.hasNext()) {
            String key = head.next().getKey();
            if (!key.equals(clientKey) && !key.equals(pairKey)) head.remove();
        }
    }

    /**
     * The client address as a literal (never a DNS lookup): an IPv4 address, including an IPv4-mapped IPv6 form, as
     * itself; an IPv6 address by its /64 prefix. A value that is not an address literal is kept as given.
     */
    static String clientKey(String client) {
        InetAddress address;
        try {
            address = InetAddress.ofLiteral(client);
        } catch (IllegalArgumentException | NullPointerException notALiteral) {
            return String.valueOf(client);
        }
        if (address instanceof Inet4Address) return address.getHostAddress();
        byte[] bytes = address.getAddress();
        return HexFormat.of().formatHex(bytes, 0, 8) + "/64";
    }

    private static final class Window {
        private final Instant start;
        private int count;

        private Window(Instant start) {
            this.start = start;
        }
    }
}
