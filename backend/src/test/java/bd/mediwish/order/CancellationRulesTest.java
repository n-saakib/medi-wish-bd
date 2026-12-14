package bd.mediwish.order;

import bd.mediwish.settings.Cutoff;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static bd.mediwish.order.CancellationRules.Option.NONE;
import static bd.mediwish.order.CancellationRules.Option.REQUESTED;
import static bd.mediwish.order.CancellationRules.Option.SELF_SERVICE;
import static bd.mediwish.order.CancellationRules.Option.SUPPORT;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 38 U-B1 (plan D2–D4, section 5): the full matrix of the eight statuses by the three cutoffs for self-service
 * and the customer option, and staff support over the eight statuses with matching and mismatched versions. Each cell
 * is a named case, so a rank off by one or a missing terminal status fails it. Ticket 43 U-B1 adds the Cancellation
 * Request rules: {@code request}, {@code note}, {@code requestOpen}, {@code requestOutcome} and the customer option
 * with an open request, each over all eight statuses, so a request treated as a cancellation or a return fails.
 */
class CancellationRulesTest {
    private static final List<String> STATUSES = List.of("PLACED", "CONFIRMED", "READY_FOR_DELIVERY",
            "OUT_FOR_DELIVERY", "FAILED_DELIVERY", "DELIVERED", "RETURNED", "CANCELLED");

    /** Section 5: per status, the option under CONFIRMED, READY_FOR_DELIVERY and OUT_FOR_DELIVERY. */
    private static final Map<String, List<CancellationRules.Option>> MATRIX = Map.of(
            "PLACED", List.of(SELF_SERVICE, SELF_SERVICE, SELF_SERVICE),
            "CONFIRMED", List.of(SUPPORT, SELF_SERVICE, SELF_SERVICE),
            "READY_FOR_DELIVERY", List.of(SUPPORT, SUPPORT, SELF_SERVICE),
            "OUT_FOR_DELIVERY", List.of(SUPPORT, SUPPORT, SUPPORT),
            "FAILED_DELIVERY", List.of(SUPPORT, SUPPORT, SUPPORT),
            "DELIVERED", List.of(NONE, NONE, NONE),
            "RETURNED", List.of(NONE, NONE, NONE),
            "CANCELLED", List.of(NONE, NONE, NONE));

    // U-B1
    @Test
    void theOptionAndSelfServiceFollowTheSection5Matrix() {
        assertThat(MATRIX.keySet()).containsExactlyInAnyOrderElementsOf(STATUSES);
        for (String status : STATUSES) {
            for (Cutoff cutoff : Cutoff.values()) {
                var expected = MATRIX.get(status).get(cutoff.ordinal());
                assertThat(CancellationRules.option(status, cutoff, false)).as(status + " under " + cutoff)
                        .isEqualTo(expected);
                assertThat(CancellationRules.selfService(status, cutoff)).as(status + " under " + cutoff)
                        .isEqualTo(expected == SELF_SERVICE);
            }
        }
    }

    // U-B1: the cutoff is the status whose entry closes self-service (D1, D2).
    @Test
    void theCutoffStatusItselfIsAlreadyClosed() {
        assertThat(CancellationRules.selfService("CONFIRMED", Cutoff.CONFIRMED)).isFalse();
        assertThat(CancellationRules.selfService("READY_FOR_DELIVERY", Cutoff.READY_FOR_DELIVERY)).isFalse();
        assertThat(CancellationRules.selfService("OUT_FOR_DELIVERY", Cutoff.OUT_FOR_DELIVERY)).isFalse();
        assertThat(CancellationRules.selfService("PLACED", Cutoff.CONFIRMED)).isTrue();
        assertThat(CancellationRules.selfService("READY_FOR_DELIVERY", Cutoff.OUT_FOR_DELIVERY)).isTrue();
    }

    // U-B1: an unknown status is never self-service.
    @Test
    void anUnknownStatusIsNeverSelfService() {
        for (Cutoff cutoff : Cutoff.values()) {
            assertThat(CancellationRules.selfService("UNKNOWN", cutoff)).isFalse();
        }
    }

    // U-B1 (D4): staff support from the three pre-dispatch statuses at the expected version only.
    @Test
    void supportIsAllowedFromThePreDispatchStatusesAtTheExpectedVersion() {
        for (String status : STATUSES) {
            boolean allowed = List.of("PLACED", "CONFIRMED", "READY_FOR_DELIVERY").contains(status);
            assertThat(CancellationRules.support(status, 4, 4)).as(status)
                    .isEqualTo(allowed ? DispatchRules.Outcome.OK : DispatchRules.Outcome.STALE);
            assertThat(CancellationRules.support(status, 4, 3)).as(status + " stale version")
                    .isEqualTo(DispatchRules.Outcome.STALE);
            assertThat(CancellationRules.support(status, 4, 5)).as(status + " future version")
                    .isEqualTo(DispatchRules.Outcome.STALE);
        }
    }

    private static boolean afterDispatch(String status) {
        return List.of("OUT_FOR_DELIVERY", "FAILED_DELIVERY").contains(status);
    }

    // U-B1 (Ticket 43 D9): REQUESTED only for Out or Failed with a request; pre-dispatch and terminal answers ignore it.
    @Test
    void anOpenRequestTurnsSupportIntoRequestedOnlyAfterDispatch() {
        for (String status : STATUSES) {
            for (Cutoff cutoff : Cutoff.values()) {
                var without = CancellationRules.option(status, cutoff, false);
                var with = CancellationRules.option(status, cutoff, true);
                assertThat(with).as(status + " under " + cutoff + " with a request")
                        .isEqualTo(afterDispatch(status) ? REQUESTED : without);
                assertThat(without).as(status + " without a request").isNotEqualTo(REQUESTED);
            }
        }
    }

    // U-B1 (D3): record only on Out or Failed, at the version, with no request yet.
    @Test
    void aRequestIsAcceptedOnlyAfterDispatchAtTheVersionWithNoRequestYet() {
        for (String status : STATUSES) {
            assertThat(CancellationRules.request(status, 4, 4, false)).as(status)
                    .isEqualTo(afterDispatch(status) ? DispatchRules.Outcome.OK : DispatchRules.Outcome.STALE);
            assertThat(CancellationRules.request(status, 4, 4, true)).as(status + " second request")
                    .isEqualTo(DispatchRules.Outcome.STALE);
            assertThat(CancellationRules.request(status, 4, 3, false)).as(status + " stale version")
                    .isEqualTo(DispatchRules.Outcome.STALE);
            assertThat(CancellationRules.request(status, 4, 5, false)).as(status + " future version")
                    .isEqualTo(DispatchRules.Outcome.STALE);
        }
    }

    // U-B1 (D6): open means a request row and Out or Failed.
    @Test
    void aRequestIsOpenOnlyWhileOutOrFailed() {
        for (String status : STATUSES) {
            assertThat(CancellationRules.requestOpen(status, true)).as(status).isEqualTo(afterDispatch(status));
            assertThat(CancellationRules.requestOpen(status, false)).as(status + " without a request").isFalse();
        }
    }

    // U-B1 (D5): the result is the actual status, never invented; a never-dispatched status is an invariant breach.
    @Test
    void theOutcomeIsDerivedFromTheActualStatus() {
        assertThat(CancellationRules.requestOutcome("OUT_FOR_DELIVERY")).isNull();
        assertThat(CancellationRules.requestOutcome("FAILED_DELIVERY")).isNull();
        assertThat(CancellationRules.requestOutcome("DELIVERED")).isEqualTo("DELIVERED");
        assertThat(CancellationRules.requestOutcome("RETURNED")).isEqualTo("RETURNED");
        for (String status : List.of("PLACED", "CONFIRMED", "READY_FOR_DELIVERY", "CANCELLED", "UNKNOWN")) {
            assertThatThrownBy(() -> CancellationRules.requestOutcome(status)).as(status)
                    .isInstanceOf(IllegalStateException.class);
        }
    }

    // U-B1 (D19): a note needs an open request, the version and fewer than 20 notes.
    @Test
    void aNoteNeedsAnOpenRequestTheVersionAndRoomForOneMore() {
        for (String status : STATUSES) {
            for (boolean exists : List.of(true, false)) {
                for (int count : List.of(0, 19, 20, 21)) {
                    boolean expected = exists && afterDispatch(status) && count < 20;
                    var label = status + " exists=" + exists + " count=" + count;
                    assertThat(CancellationRules.note(status, 4, 4, exists, count)).as(label)
                            .isEqualTo(expected ? DispatchRules.Outcome.OK : DispatchRules.Outcome.STALE);
                    assertThat(CancellationRules.note(status, 4, 3, exists, count)).as(label + " stale version")
                            .isEqualTo(DispatchRules.Outcome.STALE);
                }
            }
        }
    }
}
