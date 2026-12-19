package bd.mediwish.closure;

/** What one completion attempt found and did; only {@code COMPLETE} wrote anything. */
enum ClosureOutcome {
    /** No such User row. */
    NOT_FOUND,
    /** Already {@code CLOSED}: an idempotent replay. */
    ALREADY_CLOSED,
    /** {@code ACTIVE}: closure was never requested. */
    NOT_REQUESTED,
    /** A closing account that is no longer a Customer (a role change after the request); left as it is. */
    SKIPPED_NOT_CUSTOMER,
    /** Unfinished Order work remains. */
    WAITING,
    /** The removal plan ran and the account is now {@code CLOSED}. */
    COMPLETE
}
