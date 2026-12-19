package bd.mediwish.closure;

import bd.mediwish.auth.ClosedAccountCredentials;
import bd.mediwish.order.OpenOrderWork;
import bd.mediwish.user.AccountState;
import bd.mediwish.user.User;
import bd.mediwish.user.UserRepository;
import bd.mediwish.user.UserRole;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.UUID;

/**
 * Account Closure completion (Ticket 47), the one unit used by the request and by the sweep. {@link #complete} locks the
 * {@code users} row first (the lock every command that touches several rows takes), rechecks the state, the role and the
 * open count with {@link ClosureCompletionRules}, and for {@code COMPLETE} applies the removal plan in one transaction:
 * address book and cart rows, then the credentials (sessions, recovery codes, attempt counter, audit row), then the
 * {@code users} row. A failure rolls everything back and leaves the account {@code CLOSURE_REQUESTED}, so a later pass
 * retries. Orders and their evidence are never touched. Logs nothing.
 */
@Service
class AccountClosureCompletion {
    private final UserRepository users;
    private final OpenOrderWork openWork;
    private final ClosureDataRemoval removal;
    private final ClosedAccountCredentials credentials;
    private final Clock clock;

    AccountClosureCompletion(UserRepository users, OpenOrderWork openWork, ClosureDataRemoval removal,
                             ClosedAccountCredentials credentials, Clock clock) {
        this.users = users;
        this.openWork = openWork;
        this.removal = removal;
        this.credentials = credentials;
        this.clock = clock;
    }

    /** Completes one account if it is closing, a Customer and has nothing open; otherwise changes nothing. */
    @Transactional
    ClosureOutcome complete(UUID userId) {
        User user = users.findByIdForUpdate(userId).orElse(null);
        if (user == null) return ClosureOutcome.NOT_FOUND;
        AccountState state = user.accountState();
        UserRole role = user.role();
        // The count only matters for a closing Customer: the earlier checks answer without reading any Order.
        int open = ClosureCompletionRules.decide(state, role, 0) == ClosureOutcome.COMPLETE ? openWork.count(userId) : 0;
        ClosureOutcome outcome = ClosureCompletionRules.decide(state, role, open);
        if (outcome == ClosureOutcome.COMPLETE) completeLocked(user, clock.instant());
        return outcome;
    }

    /**
     * The removal plan for a User whose row the caller already holds locked in the current transaction (the request
     * after a zero count, or {@link #complete}). The time is truncated to microseconds, as the column keeps it.
     */
    void completeLocked(User user, Instant now) {
        removal.deleteFor(user.id());
        credentials.retire(user.id());
        user.completeClosure(now.truncatedTo(ChronoUnit.MICROS), credentials.hadStaffRole(user.id()));
    }
}
