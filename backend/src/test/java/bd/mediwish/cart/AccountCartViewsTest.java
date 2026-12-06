package bd.mediwish.cart;

import bd.mediwish.catalog.PublicCartQuoteFixtures;
import bd.mediwish.catalog.PublicCartRequests.Line;
import bd.mediwish.user.AccountState;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** Ticket 24 U-B25: the stored merge outcome round-trips, and the response keeps its nulls and money scale. */
class AccountCartViewsTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private final UUID a = UUID.fromString("0000000A-0000-4000-8000-00000000000A");
    private final UUID b = UUID.randomUUID();
    private final UUID c = UUID.randomUUID();
    private final UUID d = UUID.randomUUID();

    @Test
    void theStoredOutcomeRoundTripsInOrderWithLowerCaseIdsAndReasons() {
        var result = CartMerge.apply(List.of(new CartMerge.Held(c, 98)),
                List.of(new Line(b, 1), new Line(a, 2), new Line(c, 5), new Line(d, 1)), Set.of(a, b, c));
        UUID mergeId = UUID.randomUUID();
        var outcome = AccountCartViews.applied(mergeId, result);

        String stored = AccountCartViews.outcomeJson(outcome);

        assertThat(stored).isEqualTo("{\"merged\":[\"" + b + "\",\"" + a + "\",\"" + c + "\"],\"capped\":[\"" + c
                + "\"],\"notMerged\":[{\"productId\":\"" + d + "\",\"reason\":\"UNAVAILABLE\"}]}");
        assertThat(stored).doesNotContain(mergeId.toString()).contains("0000000a-0000-4000-8000-00000000000a");
        assertThat(outcome.replayed()).isFalse();
        assertThat(AccountCartViews.replay(mergeId, stored))
                .isEqualTo(new AccountCartViews.MergeOutcome(mergeId, true, outcome.merged(), outcome.capped(),
                        outcome.notMerged()));
        var full = new AccountCartViews.MergeOutcome(mergeId, false, List.of(), List.of(),
                List.of(new AccountCartViews.NotMergedView(a, CartMerge.Reason.CART_FULL)));
        assertThat(AccountCartViews.replay(mergeId, AccountCartViews.outcomeJson(full)).notMerged())
                .isEqualTo(full.notMerged());
    }

    @Test
    void theResponseKeepsExplicitNullsAndTwoDecimalSeenPrices() {
        var empty = new AccountCartViews.AccountCartResponse(PublicCartQuoteFixtures.empty(LocalDate.of(2026, 12, 5)),
                List.of(), AccountState.ACTIVE, null);
        JsonNode tree = JSON.valueToTree(empty);
        assertThat(tree.propertyNames()).containsExactly("cart", "seenPrices", "accountState", "merge");
        assertThat(tree.get("accountState").asString()).isEqualTo("ACTIVE");
        assertThat(tree.get("merge").isNull()).isTrue();
        assertThat(tree.get("seenPrices").isEmpty()).isTrue();

        assertThat(AccountCartViews.SeenPrice.of(a, new BigDecimal("27.5")).price()).isEqualTo("27.50");
        assertThat(AccountCartViews.SeenPrice.of(a, new BigDecimal("1")).price()).isEqualTo("1.00");
        JsonNode seen = JSON.valueToTree(AccountCartViews.SeenPrice.of(a, new BigDecimal("30.00")));
        assertThat(seen.toString()).isEqualTo("{\"productId\":\"" + a + "\",\"price\":\"30.00\"}");

        var merge = new AccountCartViews.MergeOutcome(a, true, List.of(), List.of(), List.of());
        JsonNode mergeTree = JSON.valueToTree(merge);
        assertThat(mergeTree.propertyNames()).containsExactly("mergeId", "replayed", "merged", "capped", "notMerged");
        assertThat(mergeTree.get("mergeId").asString()).isEqualTo("0000000a-0000-4000-8000-00000000000a");
    }
}
