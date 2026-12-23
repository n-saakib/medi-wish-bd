package bd.mediwish.notification;

import bd.mediwish.notification.CustomerMessageViews.Classification;
import bd.mediwish.notification.CustomerMessageViews.Reason;
import bd.mediwish.notification.CustomerMessageViews.Status;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.Arrays;

import static bd.mediwish.notification.CustomerMessageViews.classify;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 52 U1: the plan 4.3 classification of every stored state and outcome, and the item mapping, including the
 * per-(event, channel) occurrence (amended 2026-12-10 after Ticket 41).
 */
class CustomerMessageViewsTest {
    private static final Instant UPDATED = Instant.parse("2026-12-10T08:40:11.0001Z");
    private static final Instant AT = Instant.parse("2026-12-10T08:50:00Z");

    @Test
    void everyStateAndOutcomeHasOneStaffStatusAndReason() {
        var outcomes = new java.util.ArrayList<String>(Arrays.stream(OutcomeCode.values()).map(Enum::name).toList());
        outcomes.add(null);
        outcomes.add("SOMETHING_NEW");
        for (String outcome : outcomes) {
            assertThat(classify(null, outcome)).isEqualTo(new Classification(Status.PENDING, null));
            assertThat(classify("PENDING", outcome)).isEqualTo(new Classification(Status.PENDING, null));
            assertThat(classify("SENDING", outcome)).isEqualTo(new Classification(Status.PENDING, null));
            assertThat(classify("SENT", outcome)).isEqualTo(new Classification(Status.SENT, null));
            assertThat(classify("UNKNOWN", outcome)).isEqualTo(new Classification(Status.UNCERTAIN, null));
        }
        assertThat(classify("FAILED", "NO_RECIPIENT")).isEqualTo(new Classification(Status.FAILED, Reason.NO_CONTACT));
        assertThat(classify("FAILED", "REJECTED")).isEqualTo(new Classification(Status.FAILED, Reason.REFUSED));
        assertThat(classify("FAILED", "PROVIDER_UNAVAILABLE"))
                .isEqualTo(new Classification(Status.FAILED, Reason.RETRIES_USED));
        for (String outcome : Arrays.asList("LOCAL_FAILURE", "PROVIDER_UNKNOWN", "INTERRUPTED", "SOMETHING_NEW", null)) {
            assertThat(classify("FAILED", outcome)).as(String.valueOf(outcome))
                    .isEqualTo(new Classification(Status.FAILED, Reason.NOT_SENT));
        }
    }

    @Test
    void aStoredRowBecomesItsItemWithTheFollowUpAndTheUnclampedOccurrence() {
        assertThat(CustomerMessageViews.message("ORDER_DELIVERY_FAILED", null, 3, null, null, 0, UPDATED, null, null))
                .as("queued event")
                .isEqualTo(item("ORDER_DELIVERY_FAILED", null, 3, Status.PENDING, null, 0, null));
        assertThat(CustomerMessageViews.message("ORDER_CONFIRMED", null, 1, "FAILED", "REJECTED", 3, UPDATED, null, null))
                .as("no channel, so the stored state and attempts do not count")
                .isEqualTo(item("ORDER_CONFIRMED", null, 1, Status.PENDING, null, 0, null));
        assertThat(CustomerMessageViews.message("ORDER_PLACED", "SMS", 1, "UNKNOWN", "PROVIDER_UNKNOWN", 5, UPDATED, AT,
                "moderator.rina")).as("followed up")
                .isEqualTo(item("ORDER_PLACED", "SMS", 1, Status.UNCERTAIN, null, 5,
                        new CustomerMessageViews.FollowUp("moderator.rina", AT)));
        assertThat(CustomerMessageViews.message("ORDER_PLACED", "EMAIL", 1, "FAILED", "REJECTED", 1, UPDATED, AT, null))
                .as("followed up by an account that is gone")
                .isEqualTo(item("ORDER_PLACED", "EMAIL", 1, Status.FAILED, Reason.REFUSED, 1,
                        new CustomerMessageViews.FollowUp(null, AT)));
        assertThat(CustomerMessageViews.message("ORDER_PLACED", "EMAIL", 1, "FAILED", "REJECTED", 1, UPDATED, null,
                null)).as("not followed up")
                .isEqualTo(item("ORDER_PLACED", "EMAIL", 1, Status.FAILED, Reason.REFUSED, 1, null));
        assertThat(CustomerMessageViews.message("ORDER_PLACED", "SMS", 201, "FAILED", "REJECTED", 1, UPDATED, null,
                null)).as("never clamped")
                .isEqualTo(item("ORDER_PLACED", "SMS", 201, Status.FAILED, Reason.REFUSED, 1, null));
    }

    private static CustomerMessageViews.CustomerMessage item(String event, String channel, int occurrence,
                                                             Status status, Reason reason, int attempts,
                                                             CustomerMessageViews.FollowUp followedUp) {
        return new CustomerMessageViews.CustomerMessage(event, channel, occurrence, status, reason, attempts, UPDATED,
                followedUp);
    }
}
