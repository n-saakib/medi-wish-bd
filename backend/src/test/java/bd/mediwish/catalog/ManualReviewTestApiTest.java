package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/** Ticket 37: the pure parts of {@link ManualReviewTestApi} (bodies, the money-table rule, the latest review). */
class ManualReviewTestApiTest {
    @Test
    void bodiesCarryExactlyTheContractKeys() {
        assertThat(ManualReviewTestApi.approveBody(3)).isEqualTo(Map.of("version", 3L));
        assertThat(ManualReviewTestApi.rejectBody(4, "Synthetic reason")).containsExactly(
                Map.entry("version", 4L), Map.entry("reason", "Synthetic reason"));
        var nullReason = ManualReviewTestApi.rejectBody(0, null);
        assertThat(nullReason).containsOnlyKeys("version", "reason");
        assertThat(nullReason.get("reason")).isNull();
    }

    @Test
    void moneyTablesAreThoseNamedForRefundsCollectionsOrPayments() {
        assertThat(List.of("refunds", "cod_collections", "payment_attempts", "order_payments"))
                .allMatch(ManualReviewTestApi::moneyTable);
        assertThat(List.of("orders", "order_lines", "order_reviews", "outbox_events", "notification_deliveries"))
                .noneMatch(ManualReviewTestApi::moneyTable);
    }

    @Test
    void theLatestReviewIsTheLastEntry() {
        var reviews = new ArrayList<Map<String, Object>>();
        reviews.add(Map.of("decision", "APPROVED", "contentsRevision", 1));
        reviews.add(Map.of("decision", "APPROVED", "contentsRevision", 2));
        assertThat(ManualReviewTestApi.latestReview(Map.of("reviews", reviews)))
                .containsEntry("contentsRevision", 2);
    }
}
