package bd.mediwish.cart;

import bd.mediwish.catalog.PublicCartRequests.Line;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** Ticket 24 U-B25: the stored merge outcome round-trips. */
class AccountCartViewsTest {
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
}
