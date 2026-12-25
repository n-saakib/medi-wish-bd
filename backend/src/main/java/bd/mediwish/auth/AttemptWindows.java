package bd.mediwish.auth;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.Iterator;
import java.util.LinkedHashMap;

/**
 * Fixed attempt windows in process memory, for the guest lookup limit (Ticket 30), the public auth limits (Ticket 77)
 * and the guest placement limit (Ticket 78). An attempt takes one slot in every bucket it names or in none. Keys are
 * held only here: never logged or persisted. Counts reset on restart and are not shared between instances.
 */
public final class AttemptWindows {
    public static final int MAX_ENTRIES = 100_000;

    private final Clock clock;
    private final Duration window;
    private final int maxEntries;
    /** Windows in insertion order; with a non-decreasing clock that is oldest start first. */
    private final LinkedHashMap<String, Window> windows = new LinkedHashMap<>();

    public AttemptWindows(Clock clock, Duration window, int maxEntries) {
        if (window == null || window.toSeconds() < 1) {
            throw new IllegalStateException("attempt window must be at least one second");
        }
        if (maxEntries < 2) throw new IllegalStateException("attempt windows need room for two entries");
        this.clock = clock;
        this.window = window;
        this.maxEntries = maxEntries;
    }

    public record Bucket(String key, int limit) {}

    /** What one attempt took, for {@link #release}. */
    public static final class Slot {
        private final Bucket[] buckets;
        private final Window[] taken;

        private Slot(Bucket[] buckets, Window[] taken) {
            this.buckets = buckets;
            this.taken = taken;
        }
    }

    /**
     * Takes one slot in every bucket, or none: null when a bucket is full. The buckets are checked in the given order,
     * and a refused call creates no entry.
     */
    public synchronized Slot tryAcquire(Bucket... buckets) {
        Instant now = clock.instant();
        prune(now);
        Window[] taken = new Window[buckets.length];
        for (int i = 0; i < buckets.length; i++) {
            taken[i] = live(buckets[i].key(), now);
            if (taken[i] != null && taken[i].count >= buckets[i].limit()) return null;
        }
        for (int i = 0; i < buckets.length; i++) {
            if (taken[i] == null) windows.put(buckets[i].key(), taken[i] = new Window(now));
            taken[i].count++;
        }
        evict(buckets);
        return new Slot(buckets, taken);
    }

    /**
     * Gives the slot back to the windows it was taken from. A window that has since replaced an expired or evicted one
     * under the same key is not reduced; a window left at zero is removed.
     */
    public synchronized void release(Slot slot) {
        for (int i = 0; i < slot.taken.length; i++) {
            if (--slot.taken[i].count == 0) windows.remove(slot.buckets[i].key(), slot.taken[i]);
        }
    }

    /** Current entry count, for tests. */
    public synchronized int size() {
        return windows.size();
    }

    /**
     * The client address as a literal (never a DNS lookup): an IPv4 address, including an IPv4-mapped IPv6 form, as
     * itself; an IPv6 address by its /64 prefix. A value that is not an address literal is kept as given.
     */
    public static String clientKey(String client) {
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
    private void evict(Bucket[] own) {
        Iterator<String> head = windows.keySet().iterator();
        while (windows.size() > maxEntries && head.hasNext()) {
            String key = head.next();
            if (Arrays.stream(own).noneMatch(bucket -> bucket.key().equals(key))) head.remove();
        }
    }

    private static final class Window {
        private final Instant start;
        private int count;

        private Window(Instant start) {
            this.start = start;
        }
    }
}
