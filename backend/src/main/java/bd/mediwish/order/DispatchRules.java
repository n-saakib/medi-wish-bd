package bd.mediwish.order;

import bd.mediwish.user.AccountState;
import bd.mediwish.user.UserRole;

/**
 * Ticket 40 dispatch rules as pure functions (implementation plan D5, D7, D11, D12). The services read the inputs under
 * the Order row lock and act on the answer; nothing here reads or writes. Only {@code CONFIRMED -> READY_FOR_DELIVERY}
 * (ready), a new assignee while {@code READY_FOR_DELIVERY} (reassign) and {@code READY_FOR_DELIVERY -> OUT_FOR_DELIVERY}
 * (pickup) are accepted; no command leads back to {@code CONFIRMED}.
 */
final class DispatchRules {
    static final String CONFIRMED = "CONFIRMED";
    static final String READY = "READY_FOR_DELIVERY";
    static final String OUT = "OUT_FOR_DELIVERY";

    /** A command's answer: accepted, {@code 404} (outside the caller's visibility) or {@code 409 STALE_UPDATE}. */
    enum Outcome { OK, NOT_FOUND, STALE }

    private DispatchRules() {}

    /** OD1, OD11: only an {@code ACTIVE} User whose one role is exactly DeliveryPerson can be assigned or pick up. */
    static boolean eligible(UserRole role, AccountState state) {
        return role == UserRole.DELIVERY_PERSON && state == AccountState.ACTIVE;
    }

    /** D5: the statuses a DeliveryPerson's list and pickup can see. */
    static boolean visible(String status) {
        return READY.equals(status) || OUT.equals(status);
    }

    /** D14, OD10: pickup is offered only while Ready and only when review lets the Order be dispatched. */
    static boolean pickupAllowed(String status, ReviewState review) {
        return READY.equals(status) && review.permitsDispatch();
    }

    /** Ready: a {@code CONFIRMED} Order at the expected version and an eligible target; anything else is stale. */
    static Outcome ready(String status, long version, long expected, boolean targetEligible) {
        if (version != expected || !CONFIRMED.equals(status) || !targetEligible) return Outcome.STALE;
        return Outcome.OK;
    }

    /** Reassign: a {@code READY_FOR_DELIVERY} Order at the expected version and an eligible, different target. */
    static Outcome reassign(String status, long version, long expected, boolean targetEligible, boolean sameAssignee) {
        if (version != expected || !READY.equals(status) || !targetEligible || sameAssignee) return Outcome.STALE;
        return Outcome.OK;
    }

    /**
     * Pickup in D12 order: visibility first (the caller is the assignee, is eligible and the Order is Ready or Out),
     * so a non-assignee or ineligible caller is {@code NOT_FOUND} whatever the version; then version and status; then
     * the review gate (T37-HOOK) for the locked contents revision.
     */
    static Outcome pickup(boolean isAssignee, boolean actorEligible, String status, long version, long expected,
                          ReviewState review) {
        if (!isAssignee || !actorEligible || !visible(status)) return Outcome.NOT_FOUND;
        if (version != expected || !READY.equals(status)) return Outcome.STALE;
        return review.permitsDispatch() ? Outcome.OK : Outcome.STALE;
    }
}
