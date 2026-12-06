package bd.mediwish.cart;

import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

/**
 * The account cart as Ticket 25 placement sees it. Both methods require the caller's transaction, in which the caller
 * already holds the owner's User row lock ({@code UserRepository.findByIdForUpdate}), as every cart writer does.
 */
@Component
public class CheckoutCart {
    private final CartLineRepository lines;

    CheckoutCart(CartLineRepository lines) {
        this.lines = lines;
    }

    /** The stored lines in cart order: Product id to quantity. */
    @Transactional(propagation = Propagation.MANDATORY)
    public Map<UUID, Integer> lines(UUID userId) {
        var result = new LinkedHashMap<UUID, Integer>();
        for (CartLine line : lines.findByUserIdOrderByPosition(userId)) result.put(line.productId(), line.quantity());
        return result;
    }

    /** Removes every line of the User, in the transaction that creates the Order; applied merges stay. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void empty(UUID userId) {
        lines.deleteByUserId(userId);
    }
}
