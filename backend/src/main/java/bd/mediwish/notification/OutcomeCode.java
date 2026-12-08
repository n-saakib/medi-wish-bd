package bd.mediwish.notification;

/**
 * Why an attempt did not end {@code SENT}; mirrors {@code ck_notification_deliveries_outcome}. Each code has one class:
 * a final code fails the delivery at once, a retryable or unknown one is retried with backoff until max-attempts.
 */
enum OutcomeCode {
    /** The provider definitively refused this message. */
    REJECTED(Kind.FINAL),
    /** No current email at send time; the adapter was not called. */
    NO_RECIPIENT(Kind.FINAL),
    /** The message could not be built locally; the adapter was not called. */
    LOCAL_FAILURE(Kind.FINAL),
    /** The provider definitely did not accept (unreachable, throttled, temporary error). */
    PROVIDER_UNAVAILABLE(Kind.RETRYABLE),
    /** The request may have reached the provider: provider {@code Unknown}, timeout or adapter exception. */
    PROVIDER_UNKNOWN(Kind.UNKNOWN),
    /** The lease expired before a result was recorded (crash or hang after the claim). */
    INTERRUPTED(Kind.UNKNOWN);

    enum Kind { FINAL, RETRYABLE, UNKNOWN }

    final Kind kind;

    OutcomeCode(Kind kind) {
        this.kind = kind;
    }
}
