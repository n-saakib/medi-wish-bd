package bd.mediwish.order;

import bd.mediwish.address.AddressFields;
import bd.mediwish.address.AddressNotFoundException;
import bd.mediwish.address.SavedAddress;
import bd.mediwish.address.SavedAddressRepository;
import bd.mediwish.auth.TooManyAttemptsException;
import bd.mediwish.cart.CheckoutCart;
import bd.mediwish.catalog.CurrentPrices;
import bd.mediwish.catalog.EffectivePrice;
import bd.mediwish.catalog.Money;
import bd.mediwish.catalog.Product;
import bd.mediwish.catalog.ProductRepository;
import bd.mediwish.catalog.ProductRules;
import bd.mediwish.catalog.PublicCartRequests.Line;
import bd.mediwish.order.CheckoutRequest.Mode;
import bd.mediwish.settings.StoreSettingsService;
import bd.mediwish.user.AccountClosingException;
import bd.mediwish.user.AccountState;
import bd.mediwish.user.User;
import bd.mediwish.user.UserRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.TransactionStatus;

import java.math.BigDecimal;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/** Ticket 25 U-B13 to U-B17: the five placement steps over mocked repositories and a fixed clock (6.2). */
class CheckoutServiceTest {
    private static final Instant NOW = Instant.parse("2026-12-06T09:15:30.123456789Z");
    private static final Instant STORED = Instant.parse("2026-12-06T09:15:30.123456Z");
    private static final String BINDING = "b".repeat(64);
    private static final String CLIENT = "192.0.2.7";
    private static final PlacementOutcome.OrderSummary STORED_ORDER = new PlacementOutcome.OrderSummary("MW-7K3Q-92XD",
            "PLACED", "COD", STORED, new BigDecimal("60.00"), new BigDecimal("0.00"), new BigDecimal("17.25"), new BigDecimal("77.25"));

    private final OrderRepository orders = mock(OrderRepository.class);
    private final UserRepository users = mock(UserRepository.class);
    private final CheckoutCart carts = mock(CheckoutCart.class);
    private final SavedAddressRepository addresses = mock(SavedAddressRepository.class);
    private final ProductRepository products = mock(ProductRepository.class);
    private final CurrentPrices prices = mock(CurrentPrices.class);
    private final PasswordEncoder passwords = mock(PasswordEncoder.class);
    private final PlatformTransactionManager transactions = mock(PlatformTransactionManager.class);
    private final StoreSettingsService settings = mock(StoreSettingsService.class);
    private final GuestPlacementLimiter limits = mock(GuestPlacementLimiter.class);
    private final CheckoutService checkout = new CheckoutService(orders, users, carts, addresses, products, prices,
            new DeliveryFee("17.25"), passwords, settings, transactions, Clock.fixed(NOW, ZoneOffset.UTC),
            new SecureRandom(), limits);
    private final User user = new User("synthetic", "01700000000", null, "encoded");
    private final UUID owner = user.id();
    private final UUID a = UUID.randomUUID();
    private final UUID placementId = UUID.randomUUID();
    private final AddressFields address = new AddressFields(null, "Rahim Uddin", "01712345678", "House 12", "Dhaka");
    private final CheckoutRequest manual = new CheckoutRequest(placementId, List.of(new Line(a, 2)), null, address,
            new BigDecimal("77.25"));

    @BeforeEach
    void catalog() {
        var product = mock(Product.class);
        when(product.id()).thenReturn(a);
        when(product.active()).thenReturn(true);
        when(product.sellingPrice()).thenReturn(Money.parse("30.00"));
        when(product.fields()).thenReturn(new ProductRules.CatalogFields("Napa", null, "Paracetamol", null, null,
                "Strip", null, UUID.randomUUID(), false, true));
        when(products.findWithCategoryByIdIn(List.of(a))).thenReturn(List.of(product));
        when(prices.forProducts(List.of(product))).thenReturn(Map.of(a, new EffectivePrice(a, Money.parse("30.00"), null,
                Money.parse("30.00"), new BigDecimal("0.00"), null, null, null, null, LocalDate.of(2026, 12, 6))));
        when(orders.findPlacementByAccount(any(), any())).thenReturn(Optional.empty());
        when(orders.findPlacementByGuest(any(), any())).thenReturn(Optional.empty());
        when(orders.insertOrder(any(), anyString())).thenReturn(1);
        when(passwords.encode(anyString())).thenReturn("$argon2id$synthetic");
        when(users.findByIdForUpdate(owner)).thenReturn(Optional.of(user));
        when(carts.lines(owner)).thenReturn(new LinkedHashMap<>(Map.of(a, 2)));
    }

    // U-B13
    @Test
    void aKnownPlacementIsAnsweredBeforePricingHashingOrWriting() {
        when(orders.findPlacementByAccount(owner, placementId)).thenReturn(Optional.of(stored(Mode.ACCOUNT, manual)));
        var replay = checkout.placeForAccount(owner, manual);
        assertThat(replay).isEqualTo(PlacementOutcome.replayed(STORED_ORDER));

        when(orders.findPlacementByGuest(BINDING, placementId)).thenReturn(Optional.of(stored(Mode.GUEST, manual)));
        var guestReplay = checkout.placeForGuest(BINDING, manual, CLIENT);
        assertThat(guestReplay.replayed()).isTrue();
        assertThat(guestReplay.guestPassword()).isNull();

        verifyNoInteractions(products, prices, passwords, carts, users, addresses, limits);
        verify(orders, never()).insertOrder(any(), anyString());
        verify(transactions, times(2)).getTransaction(argThat(TransactionDefinition::isReadOnly));
    }

    @Test
    void aKnownPlacementWithOtherDetailsConflictsWithItsTrackingNumberAndWritesNothing() {
        var other = new CheckoutRequest(placementId, List.of(new Line(a, 3)), null, address, new BigDecimal("107.25"));
        when(orders.findPlacementByGuest(BINDING, placementId)).thenReturn(Optional.of(stored(Mode.GUEST, other)));
        assertThatThrownBy(() -> checkout.placeForGuest(BINDING, manual, CLIENT)).isInstanceOf(PlacementConflictException.class)
                .extracting(failure -> ((PlacementConflictException) failure).trackingNumber()).isEqualTo("MW-7K3Q-92XD");
        when(orders.findPlacementByAccount(owner, placementId)).thenReturn(Optional.of(stored(Mode.ACCOUNT, other)));
        assertThatThrownBy(() -> checkout.placeForAccount(owner, manual)).isInstanceOf(PlacementConflictException.class);
        verifyNoInteractions(products, prices, passwords, carts, users, limits);
        verify(orders, never()).insertOrder(any(), anyString());
    }

    // Ticket 78: AC2, AC3
    @Test
    void aRefusedGuestPlacementHashesAndWritesNothingAndARefusedCartTakesNoSlot() {
        var stale = new CheckoutRequest(placementId, List.of(new Line(a, 2)), null, address, new BigDecimal("1.00"));
        assertThatThrownBy(() -> checkout.placeForGuest(BINDING, stale, CLIENT))
                .isInstanceOf(CheckoutChangedException.class);
        verifyNoInteractions(limits);

        var refused = new TooManyAttemptsException();
        doThrow(refused).when(limits).acquire(address.mobile(), BINDING, CLIENT);
        assertThatThrownBy(() -> checkout.placeForGuest(BINDING, manual, CLIENT)).isSameAs(refused);
        verifyNoInteractions(passwords);
        verify(transactions, never()).getTransaction(argThat(definition -> !definition.isReadOnly()));
        verify(orders, never()).insertOrder(any(), anyString());
    }

    // Ticket 78: a first attempt took the last slot and committed between the retry's lookup and the limiter
    @Test
    void aRefusedPlacementThatHasSinceCommittedIsReplayed() {
        doThrow(new TooManyAttemptsException()).when(limits).acquire(any(), any(), any());
        when(orders.findPlacementByGuest(BINDING, placementId))
                .thenReturn(Optional.empty(), Optional.of(stored(Mode.GUEST, manual)));
        assertThat(checkout.placeForGuest(BINDING, manual, CLIENT)).isEqualTo(PlacementOutcome.replayed(STORED_ORDER));
        verifyNoInteractions(passwords);
        verify(orders, never()).insertOrder(any(), anyString());
    }

    @Test
    void aClosingAccountAChangedCartOrAForeignSavedAddressWritesNothing() {
        ReflectionTestUtils.setField(user, "accountState", AccountState.CLOSURE_REQUESTED);
        assertThatThrownBy(() -> checkout.placeForAccount(owner, manual)).isInstanceOf(AccountClosingException.class);
        verify(carts, never()).lines(any());
        ReflectionTestUtils.setField(user, "accountState", AccountState.ACTIVE);

        when(carts.lines(owner)).thenReturn(Map.of(a, 3));
        assertThatThrownBy(() -> checkout.placeForAccount(owner, manual)).isInstanceOf(CheckoutChangedException.class);
        when(carts.lines(owner)).thenReturn(Map.of(a, 2, UUID.randomUUID(), 1));
        assertThatThrownBy(() -> checkout.placeForAccount(owner, manual)).isInstanceOf(CheckoutChangedException.class);

        when(carts.lines(owner)).thenReturn(Map.of(a, 2));
        when(addresses.findById(any())).thenReturn(Optional.empty());
        var foreign = new CheckoutRequest(placementId, List.of(new Line(a, 2)), UUID.randomUUID(), null,
                new BigDecimal("77.25"));
        assertThatThrownBy(() -> checkout.placeForAccount(owner, foreign)).isInstanceOf(AddressNotFoundException.class);

        verify(orders, never()).insertOrder(any(), anyString());
        verify(carts, never()).empty(any());
    }

    // U-B15
    @Test
    void aWinnerFoundInsideTheAccountLockIsReplayed() {
        when(orders.findPlacementByAccount(owner, placementId))
                .thenReturn(Optional.empty(), Optional.of(stored(Mode.ACCOUNT, manual)));
        ReflectionTestUtils.setField(user, "accountState", AccountState.CLOSURE_REQUESTED);
        assertThat(checkout.placeForAccount(owner, manual)).isEqualTo(PlacementOutcome.replayed(STORED_ORDER));
        verify(orders, never()).insertOrder(any(), anyString());
        verifyNoInteractions(carts);
    }

    @Test
    void aGuestInsertThatLosesToAParallelWinnerReplaysOrConflictsWithoutThePassword() {
        when(orders.insertOrder(any(), anyString())).thenReturn(0);
        when(orders.findPlacementByGuest(BINDING, placementId))
                .thenReturn(Optional.empty(), Optional.of(stored(Mode.GUEST, manual)));
        var replay = checkout.placeForGuest(BINDING, manual, CLIENT);
        assertThat(replay).isEqualTo(PlacementOutcome.replayed(STORED_ORDER));
        verify(passwords).encode(anyString());
        verify(orders, never()).insertLines(any(), any());

        var other = new CheckoutRequest(placementId, List.of(new Line(a, 3)), null, address, new BigDecimal("107.25"));
        when(orders.findPlacementByGuest(BINDING, placementId))
                .thenReturn(Optional.empty(), Optional.of(new OrderRepository.Placement(
                        PlacementFingerprint.of(Mode.GUEST, other),
                        new PlacementOutcome.OrderSummary("MW-AAAA-BBBB", "PLACED", "COD", STORED, BigDecimal.ONE, BigDecimal.ZERO,
                                BigDecimal.ZERO, BigDecimal.ONE))));
        var canonical = ArgumentCaptor.forClass(String.class);
        assertThatThrownBy(() -> checkout.placeForGuest(BINDING, manual, CLIENT))
                .isInstanceOf(PlacementConflictException.class)
                .satisfies(failure -> {
                    assertThat(((PlacementConflictException) failure).trackingNumber()).isEqualTo("MW-AAAA-BBBB");
                    verify(passwords, times(2)).encode(canonical.capture());
                    assertThat(String.valueOf(failure)).doesNotContain(canonical.getValue());
                    assertThat(failure.getMessage()).isNull();
                });
        verify(orders, never()).insertLines(any(), any());
        verify(orders, never()).insertOutbox(any(), any(), any());
    }

    // U-B16
    @Test
    void aTakenTrackingNumberIsRetriedUpToFiveTimes() {
        when(orders.insertOrder(any(), anyString())).thenReturn(0, 0, 0, 0, 1);
        var numbers = ArgumentCaptor.forClass(String.class);
        var outcome = checkout.placeForGuest(BINDING, manual, CLIENT);
        verify(orders, times(5)).insertOrder(any(), numbers.capture());
        assertThat(numbers.getAllValues()).allMatch(number -> TrackingNumbers.FORMAT.matcher(number).matches());
        assertThat(outcome.order().trackingNumber()).isEqualTo(numbers.getAllValues().get(4));
        verify(orders).insertLines(any(), any());
        verify(orders).insertOutbox(any(), any(), any());

        // All five taken: the placement fails and nothing else is written.
        clearInvocations(orders);
        when(orders.insertOrder(any(), anyString())).thenReturn(0);
        assertThatThrownBy(() -> checkout.placeForGuest(BINDING, manual, CLIENT)).isInstanceOf(IllegalStateException.class);
        verify(orders, times(5)).insertOrder(any(), anyString());
        verify(orders, never()).insertLines(any(), any());
        verify(orders, never()).insertOutbox(any(), any(), any());
    }

    // U-B14, U-B17: the user is locked before every other step of the write, with a saved or a typed address
    @ParameterizedTest(name = "saved address: {0}")
    @ValueSource(booleans = {true, false})
    void anAccountOrderInsertsOrderLinesAndOneOutboxRowThenEmptiesTheCart(boolean savedAddress) {
        UUID saved = UUID.randomUUID();
        var book = new SavedAddress(owner, saved, new AddressFields("Home", "Karim", "01812345678", "Road 1", "Khulna"),
                true, STORED);
        when(addresses.findById(any())).thenReturn(Optional.of(book));
        var request = savedAddress
                ? new CheckoutRequest(placementId, List.of(new Line(a, 2)), saved, null, new BigDecimal("77.25"))
                : manual;

        var outcome = checkout.placeForAccount(owner, request);

        assertThat(outcome.replayed()).isFalse();
        assertThat(outcome.guestPassword()).isNull();
        var captor = ArgumentCaptor.forClass(OrderRepository.NewOrder.class);
        var order = inOrder(orders, products, users, carts, addresses);
        order.verify(orders).findPlacementByAccount(owner, placementId);
        order.verify(products).findWithCategoryByIdIn(List.of(a));
        order.verify(users).findByIdForUpdate(owner);
        order.verify(orders).findPlacementByAccount(owner, placementId);
        order.verify(carts).lines(owner);
        if (savedAddress) {
            order.verify(addresses).findById(argThat(key -> key.userId.equals(owner) && key.id.equals(saved)));
        }
        order.verify(orders).insertOrder(captor.capture(), eq(outcome.order().trackingNumber()));
        var row = captor.getValue();
        order.verify(orders).insertLines(eq(row.id()), argThat(lines -> lines.size() == 1
                && lines.getFirst().item().equals(CatalogItemRef.product(a)) && lines.getFirst().quantity() == 2));
        order.verify(orders).insertOutbox(any(), eq(row.id()), eq(STORED));
        order.verify(carts).empty(owner);
        assertThat(row.userId()).isEqualTo(owner);
        assertThat(row.bindingHash()).isNull();
        assertThat(row.verifier()).isNull();
        assertThat(row.placedAt()).isEqualTo(STORED);
        assertThat(row.fingerprint()).isEqualTo(PlacementFingerprint.of(Mode.ACCOUNT, request));
        assertThat(row.address()).isEqualTo(savedAddress ? book.fields() : address);
        assertThat(row.toString()).doesNotContain("Karim", "01812345678", "Khulna", "Rahim", "01712345678", "Dhaka");
        assertThat(outcome).isEqualTo(PlacementOutcome.created(new PlacementOutcome.OrderSummary(
                outcome.order().trackingNumber(), "PLACED", "COD", STORED, new BigDecimal("60.00"), new BigDecimal("0.00"),
                new BigDecimal("17.25"), new BigDecimal("77.25"))));
        verifyNoInteractions(passwords, limits);
    }

    @Test
    void aGuestOrderStoresTheVerifierOfTheOnceShownPasswordAndLeavesEveryCartAlone() {
        var status = mock(TransactionStatus.class);
        when(transactions.getTransaction(any())).thenReturn(status);

        var outcome = checkout.placeForGuest(BINDING, manual, CLIENT);

        // Lookup, then a REPEATABLE_READ read-only pricing snapshot, then the limiter (Ticket 78) and Argon2 with no
        // transaction open, then the READ_COMMITTED write (plan E6, 2.2).
        var steps = inOrder(transactions, passwords, orders, products, prices, limits);
        steps.verify(transactions).getTransaction(argThat(definition -> definition.isReadOnly()
                && definition.getIsolationLevel() == TransactionDefinition.ISOLATION_DEFAULT));
        steps.verify(orders).findPlacementByGuest(BINDING, placementId);
        steps.verify(transactions).commit(status);
        steps.verify(transactions).getTransaction(argThat(definition -> definition.isReadOnly()
                && definition.getIsolationLevel() == TransactionDefinition.ISOLATION_REPEATABLE_READ));
        steps.verify(products).findWithCategoryByIdIn(List.of(a));
        steps.verify(prices).forProducts(any());
        steps.verify(transactions).commit(status);
        steps.verify(limits).acquire(address.mobile(), BINDING, CLIENT);
        steps.verify(passwords).encode(anyString());
        steps.verify(transactions).getTransaction(argThat(definition -> !definition.isReadOnly()
                && definition.getIsolationLevel() == TransactionDefinition.ISOLATION_READ_COMMITTED));
        steps.verify(orders).insertOrder(any(), anyString());
        steps.verify(transactions).commit(status);

        assertThat(outcome.replayed()).isFalse();
        assertThat(outcome.guestPassword()).matches(GuestPasswords.FORMAT);
        verify(passwords).encode(GuestPasswords.canonical(outcome.guestPassword()));
        var captor = ArgumentCaptor.forClass(OrderRepository.NewOrder.class);
        verify(orders).insertOrder(captor.capture(), anyString());
        assertThat(captor.getValue().userId()).isNull();
        assertThat(captor.getValue().bindingHash()).isEqualTo(BINDING);
        assertThat(captor.getValue().verifier()).isEqualTo("$argon2id$synthetic");
        verify(orders).insertLines(eq(captor.getValue().id()), any());
        verify(orders).insertOutbox(any(), eq(captor.getValue().id()), eq(STORED));
        verifyNoInteractions(carts, users, addresses);
        assertThat(captor.getValue().guestEmail()).isNull();
        assertThat(outcome.passwordEmail()).isFalse();
        verifyNoInteractions(settings);
    }

    // Ticket 32 D3, D5b
    @Test
    void aGuestCheckoutEmailIsStoredAndOffersThePasswordEmailOnlyWhileTheOptionIsOn() {
        var withEmail = new CheckoutRequest(placementId, List.of(new Line(a, 2)), null, address,
                new BigDecimal("77.25"), "guest@example.com");
        when(settings.guestPasswordEmailEnabled()).thenReturn(true, false);

        var on = checkout.placeForGuest(BINDING, withEmail, CLIENT);
        var off = checkout.placeForGuest(BINDING, withEmail, CLIENT);

        assertThat(on.passwordEmail()).isTrue();
        assertThat(off.passwordEmail()).as("stored even when the option is off (Q2)").isFalse();
        assertThat(off.guestPassword()).isNotNull();
        var captor = ArgumentCaptor.forClass(OrderRepository.NewOrder.class);
        verify(orders, times(2)).insertOrder(captor.capture(), anyString());
        assertThat(captor.getAllValues()).extracting(OrderRepository.NewOrder::guestEmail)
                .containsExactly("guest@example.com", "guest@example.com");
        assertThat(captor.getValue().fingerprint()).isEqualTo(PlacementFingerprint.of(Mode.GUEST, withEmail))
                .isNotEqualTo(PlacementFingerprint.of(Mode.GUEST, manual));
        assertThat(captor.getValue().toString()).doesNotContain("guest@example.com");
    }

    private static OrderRepository.Placement stored(Mode mode, CheckoutRequest request) {
        return new OrderRepository.Placement(PlacementFingerprint.of(mode, request), STORED_ORDER);
    }
}
