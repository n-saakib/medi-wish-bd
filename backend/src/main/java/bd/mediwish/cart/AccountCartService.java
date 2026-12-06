package bd.mediwish.cart;

import bd.mediwish.auth.AuthenticationRequiredException;
import bd.mediwish.catalog.CatalogNotFoundException;
import bd.mediwish.catalog.CurrentPrices;
import bd.mediwish.catalog.EffectivePrice;
import bd.mediwish.catalog.Product;
import bd.mediwish.catalog.ProductRepository;
import bd.mediwish.catalog.PublicCartRequests;
import bd.mediwish.catalog.PublicCartService;
import bd.mediwish.user.AccountClosingException;
import bd.mediwish.user.AccountState;
import bd.mediwish.user.UserRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

/**
 * The signed-in User's server cart (Ticket 24, plan section 4.5). Every write locks the owner's User row first, refuses
 * a closing account, and runs in one {@code READ_COMMITTED} transaction; {@link #read} prices the stored lines through
 * the Ticket 23 quote in its own {@code REPEATABLE_READ} snapshot after the write has committed. Never logs the cart.
 */
@Service
class AccountCartService {
    private final UserRepository users;
    private final CartLineRepository lines;
    private final ProductRepository products;
    private final CurrentPrices prices;
    private final PublicCartService quotes;
    private final Clock clock;

    AccountCartService(UserRepository users, CartLineRepository lines, ProductRepository products,
                       CurrentPrices prices, PublicCartService quotes, Clock clock) {
        this.users = users;
        this.lines = lines;
        this.products = products;
        this.prices = prices;
        this.quotes = quotes;
        this.clock = clock;
    }

    /**
     * The stored lines in order, quoted now, with the acknowledged prices, the owner's current account state (read
     * without the write lock, in the same snapshot) and the given merge outcome (or null).
     */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    AccountCartViews.AccountCartResponse read(UUID userId, AccountCartViews.MergeOutcome merge) {
        AccountState state = users.findById(userId).orElseThrow(AuthenticationRequiredException::new).accountState();
        List<CartLine> stored = lines.findByUserIdOrderByPosition(userId);
        var quote = quotes.quote(stored.stream()
                .map(line -> new PublicCartRequests.Line(line.productId(), line.quantity())).toList());
        var seen = stored.stream().filter(line -> line.seenPrice() != null)
                .map(line -> AccountCartViews.SeenPrice.of(line.productId(), line.seenPrice())).toList();
        return new AccountCartViews.AccountCartResponse(quote, seen, state, merge);
    }

    /** An absolute quantity: changes an existing line, or adds a listed Product as the last line (at most 50). */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    void setQuantity(UUID userId, UUID productId, int quantity) {
        lock(userId);
        Instant now = timestamp();
        var existing = lines.findById(new CartLineId(userId, productId));
        if (existing.isPresent()) {
            existing.get().changeQuantity(quantity, now);
            return;
        }
        if (products.findWithCategoryByIdIn(List.of(productId)).stream().noneMatch(AccountCartService::listed)) {
            throw new CatalogNotFoundException();
        }
        if (lines.countByUserId(userId) >= CartMerge.MAX_LINES) throw new CartFullException();
        lines.insertLine(userId, productId, quantity, lines.maxPosition(userId) + 1, now);
    }

    /** Removes the Product's line; an absent line is already removed. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    void remove(UUID userId, UUID productId) {
        lock(userId);
        lines.deleteLine(userId, productId);
    }

    /** Applies a guest selection once per {@code mergeId}; a stored id answers its stored outcome and changes nothing. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    AccountCartViews.MergeOutcome merge(UUID userId, UUID mergeId, List<PublicCartRequests.Line> guest) {
        lock(userId);
        var stored = lines.findMergeOutcome(userId, mergeId);
        if (stored.isPresent()) return AccountCartViews.replay(mergeId, stored.get());

        Instant now = timestamp();
        List<CartLine> account = lines.findByUserIdOrderByPosition(userId);
        Set<UUID> listed = products.findWithCategoryByIdIn(guest.stream().map(PublicCartRequests.Line::productId)
                .toList()).stream().filter(AccountCartService::listed).map(Product::id).collect(Collectors.toSet());
        var result = CartMerge.apply(account.stream()
                .map(line -> new CartMerge.Held(line.productId(), line.quantity())).toList(), guest, listed);

        Map<UUID, CartLine> held = new HashMap<>();
        account.forEach(line -> held.put(line.productId(), line));
        int position = account.isEmpty() ? 0 : lines.maxPosition(userId);
        for (CartMerge.Held line : result.lines()) {
            CartLine existing = held.get(line.productId());
            if (existing != null) existing.changeQuantity(line.quantity(), now);
            else lines.insertLine(userId, line.productId(), line.quantity(), ++position, now);
        }
        var outcome = AccountCartViews.applied(mergeId, result);
        lines.insertMerge(userId, mergeId, AccountCartViews.outcomeJson(outcome), now);
        return outcome;
    }

    /** Records each listed line's current server price as seen; unlisted lines keep the price they had. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    void markPricesSeen(UUID userId) {
        lock(userId);
        List<CartLine> stored = lines.findByUserIdOrderByPosition(userId);
        if (stored.isEmpty()) return;
        List<Product> listed = products.findWithCategoryByIdIn(stored.stream().map(CartLine::productId).toList())
                .stream().filter(AccountCartService::listed).toList();
        if (listed.isEmpty()) return;
        Map<UUID, EffectivePrice> current = prices.forProducts(listed);
        Instant now = timestamp();
        for (CartLine line : stored) {
            EffectivePrice price = current.get(line.productId());
            if (price != null) line.seePrice(price.price().value(), now);
        }
    }

    private void lock(UUID userId) {
        var user = users.findByIdForUpdate(userId).orElseThrow(AuthenticationRequiredException::new);
        if (user.accountState() != AccountState.ACTIVE) throw new AccountClosingException();
    }

    private Instant timestamp() {
        return clock.instant().truncatedTo(ChronoUnit.MICROS);
    }

    /** The public listing rule of Ticket 23: active and priced. */
    private static boolean listed(Product product) {
        return product.active() && product.sellingPrice() != null;
    }
}
