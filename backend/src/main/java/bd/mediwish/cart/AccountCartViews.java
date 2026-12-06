package bd.mediwish.cart;

import bd.mediwish.catalog.PublicCartQuote;
import bd.mediwish.user.AccountState;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.List;
import java.util.UUID;

/**
 * The account cart response (plan section 4.2): the Ticket 23 quote of the stored lines, the prices the Customer has
 * acknowledged, the owner's account state (a closing account's cart is read-only) and, only on a merge, its outcome.
 * Also the stored {@code cart_merges.outcome} JSON, Product ids only.
 */
final class AccountCartViews {
    private static final JsonMapper JSON = JsonMapper.builder().build();

    private AccountCartViews() {}

    record AccountCartResponse(PublicCartQuote cart, List<SeenPrice> seenPrices, AccountState accountState,
                               MergeOutcome merge) {
        AccountCartResponse {
            seenPrices = List.copyOf(seenPrices);
        }
    }

    /** A line's acknowledged unit price as a 2-decimal string. */
    record SeenPrice(UUID productId, String price) {
        static SeenPrice of(UUID productId, BigDecimal price) {
            return new SeenPrice(productId, price.setScale(2, RoundingMode.UNNECESSARY).toPlainString());
        }
    }

    record NotMergedView(UUID productId, CartMerge.Reason reason) {}

    record MergeOutcome(UUID mergeId, boolean replayed, List<UUID> merged, List<UUID> capped,
                        List<NotMergedView> notMerged) {
        MergeOutcome {
            merged = List.copyOf(merged);
            capped = List.copyOf(capped);
            notMerged = List.copyOf(notMerged);
        }
    }

    /** The stored outcome: the three lists, without the merge id or the replay flag. */
    record Stored(List<UUID> merged, List<UUID> capped, List<NotMergedView> notMerged) {}

    /** A first application of {@code mergeId}. */
    static MergeOutcome applied(UUID mergeId, CartMerge.Result result) {
        return new MergeOutcome(mergeId, false, result.merged(), result.capped(), result.notMerged().stream()
                .map(line -> new NotMergedView(line.productId(), line.reason())).toList());
    }

    /** {@code {"merged":[…],"capped":[…],"notMerged":[{"productId":…,"reason":…}]}} for {@code cart_merges}. */
    static String outcomeJson(MergeOutcome outcome) {
        return JSON.writeValueAsString(new Stored(outcome.merged(), outcome.capped(), outcome.notMerged()));
    }

    /** The stored outcome of an earlier application, answered again with {@code replayed: true}. */
    static MergeOutcome replay(UUID mergeId, String outcomeJson) {
        Stored stored = JSON.readValue(outcomeJson, Stored.class);
        return new MergeOutcome(mergeId, true, stored.merged(), stored.capped(), stored.notMerged());
    }
}
