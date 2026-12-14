package bd.mediwish.order;

import bd.mediwish.user.AccountState;
import bd.mediwish.user.UserRole;
import org.junit.jupiter.api.Test;

import java.util.List;

import static bd.mediwish.order.DispatchRules.Outcome.NOT_FOUND;
import static bd.mediwish.order.DispatchRules.Outcome.OK;
import static bd.mediwish.order.DispatchRules.Outcome.STALE;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 40: eligibility (OD1, OD11), the ready and reassign refusals (all stale), and pickup's D12 check order where
 * visibility comes before the version and the review gate. Ticket 41 U-B1: over every status, only the five outcome
 * transitions are accepted, nothing leaves {@code DELIVERED}, {@code RETURNED} or {@code CANCELLED}, and the assignee
 * outcome checks visibility (D6) before the version; staff failed, retry and returned check status and version only
 * (eligibility is read by the service). Ticket 43 U-B2: returned also accepts Out, but only with a Cancellation Request;
 * the assignee's outcome rule is unchanged by a request (AC4).
 */
class DispatchRulesTest {
    private static final List<String> STATUSES =
            List.of("PLACED", "CONFIRMED", "READY_FOR_DELIVERY", "OUT_FOR_DELIVERY", "CANCELLED");
    /** Ticket 41: every status after {@code 041-delivery-outcomes}. */
    private static final List<String> ALL_STATUSES = List.of("PLACED", "CONFIRMED", "READY_FOR_DELIVERY",
            "OUT_FOR_DELIVERY", "FAILED_DELIVERY", "DELIVERED", "RETURNED", "CANCELLED");

    @Test
    void onlyAnActiveDeliveryPersonIsEligible() {
        for (var role : UserRole.values()) {
            for (var state : AccountState.values()) {
                assertThat(DispatchRules.eligible(role, state)).as(role + " " + state)
                        .isEqualTo(role == UserRole.DELIVERY_PERSON && state == AccountState.ACTIVE);
            }
        }
    }

    @Test
    void readyAcceptsOnlyAConfirmedOrderAtTheVersionWithAnEligibleTarget() {
        assertThat(DispatchRules.ready("CONFIRMED", 4, 4, true)).isEqualTo(OK);
        assertThat(DispatchRules.ready("CONFIRMED", 4, 3, true)).isEqualTo(STALE);
        assertThat(DispatchRules.ready("CONFIRMED", 4, 5, true)).isEqualTo(STALE);
        assertThat(DispatchRules.ready("CONFIRMED", 4, 4, false)).isEqualTo(STALE);
        for (String status : STATUSES) {
            if (!status.equals("CONFIRMED")) assertThat(DispatchRules.ready(status, 4, 4, true)).as(status)
                    .isEqualTo(STALE);
        }
    }

    @Test
    void reassignAcceptsOnlyAReadyOrderAtTheVersionWithAnotherEligibleTarget() {
        assertThat(DispatchRules.reassign("READY_FOR_DELIVERY", 6, 6, true, false)).isEqualTo(OK);
        assertThat(DispatchRules.reassign("READY_FOR_DELIVERY", 6, 6, true, true)).isEqualTo(STALE);
        assertThat(DispatchRules.reassign("READY_FOR_DELIVERY", 6, 6, false, false)).isEqualTo(STALE);
        assertThat(DispatchRules.reassign("READY_FOR_DELIVERY", 6, 5, true, false)).isEqualTo(STALE);
        assertThat(DispatchRules.reassign("READY_FOR_DELIVERY", 6, 7, true, false)).isEqualTo(STALE);
        for (String status : STATUSES) {
            if (!status.equals("READY_FOR_DELIVERY")) assertThat(DispatchRules.reassign(status, 6, 6, true, false))
                    .as(status).isEqualTo(STALE);
        }
    }

    @Test
    void pickupChecksVisibilityThenVersionAndStatusThenReview() {
        String ready = "READY_FOR_DELIVERY";
        assertThat(DispatchRules.pickup(true, true, ready, 7, 7, ReviewState.NOT_REQUIRED)).isEqualTo(OK);
        assertThat(DispatchRules.pickup(true, true, ready, 7, 7, ReviewState.APPROVED)).isEqualTo(OK);
        // Outside visibility: 404 whatever the version or review.
        assertThat(DispatchRules.pickup(false, true, ready, 7, 6, ReviewState.PENDING)).isEqualTo(NOT_FOUND);
        assertThat(DispatchRules.pickup(true, false, ready, 7, 7, ReviewState.APPROVED)).isEqualTo(NOT_FOUND);
        for (String status : List.of("PLACED", "CONFIRMED", "CANCELLED")) {
            assertThat(DispatchRules.pickup(true, true, status, 7, 7, ReviewState.APPROVED)).as(status)
                    .isEqualTo(NOT_FOUND);
        }
        // Visible but stale: wrong version, already out (a replay), then a review that blocks dispatch.
        assertThat(DispatchRules.pickup(true, true, ready, 7, 6, ReviewState.PENDING)).isEqualTo(STALE);
        assertThat(DispatchRules.pickup(true, true, "OUT_FOR_DELIVERY", 8, 7, ReviewState.APPROVED)).isEqualTo(STALE);
        assertThat(DispatchRules.pickup(true, true, "OUT_FOR_DELIVERY", 8, 8, ReviewState.APPROVED)).isEqualTo(STALE);
        assertThat(DispatchRules.pickup(true, true, ready, 7, 7, ReviewState.PENDING)).isEqualTo(STALE);
        assertThat(DispatchRules.pickup(true, true, ready, 7, 7, ReviewState.REJECTED)).isEqualTo(STALE);
    }

    @Test
    void pickupIsOfferedOnlyWhileReadyAndPermitted() {
        for (String status : STATUSES) {
            for (var review : ReviewState.values()) {
                assertThat(DispatchRules.pickupAllowed(status, review)).as(status + " " + review)
                        .isEqualTo(status.equals("READY_FOR_DELIVERY") && review.permitsDispatch());
            }
        }
    }

    // Ticket 41 U-B1 (D6)
    @Test
    void theAssignedSetIsReadyOutAndTheOutcomeStatuses() {
        for (String status : ALL_STATUSES) {
            assertThat(DispatchRules.assigned(status)).as(status).isEqualTo(!List.of("PLACED", "CONFIRMED",
                    "CANCELLED").contains(status));
        }
    }

    // Ticket 41 U-B1 (D2, D6)
    @Test
    void anOutcomeIsAcceptedOnlyFromOutAndChecksVisibilityBeforeTheVersion() {
        for (String status : ALL_STATUSES) {
            var expected = !DispatchRules.assigned(status) ? NOT_FOUND : status.equals("OUT_FOR_DELIVERY") ? OK : STALE;
            assertThat(DispatchRules.outcome(true, true, status, 9, 9)).as(status).isEqualTo(expected);
            // Non-assignee or ineligible caller: 404 whatever the status or version.
            assertThat(DispatchRules.outcome(false, true, status, 9, 9)).as(status).isEqualTo(NOT_FOUND);
            assertThat(DispatchRules.outcome(false, true, status, 9, 8)).as(status).isEqualTo(NOT_FOUND);
            assertThat(DispatchRules.outcome(true, false, status, 9, 9)).as(status).isEqualTo(NOT_FOUND);
        }
        // The assignee at a wrong version, or replaying their own outcome on a terminal Order, is stale.
        assertThat(DispatchRules.outcome(true, true, "OUT_FOR_DELIVERY", 9, 8)).isEqualTo(STALE);
        assertThat(DispatchRules.outcome(true, true, "OUT_FOR_DELIVERY", 9, 10)).isEqualTo(STALE);
        assertThat(DispatchRules.outcome(true, true, "DELIVERED", 10, 9)).isEqualTo(STALE);
        assertThat(DispatchRules.outcome(true, true, "FAILED_DELIVERY", 10, 10)).isEqualTo(STALE);
        // Every role and account state but an active DeliveryPerson is an ineligible caller.
        for (var role : UserRole.values()) {
            for (var state : AccountState.values()) {
                assertThat(DispatchRules.outcome(true, DispatchRules.eligible(role, state), "OUT_FOR_DELIVERY", 9, 9))
                        .as(role + " " + state).isEqualTo(DispatchRules.eligible(role, state) ? OK : NOT_FOUND);
            }
        }
    }

    // Ticket 41 U-B1 (OD3): the assignee's eligibility is checked by the service (StaffOrderServiceTest).
    @Test
    void staffRecordAFailureOnlyOnAnOutOrderAtTheVersion() {
        for (String status : ALL_STATUSES) {
            assertThat(DispatchRules.staffFailed(status, 9, 9)).as(status)
                    .isEqualTo(status.equals("OUT_FOR_DELIVERY") ? OK : STALE);
        }
        assertThat(DispatchRules.staffFailed("OUT_FOR_DELIVERY", 9, 8)).isEqualTo(STALE);
        assertThat(DispatchRules.staffFailed("OUT_FOR_DELIVERY", 9, 10)).isEqualTo(STALE);
    }

    // Ticket 41 U-B1 (D7, OD4): retry; a retry target's eligibility is checked by the service.
    @Test
    void aRetryIsAcceptedOnlyFromFailedAtTheVersion() {
        for (String status : ALL_STATUSES) {
            assertThat(DispatchRules.fromFailed(status, 9, 9)).as(status)
                    .isEqualTo(status.equals("FAILED_DELIVERY") ? OK : STALE);
        }
        assertThat(DispatchRules.fromFailed("FAILED_DELIVERY", 9, 8)).isEqualTo(STALE);
        assertThat(DispatchRules.fromFailed("FAILED_DELIVERY", 9, 10)).isEqualTo(STALE);
    }

    // Ticket 43 U-B2 (D7): Failed is returned with or without a request, Out only with one; nothing else, at the version.
    @Test
    void returnedIsAcceptedFromFailedAndFromOutOnlyWithARequest() {
        for (String status : ALL_STATUSES) {
            boolean failed = status.equals("FAILED_DELIVERY");
            boolean out = status.equals("OUT_FOR_DELIVERY");
            assertThat(DispatchRules.returned(status, 9, 9, false)).as(status + " without a request")
                    .isEqualTo(failed ? OK : STALE);
            assertThat(DispatchRules.returned(status, 9, 9, true)).as(status + " with a request")
                    .isEqualTo(failed || out ? OK : STALE);
            assertThat(DispatchRules.returned(status, 9, 8, true)).as(status + " stale version").isEqualTo(STALE);
            assertThat(DispatchRules.returned(status, 9, 10, true)).as(status + " future version").isEqualTo(STALE);
        }
    }

    // Ticket 43 U-B2 (D8, AC4): pins only the signature (no request parameter); the behaviour is pinned by
    // DeliveryOrderServiceTest and IT-43-02, which read no request.
    @Test
    void theAssigneesOutcomeRuleTakesNoRequest() {
        assertThat(DispatchRules.outcome(true, true, "OUT_FOR_DELIVERY", 9, 9)).isEqualTo(OK);
    }

    // Ticket 41 U-B1 (D2, SPEC-128): no rule leaves a terminal status, and Ticket 40's rules ignore the new statuses.
    @Test
    void nothingLeavesDeliveredReturnedOrCancelled() {
        for (String status : List.of("DELIVERED", "RETURNED", "CANCELLED")) {
            assertThat(DispatchRules.outcome(true, true, status, 9, 9)).as(status).isNotEqualTo(OK);
            assertThat(DispatchRules.staffFailed(status, 9, 9)).as(status).isEqualTo(STALE);
            assertThat(DispatchRules.fromFailed(status, 9, 9)).as(status).isEqualTo(STALE);
            assertThat(DispatchRules.returned(status, 9, 9, true)).as(status).isEqualTo(STALE);
            assertThat(DispatchRules.ready(status, 9, 9, true)).as(status).isEqualTo(STALE);
            assertThat(DispatchRules.reassign(status, 9, 9, true, false)).as(status).isEqualTo(STALE);
        }
        for (String status : List.of("FAILED_DELIVERY", "DELIVERED", "RETURNED")) {
            // D6: pickup keeps Ticket 40's visibility (Ready and Out), so the assignee gets 404 here.
            assertThat(DispatchRules.pickup(true, true, status, 9, 9, ReviewState.APPROVED)).as(status)
                    .isEqualTo(NOT_FOUND);
            assertThat(DispatchRules.visible(status)).as(status).isFalse();
            assertThat(DispatchRules.ready(status, 9, 9, true)).as(status).isEqualTo(STALE);
            assertThat(DispatchRules.reassign(status, 9, 9, true, false)).as(status).isEqualTo(STALE);
        }
    }
}
