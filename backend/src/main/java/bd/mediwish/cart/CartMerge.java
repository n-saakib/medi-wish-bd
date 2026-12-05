package bd.mediwish.cart;

import bd.mediwish.catalog.PublicCartRequests;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * The pure guest-into-account merge rules of Ticket 24 (plan section 4.4, P1, P2, P5). No Spring, no persistence: the
 * service supplies the account lines in stored order, the guest lines in request order and the listed guest Products.
 */
final class CartMerge {
    static final int MAX_LINES = PublicCartRequests.MAX_LINES;
    static final int MAX_QUANTITY = PublicCartRequests.MAX_QUANTITY;

    private CartMerge() {}

    /** One cart line: a Product and its quantity. */
    record Held(UUID productId, int quantity) {}

    enum Reason { UNAVAILABLE, CART_FULL }

    record NotMerged(UUID productId, Reason reason) {}

    /**
     * {@code lines}: the account lines in their order, then the added guest lines in guest order. Every guest line is
     * in exactly one of {@code merged} and {@code notMerged}; {@code capped} is a subset of {@code merged}.
     */
    record Result(List<Held> lines, List<UUID> merged, List<UUID> capped, List<NotMerged> notMerged) {
        Result {
            lines = List.copyOf(lines);
            merged = List.copyOf(merged);
            capped = List.copyOf(capped);
            notMerged = List.copyOf(notMerged);
        }
    }

    /**
     * For each guest line in order: an unlisted Product is not merged ({@code UNAVAILABLE}, any account line for it is
     * left as it is); a Product already in the cart sums, capped at 99 ({@code capped} when the sum passes 99); a new
     * Product is appended while the cart has fewer than 50 lines, else not merged ({@code CART_FULL}).
     */
    static Result apply(List<Held> account, List<PublicCartRequests.Line> guest, Set<UUID> listed) {
        Map<UUID, Integer> lines = new LinkedHashMap<>();
        account.forEach(line -> lines.put(line.productId(), line.quantity()));
        var merged = new ArrayList<UUID>();
        var capped = new ArrayList<UUID>();
        var notMerged = new ArrayList<NotMerged>();
        for (PublicCartRequests.Line line : guest) {
            UUID id = line.productId();
            Integer held = lines.get(id);
            if (!listed.contains(id)) {
                notMerged.add(new NotMerged(id, Reason.UNAVAILABLE));
            } else if (held != null) {
                int sum = held + line.quantity();
                lines.put(id, Math.min(MAX_QUANTITY, sum));
                merged.add(id);
                if (sum > MAX_QUANTITY) capped.add(id);
            } else if (lines.size() < MAX_LINES) {
                lines.put(id, line.quantity());
                merged.add(id);
            } else {
                notMerged.add(new NotMerged(id, Reason.CART_FULL));
            }
        }
        var result = new ArrayList<Held>(lines.size());
        lines.forEach((id, quantity) -> result.add(new Held(id, quantity)));
        return new Result(result, merged, capped, notMerged);
    }
}
