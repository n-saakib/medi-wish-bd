package bd.mediwish.order;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 46 U-B2: the open-work table of plan section 8, over every status, collection and refund state. Ticket 47
 * U-B2 (R1): completion of a closing account is decided by this predicate, so a Delivered Order without an active
 * collection (none or voided), or any Order with a pending or approved refund request, must stay open; Delivered or
 * Cancelled alone does not complete a closure.
 */
class OpenOrderWorkTest {
    @ParameterizedTest(name = "{0}, active collection {1}")
    @CsvSource({
            // status,            collected, none,  PENDING_REVIEW, APPROVED, REJECTED, WITHDRAWN, COMPLETED
            "PLACED,              false,     true,  true,           true,     true,     true,      true",
            "PLACED,              true,      true,  true,           true,     true,     true,      true",
            "CONFIRMED,           false,     true,  true,           true,     true,     true,      true",
            "CONFIRMED,           true,      true,  true,           true,     true,     true,      true",
            "READY_FOR_DELIVERY,  false,     true,  true,           true,     true,     true,      true",
            "READY_FOR_DELIVERY,  true,      true,  true,           true,     true,     true,      true",
            "OUT_FOR_DELIVERY,    false,     true,  true,           true,     true,     true,      true",
            "OUT_FOR_DELIVERY,    true,      true,  true,           true,     true,     true,      true",
            "FAILED_DELIVERY,     false,     true,  true,           true,     true,     true,      true",
            "FAILED_DELIVERY,     true,      true,  true,           true,     true,     true,      true",
            // R1: uncollected is open; the settled Delivered order is the only Delivered one that is not
            "DELIVERED,           false,     true,  true,           true,     true,     true,      true",
            "DELIVERED,           true,      false, true,           true,     false,    false,     false",
            "CANCELLED,           false,     false, true,           true,     false,    false,     false",
            "CANCELLED,           true,      false, true,           true,     false,    false,     false",
            "RETURNED,            false,     false, true,           true,     false,    false,     false",
            "RETURNED,            true,      false, true,           true,     false,    false,     false"
    })
    void everyStatusCollectionAndRefundStateMatchesTheTable(String status, boolean collected, boolean none,
                                                            boolean pending, boolean approved, boolean rejected,
                                                            boolean withdrawn, boolean completed) {
        assertThat(OpenOrderWork.isOpen(status, collected, null)).as("no refund request").isEqualTo(none);
        assertThat(OpenOrderWork.isOpen(status, collected, "PENDING_REVIEW")).as("PENDING_REVIEW").isEqualTo(pending);
        assertThat(OpenOrderWork.isOpen(status, collected, "APPROVED")).as("APPROVED").isEqualTo(approved);
        assertThat(OpenOrderWork.isOpen(status, collected, "REJECTED")).as("REJECTED").isEqualTo(rejected);
        assertThat(OpenOrderWork.isOpen(status, collected, "WITHDRAWN")).as("WITHDRAWN").isEqualTo(withdrawn);
        assertThat(OpenOrderWork.isOpen(status, collected, "COMPLETED")).as("COMPLETED").isEqualTo(completed);
    }
}
