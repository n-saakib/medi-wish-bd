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
 * visibility comes before the version and the review gate.
 */
class DispatchRulesTest {
    private static final List<String> STATUSES =
            List.of("PLACED", "CONFIRMED", "READY_FOR_DELIVERY", "OUT_FOR_DELIVERY", "CANCELLED");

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
}
