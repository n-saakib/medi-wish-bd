package bd.mediwish.order;

import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 46 U-B2: the open-work table of plan section 8, over every status, collection and refund state. Ticket 47
 * U-B2 adds the named R1 rows: completion of a closing account is decided by this predicate, so a Delivered Order
 * without an active collection, or any Order with a pending or approved refund request, must stay open.
 */
class OpenOrderWorkTest {
    private static final List<String> STATUSES = List.of("PLACED", "CONFIRMED", "READY_FOR_DELIVERY",
            "OUT_FOR_DELIVERY", "FAILED_DELIVERY", "DELIVERED", "CANCELLED", "RETURNED");
    private static final List<String> REFUNDS = new ArrayList<>(List.of("PENDING_REVIEW", "APPROVED", "REJECTED",
            "WITHDRAWN", "COMPLETED"));

    static {
        REFUNDS.add(null);
    }

    @Test
    void theConstantListsAreExactlyTheTableSets() {
        assertThat(Set.copyOf(OpenOrderWork.FULFILMENT_OPEN)).containsExactlyInAnyOrder("PLACED", "CONFIRMED",
                "READY_FOR_DELIVERY", "OUT_FOR_DELIVERY", "FAILED_DELIVERY");
        assertThat(Set.copyOf(OpenOrderWork.REFUND_OPEN)).containsExactlyInAnyOrder("PENDING_REVIEW", "APPROVED");
        assertThat(OpenOrderWork.FULFILMENT_OPEN).doesNotHaveDuplicates();
        assertThat(OpenOrderWork.REFUND_OPEN).doesNotHaveDuplicates();
    }

    @Test
    void everyStatusCollectionAndRefundStateMatchesTheTable() {
        for (String status : STATUSES) {
            for (boolean collected : new boolean[]{false, true}) {
                for (String refund : REFUNDS) {
                    boolean expected = switch (status) {
                        case "PLACED", "CONFIRMED", "READY_FOR_DELIVERY", "OUT_FOR_DELIVERY", "FAILED_DELIVERY" -> true;
                        case "DELIVERED" -> !collected || openRefund(refund);
                        default -> openRefund(refund);
                    };
                    assertThat(OpenOrderWork.isOpen(status, collected, refund))
                            .as("%s collected=%s refund=%s", status, collected, refund).isEqualTo(expected);
                }
            }
        }
    }

    @Test
    void aDeliveredCollectedOrderWithoutAnOpenRefundIsNotOpen() {
        assertThat(OpenOrderWork.isOpen("DELIVERED", true, null)).isFalse();
        assertThat(OpenOrderWork.isOpen("DELIVERED", true, "REJECTED")).isFalse();
        assertThat(OpenOrderWork.isOpen("DELIVERED", false, null)).isTrue();
        assertThat(OpenOrderWork.isOpen("DELIVERED", true, "APPROVED")).isTrue();
        assertThat(OpenOrderWork.isOpen("CANCELLED", false, null)).isFalse();
        assertThat(OpenOrderWork.isOpen("RETURNED", false, "PENDING_REVIEW")).isTrue();
    }

    // ---- Ticket 47 U-B2 R1 rows: Delivered or Cancelled alone does not complete a closure ----

    @Test
    void r1DeliveredWithNoCollectionIsOpen() {
        assertThat(OpenOrderWork.isOpen("DELIVERED", false, null)).isTrue();
    }

    @Test
    void r1DeliveredWithAVoidedCollectionIsOpen() {
        // A voided collection is not an active one: the caller passes activeCollection = false for it.
        assertThat(OpenOrderWork.isOpen("DELIVERED", false, "REJECTED")).isTrue();
        assertThat(OpenOrderWork.isOpen("DELIVERED", false, "COMPLETED")).isTrue();
    }

    @Test
    void r1DeliveredWithAnActiveCollectionAndAnApprovedRefundIsOpen() {
        assertThat(OpenOrderWork.isOpen("DELIVERED", true, "APPROVED")).isTrue();
        assertThat(OpenOrderWork.isOpen("DELIVERED", true, "PENDING_REVIEW")).isTrue();
    }

    @Test
    void r1CancelledWithAPendingReviewRefundIsOpenAndWithoutOneIsNot() {
        assertThat(OpenOrderWork.isOpen("CANCELLED", false, "PENDING_REVIEW")).isTrue();
        assertThat(OpenOrderWork.isOpen("CANCELLED", true, "APPROVED")).isTrue();
        assertThat(OpenOrderWork.isOpen("CANCELLED", false, null)).isFalse();
        assertThat(OpenOrderWork.isOpen("CANCELLED", false, "REJECTED")).isFalse();
    }

    @Test
    void r1ASettledDeliveredOrderIsTheOnlyDeliveredCellThatIsNotOpen() {
        for (String refund : REFUNDS) {
            assertThat(OpenOrderWork.isOpen("DELIVERED", true, refund)).as("collected, refund=%s", refund)
                    .isEqualTo(openRefund(refund));
            assertThat(OpenOrderWork.isOpen("DELIVERED", false, refund)).as("uncollected, refund=%s", refund).isTrue();
        }
    }

    private static boolean openRefund(String refund) {
        return "PENDING_REVIEW".equals(refund) || "APPROVED".equals(refund);
    }
}
