package bd.mediwish.order;

import bd.mediwish.user.AccountState;
import bd.mediwish.user.UserRole;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;
import java.util.function.BiFunction;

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

    private record Command(String name, String from, BiFunction<String, Long, DispatchRules.Outcome> at) {}

    // Ticket 41 U-B1 (D2, D7, OD3, OD4, SPEC-128): each command leaves one status only, so nothing leaves a terminal one.
    // A retry target's and a failed Order's assignee eligibility are checked by the service (StaffOrderServiceTest).
    @Test
    void eachStaffDispatchCommandIsAcceptedFromItsOneStatusAtTheVersionWithAnEligibleTarget() {
        var commands = List.of(
                new Command("ready", "CONFIRMED", (status, expected) -> DispatchRules.ready(status, 9, expected, true)),
                new Command("reassign", "READY_FOR_DELIVERY",
                        (status, expected) -> DispatchRules.reassign(status, 9, expected, true, false)),
                new Command("staff failure", "OUT_FOR_DELIVERY",
                        (status, expected) -> DispatchRules.staffFailed(status, 9, expected)),
                new Command("retry", "FAILED_DELIVERY",
                        (status, expected) -> DispatchRules.fromFailed(status, 9, expected)));
        for (var command : commands) {
            for (String status : ALL_STATUSES) {
                for (long expected = 8; expected <= 10; expected++) {
                    assertThat(command.at().apply(status, expected))
                            .as(command.name() + " on " + status + " at " + expected)
                            .isEqualTo(status.equals(command.from()) && expected == 9 ? OK : STALE);
                }
            }
        }
        assertThat(DispatchRules.ready("CONFIRMED", 9, 9, false)).as("ready, ineligible target").isEqualTo(STALE);
        assertThat(DispatchRules.reassign("READY_FOR_DELIVERY", 9, 9, false, false))
                .as("reassign, ineligible target").isEqualTo(STALE);
        assertThat(DispatchRules.reassign("READY_FOR_DELIVERY", 9, 9, true, true))
                .as("reassign to the same person").isEqualTo(STALE);
    }

    @Test
    void pickupChecksVisibilityThenVersionAndStatusThenReview() {
        String ready = "READY_FOR_DELIVERY";
        assertThat(DispatchRules.pickup(true, true, ready, 7, 7, ReviewState.NOT_REQUIRED)).isEqualTo(OK);
        assertThat(DispatchRules.pickup(true, true, ready, 7, 7, ReviewState.APPROVED)).isEqualTo(OK);
        // Outside visibility: 404 whatever the version or review.
        assertThat(DispatchRules.pickup(false, true, ready, 7, 6, ReviewState.PENDING)).isEqualTo(NOT_FOUND);
        assertThat(DispatchRules.pickup(true, false, ready, 7, 7, ReviewState.APPROVED)).isEqualTo(NOT_FOUND);
        // D6: only Ready and Out are visible to pickup, so the assignee of any other Order gets 404 here.
        var byStatus = Map.of("PLACED", NOT_FOUND, "CONFIRMED", NOT_FOUND, "READY_FOR_DELIVERY", OK,
                "OUT_FOR_DELIVERY", STALE, "FAILED_DELIVERY", NOT_FOUND, "DELIVERED", NOT_FOUND, "RETURNED", NOT_FOUND,
                "CANCELLED", NOT_FOUND);
        for (String status : ALL_STATUSES) {
            assertThat(DispatchRules.pickup(true, true, status, 7, 7, ReviewState.APPROVED)).as(status)
                    .isEqualTo(byStatus.get(status));
            assertThat(DispatchRules.visible(status)).as(status)
                    .isEqualTo(status.equals("READY_FOR_DELIVERY") || status.equals("OUT_FOR_DELIVERY"));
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
        for (String status : ALL_STATUSES) {
            for (var review : ReviewState.values()) {
                assertThat(DispatchRules.pickupAllowed(status, review)).as(status + " " + review)
                        .isEqualTo(status.equals("READY_FOR_DELIVERY") && review.permitsDispatch());
            }
        }
    }

    // Ticket 41 U-B1 (D2, D6): NOT_FOUND marks the statuses outside the assigned set.
    @Test
    void anOutcomeIsAcceptedOnlyFromOutAndChecksVisibilityBeforeTheVersion() {
        var byStatus = Map.of("PLACED", NOT_FOUND, "CONFIRMED", NOT_FOUND, "READY_FOR_DELIVERY", STALE,
                "OUT_FOR_DELIVERY", OK, "FAILED_DELIVERY", STALE, "DELIVERED", STALE, "RETURNED", STALE,
                "CANCELLED", NOT_FOUND);
        for (String status : ALL_STATUSES) {
            assertThat(DispatchRules.outcome(true, true, status, 9, 9)).as(status).isEqualTo(byStatus.get(status));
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
}
