package bd.mediwish.order;

import org.junit.jupiter.api.Test;

import java.util.EnumSet;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 37 U-B1: the review state is derived only from the snapshot flag and the recorded decisions; a flagged line
 * alone never approves, and only {@code NOT_REQUIRED} and {@code APPROVED} permit dispatch (the Ticket 40 hook).
 */
class ReviewStateTest {
    // U-B1
    @Test
    void theFullTruthTableOfTheDerivation() {
        for (boolean rejected : new boolean[] {false, true}) {
            for (boolean approved : new boolean[] {false, true}) {
                // Without a flagged line no decision matters: review is never required.
                assertThat(ReviewState.of(false, rejected, approved)).isEqualTo(ReviewState.NOT_REQUIRED);
                // A rejection is final, whatever approval exists.
                assertThat(ReviewState.of(true, true, approved)).isEqualTo(ReviewState.REJECTED);
            }
        }
        assertThat(ReviewState.of(true, false, true)).isEqualTo(ReviewState.APPROVED);
        // The flag alone is pending, never approved.
        assertThat(ReviewState.of(true, false, false)).isEqualTo(ReviewState.PENDING);
    }

    // U-B1
    @Test
    void onlyNotRequiredAndApprovedPermitDispatch() {
        var permitted = EnumSet.noneOf(ReviewState.class);
        for (var state : ReviewState.values()) if (state.permitsDispatch()) permitted.add(state);
        assertThat(permitted).containsExactlyInAnyOrder(ReviewState.NOT_REQUIRED, ReviewState.APPROVED);
        // A missing or stale approval of a flagged Order is pending, so it never permits dispatch.
        assertThat(ReviewState.of(true, false, false).permitsDispatch()).isFalse();
        assertThat(ReviewState.of(true, true, false).permitsDispatch()).isFalse();
    }
}
