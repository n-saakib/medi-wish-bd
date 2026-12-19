package bd.mediwish.order;

import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

/** Ticket 46 U-B2: the open-work table of plan section 8, over every status, collection and refund state. */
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

    private static boolean openRefund(String refund) {
        return "PENDING_REVIEW".equals(refund) || "APPROVED".equals(refund);
    }
}
