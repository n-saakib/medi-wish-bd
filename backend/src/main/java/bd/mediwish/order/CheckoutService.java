package bd.mediwish.order;

import bd.mediwish.address.AddressFields;
import bd.mediwish.address.AddressNotFoundException;
import bd.mediwish.address.SavedAddress;
import bd.mediwish.address.SavedAddressRepository;
import bd.mediwish.auth.AuthenticationRequiredException;
import bd.mediwish.auth.TooManyAttemptsException;
import bd.mediwish.cart.CheckoutCart;
import bd.mediwish.catalog.CurrentPrices;
import bd.mediwish.catalog.ProductRepository;
import bd.mediwish.catalog.PublicCartRequests;
import bd.mediwish.settings.StoreSettingsService;
import bd.mediwish.user.AccountClosingException;
import bd.mediwish.user.AccountState;
import bd.mediwish.user.UserRepository;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.security.SecureRandom;
import java.time.Clock;
import java.time.temporal.ChronoUnit;
import java.util.Optional;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import java.util.function.Supplier;
import java.util.random.RandomGenerator;
import java.util.stream.Collectors;

/**
 * Places one COD Order per placement identity (scope, placement id) in these steps: the controller parses; a read-only
 * replay lookup answers a known placement before anything else; pricing runs in one {@code REPEATABLE_READ} read-only
 * snapshot; a guest placement takes a slot from {@link GuestPlacementLimiter} (Ticket 78; when refused, the lookup runs
 * once more); a guest password is generated and Argon2-hashed outside any transaction (the pool has 4 connections); one
 * {@code READ_COMMITTED} write inserts the Order, its lines and its outbox row and, for an account, empties the cart.
 * A new guest Order with a checkout email also reads the Ticket 32 option in that write, for the answer's
 * {@code passwordEmail}.
 */
@Service
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
class CheckoutService {
    static final int TRACKING_ATTEMPTS = 5;

    private final OrderRepository orders;
    private final UserRepository users;
    private final CheckoutCart carts;
    private final SavedAddressRepository addresses;
    private final ProductRepository products;
    private final CurrentPrices prices;
    private final DeliveryFee deliveryFee;
    private final PasswordEncoder passwords;
    private final StoreSettingsService settings;
    private final Clock clock;
    private final RandomGenerator random;
    private final GuestPlacementLimiter limits;
    private final TransactionTemplate lookup;
    private final TransactionTemplate pricing;
    private final TransactionTemplate write;

    CheckoutService(OrderRepository orders, UserRepository users, CheckoutCart carts, SavedAddressRepository addresses,
                    ProductRepository products, CurrentPrices prices, DeliveryFee deliveryFee, PasswordEncoder passwords,
                    StoreSettingsService settings, PlatformTransactionManager transactions, Clock clock,
                    SecureRandom random, GuestPlacementLimiter limits) {
        this.orders = orders;
        this.users = users;
        this.carts = carts;
        this.addresses = addresses;
        this.products = products;
        this.prices = prices;
        this.deliveryFee = deliveryFee;
        this.passwords = passwords;
        this.settings = settings;
        this.clock = clock;
        this.random = random;
        this.limits = limits;
        this.lookup = new TransactionTemplate(transactions);
        this.lookup.setReadOnly(true);
        this.pricing = new TransactionTemplate(transactions);
        this.pricing.setReadOnly(true);
        this.pricing.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
        this.write = new TransactionTemplate(transactions);
        this.write.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
    }

    PlacementOutcome placeForAccount(UUID userId, CheckoutRequest request) {
        String fingerprint = PlacementFingerprint.of(CheckoutRequest.Mode.ACCOUNT, request);
        Supplier<Optional<OrderRepository.Placement>> placement =
                () -> orders.findPlacementByAccount(userId, request.placementId());
        var known = lookup.execute(status -> placement.get());
        if (known.isPresent()) return answer(known.get(), fingerprint);
        var priced = price(request);
        return write.execute(status -> {
            var user = users.findByIdForUpdate(userId).orElseThrow(AuthenticationRequiredException::new);
            var winner = placement.get();
            if (winner.isPresent()) return answer(winner.get(), fingerprint);
            if (user.accountState() != AccountState.ACTIVE) throw new AccountClosingException();
            var requested = request.lines().stream()
                    .collect(Collectors.toMap(PublicCartRequests.Line::productId, PublicCartRequests.Line::quantity));
            if (!carts.lines(userId).equals(requested)) throw new CheckoutChangedException();
            AddressFields address = request.savedAddressId() == null ? request.address()
                    : addresses.findById(new SavedAddress.Key(userId, request.savedAddressId()))
                            .map(SavedAddress::fields).orElseThrow(AddressNotFoundException::new);
            var order = newOrder(userId, null, null, request, fingerprint, address, priced);
            return insert(order, placement, fingerprint, () -> carts.empty(userId), null, () -> false);
        });
    }

    PlacementOutcome placeForGuest(String bindingHash, CheckoutRequest request, String client) {
        String fingerprint = PlacementFingerprint.of(CheckoutRequest.Mode.GUEST, request);
        Supplier<Optional<OrderRepository.Placement>> placement =
                () -> orders.findPlacementByGuest(bindingHash, request.placementId());
        var known = lookup.execute(status -> placement.get());
        if (known.isPresent()) return answer(known.get(), fingerprint);
        var priced = price(request);
        try {
            limits.acquire(request.address().mobile(), bindingHash, client);
        } catch (TooManyAttemptsException refused) {
            // A first attempt of this placement may have taken the last slot and committed since the lookup above.
            var winner = lookup.execute(status -> placement.get());
            if (winner.isPresent()) return answer(winner.get(), fingerprint);
            throw refused;
        }
        String password = GuestPasswords.generate(random);
        String verifier = passwords.encode(GuestPasswords.canonical(password));
        var order = newOrder(null, bindingHash, verifier, request, fingerprint, request.address(), priced);
        BooleanSupplier passwordEmail =
                () -> request.email() != null && settings.guestPasswordEmailEnabled();
        return write.execute(status -> insert(order, placement, fingerprint, () -> {}, password, passwordEmail));
    }

    private CheckoutPricing.PricedOrder price(CheckoutRequest request) {
        var fee = deliveryFee.current();
        return pricing.execute(status -> {
            var listed = products.findWithCategoryByIdIn(request.lines().stream()
                    .map(PublicCartRequests.Line::productId).toList())
                    .stream().filter(product -> product.active() && product.sellingPrice() != null).toList();
            return CheckoutPricing.price(request.lines(), listed, prices.forProducts(listed), fee,
                    request.expectedTotal());
        });
    }

    private OrderRepository.NewOrder newOrder(UUID userId, String bindingHash, String verifier, CheckoutRequest request,
                                              String fingerprint, AddressFields address,
                                              CheckoutPricing.PricedOrder priced) {
        return new OrderRepository.NewOrder(UUID.randomUUID(), userId, bindingHash, verifier, request.placementId(),
                fingerprint, address, priced, clock.instant().truncatedTo(ChronoUnit.MICROS), request.email());
    }

    /**
     * Inserts the Order with a new Tracking Number. No row means a unique index already holds it: the placement's winner
     * (answered as a replay or conflict, this attempt's data discarded) or a taken Tracking Number (next number).
     */
    private PlacementOutcome insert(OrderRepository.NewOrder order, Supplier<Optional<OrderRepository.Placement>> placement,
                                    String fingerprint, Runnable afterInsert, String guestPassword,
                                    BooleanSupplier passwordEmail) {
        for (int attempt = 0; attempt < TRACKING_ATTEMPTS; attempt++) {
            String trackingNumber = TrackingNumbers.next(random);
            if (orders.insertOrder(order, trackingNumber) == 1) {
                orders.insertLines(order.id(), order.priced().lines());
                orders.insertOutbox(UUID.randomUUID(), order.id(), order.placedAt());
                afterInsert.run();
                var priced = order.priced();
                var summary = new PlacementOutcome.OrderSummary(trackingNumber, "PLACED", "COD", order.placedAt(),
                        priced.items(), priced.saving(), priced.deliveryFee(), priced.total());
                return guestPassword == null ? PlacementOutcome.created(summary)
                        : PlacementOutcome.createdForGuest(summary, guestPassword, passwordEmail.getAsBoolean());
            }
            var winner = placement.get();
            if (winner.isPresent()) return answer(winner.get(), fingerprint);
        }
        throw new IllegalStateException("No free Tracking Number");
    }

    private static PlacementOutcome answer(OrderRepository.Placement placement, String fingerprint) {
        if (!placement.fingerprint().equals(fingerprint)) {
            throw new PlacementConflictException(placement.order().trackingNumber());
        }
        return PlacementOutcome.replayed(placement.order());
    }
}
