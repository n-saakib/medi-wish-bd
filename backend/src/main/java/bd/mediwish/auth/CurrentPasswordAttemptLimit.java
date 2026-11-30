package bd.mediwish.auth;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.time.Duration;
import java.time.Instant;
import java.util.UUID;

/** One User's wrong current-password count in the open window; a correct password deletes the row. */
@Entity
@Table(name = "current_password_attempt_limits")
class CurrentPasswordAttemptLimit {
    @Id
    @Column(name = "user_id")
    private UUID userId;
    @Column(name = "window_started_at", nullable = false)
    private Instant windowStartedAt;
    @Column(nullable = false)
    private int attempts;

    protected CurrentPasswordAttemptLimit() {}

    CurrentPasswordAttemptLimit(UUID userId, Instant windowStartedAt, int attempts) {
        this.userId = userId;
        this.windowStartedAt = windowStartedAt;
        this.attempts = attempts;
    }

    int attempts() { return attempts; }

    /** No row, an expired window or fewer than {@code maximum} wrong attempts allows one more check. */
    static boolean allows(CurrentPasswordAttemptLimit limit, Instant now, int maximum, Duration window) {
        return limit == null || expired(limit, now, window) || limit.attempts < maximum;
    }

    /** Counts a wrong attempt, starting a new window when the previous one has ended. */
    static CurrentPasswordAttemptLimit afterWrongAttempt(UUID userId, CurrentPasswordAttemptLimit previous,
                                                         Instant now, Duration window) {
        if (previous == null || expired(previous, now, window)) return new CurrentPasswordAttemptLimit(userId, now, 1);
        previous.attempts += 1;
        return previous;
    }

    private static boolean expired(CurrentPasswordAttemptLimit limit, Instant now, Duration window) {
        return !now.isBefore(limit.windowStartedAt.plus(window));
    }
}
