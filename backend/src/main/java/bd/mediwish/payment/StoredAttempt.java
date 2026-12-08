package bd.mediwish.payment;

import java.math.BigDecimal;
import java.util.UUID;

/** A stored Payment Attempt as a decision reads it. {@code toString} leaves out the gateway URL. */
record StoredAttempt(UUID id, UUID attemptKey, String fingerprint, BigDecimal amount, AttemptState state,
                     String gatewayUrl) {
    @Override
    public String toString() {
        return "StoredAttempt[id=" + id + ", state=" + state + "]";
    }
}
