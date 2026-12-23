package bd.mediwish.cart;

import bd.mediwish.auth.AuthenticationRequiredException;
import bd.mediwish.catalog.CatalogNotFoundException;
import bd.mediwish.catalog.CurrentPrices;
import bd.mediwish.catalog.EffectivePrice;
import bd.mediwish.catalog.Money;
import bd.mediwish.catalog.Product;
import bd.mediwish.catalog.ProductRepository;
import bd.mediwish.catalog.PublicCartQuote;
import bd.mediwish.catalog.PublicCartQuoteFixtures;
import bd.mediwish.catalog.PublicCartRequests.Line;
import bd.mediwish.catalog.PublicCartService;
import bd.mediwish.user.AccountClosingException;
import bd.mediwish.user.AccountState;
import bd.mediwish.user.User;
import bd.mediwish.user.UserRepository;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.description;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockingDetails;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

/** Ticket 24 U-B15 to U-B24: the account cart service over mocked repositories and a fixed clock. */
class AccountCartServiceTest {
    private static final Instant NOW = Instant.parse("2026-12-05T06:00:00.123456789Z");
    private static final Instant STORED = Instant.parse("2026-12-05T06:00:00.123456Z");
    private static final LocalDate TODAY = LocalDate.of(2026, 12, 5);
    private final UserRepository users = mock(UserRepository.class);
    private final CartLineRepository lines = mock(CartLineRepository.class);
    private final ProductRepository products = mock(ProductRepository.class);
    private final CurrentPrices prices = mock(CurrentPrices.class);
    private final PublicCartService quotes = mock(PublicCartService.class);
    private final AccountCartService carts = new AccountCartService(users, lines, products, prices, quotes,
            Clock.fixed(NOW, ZoneOffset.UTC));
    private final User user = new User("synthetic", "01700000000", null, "encoded");
    private final UUID owner = user.id();
    private final UUID a = UUID.randomUUID();
    private final UUID b = UUID.randomUUID();
    private final UUID c = UUID.randomUUID();

    // U-B15, U-B24
    @Test
    void everyWriteLocksTheUserFirstAndAMissingOrClosingUserIsRefusedBeforeAnythingElse() {
        Map<String, Runnable> calls = new LinkedHashMap<>();
        calls.put("set quantity", () -> carts.setQuantity(owner, a, 1));
        calls.put("remove", () -> carts.remove(owner, a));
        calls.put("merge", () -> carts.merge(owner, UUID.randomUUID(), List.of(new Line(a, 1))));
        calls.put("mark prices seen", () -> carts.markPricesSeen(owner));

        ReflectionTestUtils.setField(user, "accountState", AccountState.CLOSURE_REQUESTED);
        when(users.findByIdForUpdate(owner)).thenReturn(Optional.of(user));
        calls.forEach((row, write) -> {
            clearInvocations(users, lines, products, prices, quotes);
            assertThatThrownBy(write::run).as("closing: " + row).isInstanceOf(AccountClosingException.class);
            verify(users, description(row)).findByIdForUpdate(owner);
            assertThat(mockingDetails(users).getInvocations()).as("closing: " + row).hasSize(1);
            assertNoCartWorkWasDone("closing: " + row);
        });

        when(users.findByIdForUpdate(owner)).thenReturn(Optional.empty());
        when(users.findById(owner)).thenReturn(Optional.empty());
        calls.put("read", () -> carts.read(owner, null));
        calls.forEach((row, call) -> {
            clearInvocations(users, lines, products, prices, quotes);
            assertThatThrownBy(call::run).as("no user: " + row).isInstanceOf(AuthenticationRequiredException.class);
            assertNoCartWorkWasDone("no user: " + row);
        });
    }

    // U-B15, U-B16
    @Test
    void settingTheQuantityOfAnExistingLineChangesOnlyItsQuantity() {
        active();
        var line = new CartLine(owner, a, 2, 7, STORED.minusSeconds(60));
        line.seePrice(new BigDecimal("30.00"), STORED.minusSeconds(60));
        when(lines.findById(new CartLineId(owner, a))).thenReturn(Optional.of(line));

        carts.setQuantity(owner, a, 5);

        var order = inOrder(users, lines);
        order.verify(users).findByIdForUpdate(owner);
        order.verify(lines).findById(new CartLineId(owner, a));
        assertThat(line.quantity()).isEqualTo(5);
        assertThat(line.position()).isEqualTo(7);
        assertThat(line.seenPrice()).isEqualByComparingTo("30.00");
        assertThat(line.updatedAt()).isEqualTo(STORED);
        verifyNoInteractions(products);
        verify(lines, never()).insertLine(any(), any(), anyInt(), anyInt(), any());
    }

    // U-B17
    @Test
    void aNewLineNeedsAListedProductAndGoesAfterTheLastPositionWithoutASeenPrice() {
        active();
        var inactive = product(b, false, "20.00");
        var unpriced = product(c, true, null);
        when(products.findWithCategoryByIdIn(List.of(b))).thenReturn(List.of(inactive));
        when(products.findWithCategoryByIdIn(List.of(c))).thenReturn(List.of(unpriced));
        for (UUID id : List.of(a, b, c)) {
            assertThatThrownBy(() -> carts.setQuantity(owner, id, 1)).as("unknown, inactive, unpriced")
                    .isInstanceOf(CatalogNotFoundException.class);
        }
        verify(lines, never()).insertLine(any(), any(), anyInt(), anyInt(), any());

        UUID listed = UUID.randomUUID();
        var listedProduct = product(listed, true, "9.00");
        when(products.findWithCategoryByIdIn(List.of(listed))).thenReturn(List.of(listedProduct));
        when(lines.countByUserId(owner)).thenReturn(3L);
        when(lines.maxPosition(owner)).thenReturn(11);
        carts.setQuantity(owner, listed, 4);
        verify(lines).insertLine(owner, listed, 4, 12, STORED);
    }

    // U-B18
    @Test
    void aFiftyFirstNewLineIsRefusedAndAFiftiethIsSaved() {
        active();
        var productA = product(a, true, "9.00");
        when(products.findWithCategoryByIdIn(List.of(a))).thenReturn(List.of(productA));
        when(lines.countByUserId(owner)).thenReturn(50L);
        assertThatThrownBy(() -> carts.setQuantity(owner, a, 1)).isInstanceOf(CartFullException.class);
        verify(lines, never()).insertLine(any(), any(), anyInt(), anyInt(), any());

        when(lines.countByUserId(owner)).thenReturn(49L);
        when(lines.maxPosition(owner)).thenReturn(60);
        carts.setQuantity(owner, a, 1);
        verify(lines).insertLine(owner, a, 1, 61, STORED);
    }

    // U-B19
    @Test
    void removingAnAbsentLineIsANoOp() {
        active();
        when(lines.deleteLine(owner, a)).thenReturn(0);
        carts.remove(owner, a);
        verify(lines).deleteLine(owner, a);
    }

    // U-B20
    @Test
    void aFirstMergeWritesTheMergedLinesAndStoresTheOutcomeUnderItsId() {
        active();
        UUID mergeId = UUID.randomUUID();
        UUID gone = UUID.randomUUID();
        var untouched = new CartLine(owner, c, 3, 2, STORED.minusSeconds(60));
        var held = new CartLine(owner, a, 98, 4, STORED.minusSeconds(60));
        when(lines.findMergeOutcome(owner, mergeId)).thenReturn(Optional.empty());
        when(lines.findByUserIdOrderByPosition(owner)).thenReturn(List.of(untouched, held));
        when(lines.maxPosition(owner)).thenReturn(4);
        var found = List.of(product(a, true, "1.00"), product(b, true, "2.00"), product(gone, false, "3.00"));
        when(products.findWithCategoryByIdIn(List.of(b, a, gone))).thenReturn(found);

        var outcome = carts.merge(owner, mergeId, List.of(new Line(b, 2), new Line(a, 5), new Line(gone, 1)));

        assertThat(outcome).isEqualTo(new AccountCartViews.MergeOutcome(mergeId, false, List.of(b, a), List.of(a),
                List.of(new AccountCartViews.NotMergedView(gone, CartMerge.Reason.UNAVAILABLE))));
        assertThat(held.quantity()).isEqualTo(99);
        assertThat(held.updatedAt()).isEqualTo(STORED);
        // a line the guest cart does not name keeps its quantity and its time
        assertThat(untouched.quantity()).isEqualTo(3);
        assertThat(untouched.updatedAt()).isEqualTo(STORED.minusSeconds(60));
        verify(lines).insertLine(owner, b, 2, 5, STORED);
        var stored = ArgumentCaptor.forClass(String.class);
        verify(lines).insertMerge(org.mockito.ArgumentMatchers.eq(owner), org.mockito.ArgumentMatchers.eq(mergeId),
                stored.capture(), org.mockito.ArgumentMatchers.eq(STORED));
        assertThat(AccountCartViews.replay(mergeId, stored.getValue()))
                .isEqualTo(new AccountCartViews.MergeOutcome(mergeId, true, outcome.merged(), outcome.capped(),
                        outcome.notMerged()));
        var order = inOrder(users, lines);
        order.verify(users).findByIdForUpdate(owner);
        order.verify(lines).findMergeOutcome(owner, mergeId);
    }

    // U-B21
    @Test
    void aMergeOfOnlyUnlistedLinesIsStillRecorded() {
        active();
        UUID mergeId = UUID.randomUUID();
        when(lines.findMergeOutcome(owner, mergeId)).thenReturn(Optional.empty());
        when(lines.findByUserIdOrderByPosition(owner)).thenReturn(List.of());
        when(products.findWithCategoryByIdIn(List.of(a))).thenReturn(List.of());

        var outcome = carts.merge(owner, mergeId, List.of(new Line(a, 1)));

        assertThat(outcome.merged()).isEmpty();
        assertThat(outcome.notMerged()).containsExactly(new AccountCartViews.NotMergedView(a, CartMerge.Reason.UNAVAILABLE));
        verify(lines, never()).insertLine(any(), any(), anyInt(), anyInt(), any());
        verify(lines).insertMerge(org.mockito.ArgumentMatchers.eq(owner), org.mockito.ArgumentMatchers.eq(mergeId),
                anyString(), org.mockito.ArgumentMatchers.eq(STORED));
    }

    // U-B22
    @Test
    void aStoredMergeIdIsReplayedWithoutReadingOrWritingAnyLineEvenForDifferentLines() {
        active();
        UUID mergeId = UUID.randomUUID();
        String stored = "{\"merged\":[\"" + a + "\"],\"capped\":[],\"notMerged\":[{\"productId\":\"" + b
                + "\",\"reason\":\"CART_FULL\"}]}";
        when(lines.findMergeOutcome(owner, mergeId)).thenReturn(Optional.of(stored));

        var outcome = carts.merge(owner, mergeId, List.of(new Line(c, 9)));

        assertThat(outcome).isEqualTo(new AccountCartViews.MergeOutcome(mergeId, true, List.of(a), List.of(),
                List.of(new AccountCartViews.NotMergedView(b, CartMerge.Reason.CART_FULL))));
        verify(lines).findMergeOutcome(owner, mergeId);
        verifyNoMoreInteractions(lines);
        verifyNoInteractions(products);
    }

    // U-B23
    @Test
    void markingPricesSeenStoresTheCurrentServerPriceOfListedLinesOnly() {
        active();
        var listed = new CartLine(owner, a, 1, 1, STORED.minusSeconds(60));
        var unlisted = new CartLine(owner, b, 1, 2, STORED.minusSeconds(60));
        unlisted.seePrice(new BigDecimal("12.00"), STORED.minusSeconds(60));
        var never = new CartLine(owner, c, 1, 3, STORED.minusSeconds(60));
        when(lines.findByUserIdOrderByPosition(owner)).thenReturn(List.of(listed, unlisted, never));
        var productA = product(a, true, "30.00");
        var productC = product(c, true, null);
        var productB = product(b, false, "12.00");
        when(products.findWithCategoryByIdIn(List.of(a, b, c))).thenReturn(List.of(productA, productB, productC));
        var priceA = effective(a, "30.00", "27.00");
        when(prices.forProducts(List.of(productA))).thenReturn(Map.of(a, priceA));

        carts.markPricesSeen(owner);

        assertThat(listed.seenPrice()).isEqualByComparingTo("27.00");
        assertThat(listed.updatedAt()).isEqualTo(STORED);
        assertThat(unlisted.seenPrice()).isEqualByComparingTo("12.00");
        assertThat(never.seenPrice()).isNull();
        @SuppressWarnings("unchecked")
        ArgumentCaptor<Collection<Product>> priced = ArgumentCaptor.forClass(Collection.class);
        verify(prices).forProducts(priced.capture());
        assertThat(priced.getValue()).containsExactly(productA);

        // an empty cart reads no Product and no price
        when(lines.findByUserIdOrderByPosition(owner)).thenReturn(List.of());
        clearInvocations(products, prices);
        carts.markPricesSeen(owner);
        verifyNoInteractions(products, prices);
    }

    // U-B24
    @Test
    void readQuotesTheStoredLinesInPositionOrderAndListsOnlySeenPrices() {
        var first = new CartLine(owner, b, 3, 1, STORED);
        first.seePrice(new BigDecimal("27.5"), STORED);
        var second = new CartLine(owner, a, 1, 4, STORED);
        when(lines.findByUserIdOrderByPosition(owner)).thenReturn(List.of(first, second));
        PublicCartQuote quote = PublicCartQuoteFixtures.sample(b, a, TODAY);
        when(quotes.quote(List.of(new Line(b, 3), new Line(a, 1)))).thenReturn(quote);
        var merge = new AccountCartViews.MergeOutcome(UUID.randomUUID(), false, List.of(), List.of(), List.of());
        when(users.findById(owner)).thenReturn(Optional.of(user));

        var response = carts.read(owner, merge);

        assertThat(response.cart()).isSameAs(quote);
        assertThat(response.seenPrices()).containsExactly(new AccountCartViews.SeenPrice(b, "27.50"));
        assertThat(response.merge()).isSameAs(merge);
        assertThat(response.accountState()).isEqualTo(AccountState.ACTIVE);
        verify(quotes).quote(List.of(new Line(b, 3), new Line(a, 1)));
        verify(users).findById(owner);
        verifyNoMoreInteractions(users);
        verifyNoInteractions(products, prices);
    }

    // U-B24. Accepted 2026-12-06: the read carries the account state, so a closing account is read-only from the first
    // answer.
    @Test
    void readOfAClosingAccountCarriesItsStateWithoutTakingTheLock() {
        ReflectionTestUtils.setField(user, "accountState", AccountState.CLOSURE_REQUESTED);
        when(users.findById(owner)).thenReturn(Optional.of(user));
        when(lines.findByUserIdOrderByPosition(owner)).thenReturn(List.of());
        when(quotes.quote(List.of())).thenReturn(PublicCartQuoteFixtures.empty(TODAY));

        var response = carts.read(owner, null);

        assertThat(response.accountState()).isEqualTo(AccountState.CLOSURE_REQUESTED);
        assertThat(response.seenPrices()).isEmpty();
        assertThat(response.merge()).isNull();
        assertThat(response.cart().lines()).isEmpty();
        verify(quotes).quote(List.of());
        verify(users, never()).findByIdForUpdate(any());
    }

    private void assertNoCartWorkWasDone(String row) {
        for (Object other : List.of(lines, products, prices, quotes)) {
            assertThat(mockingDetails(other).getInvocations()).as(row).isEmpty();
        }
    }

    private void active() {
        when(users.findByIdForUpdate(owner)).thenReturn(Optional.of(user));
    }

    private static Product product(UUID id, boolean active, String sellingPrice) {
        var product = mock(Product.class);
        when(product.id()).thenReturn(id);
        when(product.active()).thenReturn(active);
        when(product.sellingPrice()).thenReturn(sellingPrice == null ? null : Money.parse(sellingPrice));
        return product;
    }

    private static EffectivePrice effective(UUID id, String sellingPrice, String price) {
        return new EffectivePrice(id, Money.parse(sellingPrice), null, Money.parse(price),
                new BigDecimal(sellingPrice).subtract(new BigDecimal(price)), null, null, null, null, TODAY);
    }
}
