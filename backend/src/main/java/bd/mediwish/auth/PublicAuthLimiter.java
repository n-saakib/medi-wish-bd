package bd.mediwish.auth;

import bd.mediwish.auth.AttemptWindows.Bucket;
import bd.mediwish.auth.AttemptWindows.Slot;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Duration;

/**
 * The attempt limits of sign-in, registration and recovery completion (Ticket 77), per client address (IPv6 by /64),
 * and for sign-in also per identifier and address. A full bucket throws {@link TooManyAttemptsException}.
 */
@Component
class PublicAuthLimiter {
    private final AttemptWindows windows;
    private final int signInPerIdentifierAndClient;
    private final int signInPerClient;
    private final int registrationPerClient;
    private final int recoveryPerClient;

    PublicAuthLimiter(Clock clock, @Value("${app.auth.attempt-limits.window}") Duration window,
                      @Value("${app.auth.attempt-limits.sign-in-per-identifier-and-client}")
                      int signInPerIdentifierAndClient,
                      @Value("${app.auth.attempt-limits.sign-in-per-client}") int signInPerClient,
                      @Value("${app.auth.attempt-limits.registration-per-client}") int registrationPerClient,
                      @Value("${app.auth.attempt-limits.recovery-per-client}") int recoveryPerClient) {
        if (signInPerIdentifierAndClient < 1 || signInPerClient < 1 || registrationPerClient < 1
                || recoveryPerClient < 1) {
            throw new IllegalStateException("auth attempt limits must be at least one");
        }
        this.windows = new AttemptWindows(clock, window, AttemptWindows.MAX_ENTRIES);
        this.signInPerIdentifierAndClient = signInPerIdentifierAndClient;
        this.signInPerClient = signInPerClient;
        this.registrationPerClient = registrationPerClient;
        this.recoveryPerClient = recoveryPerClient;
    }

    /**
     * Takes the sign-in slot before the password check; {@link #release} gives it back. The address bucket is first, so
     * a full address never creates an identifier entry.
     */
    Slot signIn(String identifierKey, String client) {
        String clientKey = AttemptWindows.clientKey(client);
        return acquire(new Bucket("s|" + clientKey, signInPerClient),
                new Bucket("i|" + clientKey + "|" + identifierKey, signInPerIdentifierAndClient));
    }

    void release(Slot slot) {
        windows.release(slot);
    }

    void registration(String client) {
        acquire(new Bucket("r|" + AttemptWindows.clientKey(client), registrationPerClient));
    }

    void recovery(String client) {
        acquire(new Bucket("v|" + AttemptWindows.clientKey(client), recoveryPerClient));
    }

    private Slot acquire(Bucket... buckets) {
        Slot slot = windows.tryAcquire(buckets);
        if (slot == null) throw new TooManyAttemptsException();
        return slot;
    }
}
