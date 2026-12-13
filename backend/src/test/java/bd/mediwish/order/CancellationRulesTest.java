package bd.mediwish.order;

import bd.mediwish.settings.Cutoff;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static bd.mediwish.order.CancellationRules.Option.NONE;
import static bd.mediwish.order.CancellationRules.Option.SELF_SERVICE;
import static bd.mediwish.order.CancellationRules.Option.SUPPORT;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 38 U-B1 (plan D2–D4, section 5): the full matrix of the eight statuses by the three cutoffs for self-service
 * and the customer option, and staff support over the eight statuses with matching and mismatched versions. Each cell
 * is a named case, so a rank off by one or a missing terminal status fails it.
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
                assertThat(CancellationRules.option(status, cutoff)).as(status + " under " + cutoff)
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
}
