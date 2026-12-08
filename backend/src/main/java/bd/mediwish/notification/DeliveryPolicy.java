package bd.mediwish.notification;

import java.time.Duration;
import java.time.Instant;

/**
 * The bounded retry rule (E9, D3), the only place it lives. Accepted ends {@code SENT}; a final outcome ends
 * {@code FAILED} at once; a retryable or unknown outcome below {@code max-attempts} waits
 * {@code min(retry-base x 4^(attempt-1), 1 h)} as {@code PENDING}; at {@code max-attempts} it ends {@code UNKNOWN} when
 * that last outcome was unknown, else {@code FAILED}. No jitter. The factor and cap are public so tests compute due times.
 */
public final class DeliveryPolicy {
    public static final int BACKOFF_FACTOR = 4;
    public static final Duration MAX_BACKOFF = Duration.ofHours(1);

    private final int maxAttempts;
    private final Duration retryBase;

    DeliveryPolicy(int maxAttempts, Duration retryBase) {
        this.maxAttempts = maxAttempts;
        this.retryBase = retryBase;
    }

    /** The state, outcome and due time a delivery moves to; {@code nextAttemptAt} is set only for {@code PENDING}. */
    record Transition(DeliveryState state, OutcomeCode outcome, Instant nextAttemptAt) {}

    static Transition sent() {
        return new Transition(DeliveryState.SENT, null, null);
    }

    /** The move after attempt number {@code attempt} ended with {@code outcome} at {@code now}. */
    Transition after(OutcomeCode outcome, int attempt, Instant now) {
        if (outcome.kind == OutcomeCode.Kind.FINAL) return new Transition(DeliveryState.FAILED, outcome, null);
        if (attempt < maxAttempts) return new Transition(DeliveryState.PENDING, outcome, now.plus(backoff(attempt)));
        return new Transition(outcome.kind == OutcomeCode.Kind.UNKNOWN ? DeliveryState.UNKNOWN : DeliveryState.FAILED,
                outcome, null);
    }

    /** The wait after attempt {@code attempt}: retry-base x 4^(attempt-1), capped at one hour. */
    Duration backoff(int attempt) {
        Duration wait = retryBase;
        for (int i = 1; i < attempt && wait.compareTo(MAX_BACKOFF) < 0; i++) wait = wait.multipliedBy(BACKOFF_FACTOR);
        return wait.compareTo(MAX_BACKOFF) > 0 ? MAX_BACKOFF : wait;
    }
}
