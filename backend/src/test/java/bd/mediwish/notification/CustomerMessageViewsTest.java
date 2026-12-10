package bd.mediwish.notification;

import bd.mediwish.notification.CustomerMessageViews.Classification;
import bd.mediwish.notification.CustomerMessageViews.Reason;
import bd.mediwish.notification.CustomerMessageViews.Status;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.Arrays;
import java.util.List;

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
    void aQueuedEventIsOnePendingItemWithNoChannelAndNoAttempts() {
        var queued = CustomerMessageViews.message("ORDER_CONFIRMED", null, 1, null, null, 0, UPDATED, null, null);
        assertThat(queued).isEqualTo(new CustomerMessageViews.CustomerMessage("ORDER_CONFIRMED", null, 1, Status.PENDING,
                null, 0, UPDATED, null));
    }

    @Test
    void aFollowUpIsShownWithItsUsernameOrNullOnceTheAccountIsGone() {
        var named = CustomerMessageViews.message("ORDER_PLACED", "SMS", 1, "UNKNOWN", "PROVIDER_UNKNOWN", 5, UPDATED, AT,
                "moderator.rina");
        assertThat(named).isEqualTo(new CustomerMessageViews.CustomerMessage("ORDER_PLACED", "SMS", 1, Status.UNCERTAIN,
                null, 5, UPDATED, new CustomerMessageViews.FollowUp("moderator.rina", AT)));
        var deleted = CustomerMessageViews.message("ORDER_PLACED", "EMAIL", 1, "FAILED", "REJECTED", 1, UPDATED, AT,
                null);
        assertThat(deleted.followedUp()).isEqualTo(new CustomerMessageViews.FollowUp(null, AT));
        assertThat(deleted.reason()).isEqualTo(Reason.REFUSED);
        var open = CustomerMessageViews.message("ORDER_PLACED", "EMAIL", 1, "FAILED", "REJECTED", 1, UPDATED, null,
                null);
        assertThat(open.followedUp()).isNull();
    }

    @Test
    void totalItemsIsTheItemCountAndItemsKeepTheirOrder() {
        var first = CustomerMessageViews.message("ORDER_PLACED", "SMS", 1, "SENT", null, 1, AT, null, null);
        var second = CustomerMessageViews.message("ORDER_PLACED", "EMAIL", 1, "SENT", null, 1, UPDATED, null, null);
        var body = CustomerMessageViews.CustomerMessages.of(List.of(first, second));
        assertThat(body.items()).containsExactly(first, second);
        assertThat(body.totalItems()).isEqualTo(2);
        assertThat(CustomerMessageViews.CustomerMessages.of(List.of()))
                .isEqualTo(new CustomerMessageViews.CustomerMessages(List.of(), 0));
    }

    @Test
    void theOccurrenceIsCarriedThroughUnchangedForEverySevenEventType() {
        for (var event : NotificationEventType.values()) {
            for (int occurrence : new int[] {1, 2, 99, 200, 201}) {
                var item = CustomerMessageViews.message(event.name(), "SMS", occurrence, "FAILED", "REJECTED", 1,
                        UPDATED, null, null);
                assertThat(item.event()).isEqualTo(event.name());
                assertThat(item.occurrence()).as("never clamped").isEqualTo(occurrence);
                assertThat(item.status()).isEqualTo(Status.FAILED);
            }
        }
        assertThat(CustomerMessageViews.message("ORDER_DELIVERY_FAILED", null, 3, null, null, 0, UPDATED, null, null)
                .occurrence()).as("a queued event keeps its occurrence").isEqualTo(3);
    }
}
