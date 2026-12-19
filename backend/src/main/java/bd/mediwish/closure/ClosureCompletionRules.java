package bd.mediwish.closure;

import bd.mediwish.user.AccountState;
import bd.mediwish.user.UserRole;

/** The pure completion predicate, in the order of the plan's check table: closed, active, not a Customer, open work. */
final class ClosureCompletionRules {
    private ClosureCompletionRules() {}

    /** Decides for an existing User row; {@code openCount} is read only when the earlier checks pass. */
    static ClosureOutcome decide(AccountState state, UserRole role, int openCount) {
        if (state == AccountState.CLOSED) return ClosureOutcome.ALREADY_CLOSED;
        if (state == AccountState.ACTIVE) return ClosureOutcome.NOT_REQUESTED;
        if (role != UserRole.CUSTOMER) return ClosureOutcome.SKIPPED_NOT_CUSTOMER;
        return openCount > 0 ? ClosureOutcome.WAITING : ClosureOutcome.COMPLETE;
    }
}
