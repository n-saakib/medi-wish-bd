package bd.mediwish.order;

import bd.mediwish.auth.AttemptWindows;
import bd.mediwish.auth.AttemptWindows.Bucket;
import bd.mediwish.auth.TooManyAttemptsException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Duration;

/**
 * The guest placement rate limit (Ticket 78): one bucket per order mobile number, one per guest binding and one per
 * client address, in {@link AttemptWindows}. A placement takes one slot in all three or in none, and never gets it back.
 */
@Component
class GuestPlacementLimiter {
    private final AttemptWindows windows;
    private final int perMobile;
    private final int perBrowser;
    private final int perClient;

    GuestPlacementLimiter(Clock clock, @Value("${app.checkout.guest-placement-limits.window}") Duration window,
                          @Value("${app.checkout.guest-placement-limits.per-mobile}") int perMobile,
                          @Value("${app.checkout.guest-placement-limits.per-browser}") int perBrowser,
                          @Value("${app.checkout.guest-placement-limits.per-client}") int perClient) {
        if (perMobile < 1 || perBrowser < 1 || perClient < 1) {
            throw new IllegalStateException("guest placement limits must be at least one");
        }
        this.windows = new AttemptWindows(clock, window, AttemptWindows.MAX_ENTRIES);
        this.perMobile = perMobile;
        this.perBrowser = perBrowser;
        this.perClient = perClient;
    }

    /**
     * Takes one slot for this placement. {@code mobile} is the parsed, canonical order mobile and {@code bindingHash}
     * the hash of the binding cookie, never its value. A full bucket throws, and then no bucket is counted.
     */
    void acquire(String mobile, String bindingHash, String client) {
        if (windows.tryAcquire(new Bucket("m|" + mobile, perMobile), new Bucket("b|" + bindingHash, perBrowser),
                new Bucket("c|" + AttemptWindows.clientKey(client), perClient)) == null) {
            throw new TooManyAttemptsException();
        }
    }
}
