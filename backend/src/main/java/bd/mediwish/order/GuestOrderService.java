package bd.mediwish.order;

import bd.mediwish.auth.AuthenticationFailedException;
import bd.mediwish.auth.AuthenticationRequiredException;
import bd.mediwish.auth.TooManyAttemptsException;
import bd.mediwish.settings.Cutoff;
import bd.mediwish.settings.StoreSettingsService;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.UUID;

/**
 * Ticket 30 guest Order tracking: a lookup checks the Tracking Number and password once against that guest Order's
 * Argon2 verifier and issues derived access; a read uses only that access, re-checked against the Order's current
 * credential version. Nothing reads, creates or changes an account or session. Ticket 38: the view's
 * {@code cancellation} follows the current cutoff, and the guest may cancel the granted Order when it allows (D6, D14).
 */
@Service
class GuestOrderService {
    private final OrderHistoryRepository orders;
    private final CustomerPayments payments;
    private final GuestOrderAccess access;
    private final GuestLookupLimiter limiter;
    private final PasswordEncoder passwords;
    private final StoreSettingsService settings;
    private final CustomerCancellation cancellation;
    private final TransactionTemplate credentialRead;
    private final TransactionTemplate detailRead;
    private final TransactionTemplate write;
    /** Verified when no guest Order matches, so known and unknown Tracking Numbers cost the same Argon2 work (D6). */
    private final String dummyVerifier;

    GuestOrderService(OrderHistoryRepository orders, CustomerPayments payments, GuestOrderAccess access,
                      GuestLookupLimiter limiter, PasswordEncoder passwords, StoreSettingsService settings,
                      CustomerCancellation cancellation, PlatformTransactionManager transactions) {
        this.orders = orders;
        this.payments = payments;
        this.access = access;
        this.limiter = limiter;
        this.passwords = passwords;
        this.settings = settings;
        this.cancellation = cancellation;
        this.credentialRead = new TransactionTemplate(transactions);
        this.credentialRead.setReadOnly(true);
        this.detailRead = new TransactionTemplate(transactions);
        this.detailRead.setReadOnly(true);
        this.detailRead.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
        this.write = new TransactionTemplate(transactions);
        this.write.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        this.dummyVerifier = passwords.encode(UUID.randomUUID().toString());
    }

    /**
     * The access token for the guest Order this pair opens. The limiter runs before any read; Argon2 runs after the
     * read transaction has ended, so no pooled connection is held while it works. An unknown Tracking Number, an
     * account Order and a wrong password are one {@link AuthenticationFailedException}.
     */
    String lookup(GuestOrderRequests.Lookup lookup, String client) {
        if (!limiter.tryAcquire(lookup.trackingNumber(), client)) throw new TooManyAttemptsException();
        var credential = credentialRead.execute(status -> orders.guestCredential(lookup.trackingNumber()))
                .orElse(null);
        boolean matches = passwords.matches(lookup.password(),
                credential == null ? dummyVerifier : credential.verifier());
        if (credential == null || !matches) throw new AuthenticationFailedException();
        return access.issue(credential.id(), credential.version());
    }

    /**
     * The Order the token grants, while it is a guest Order at the token's version, with (Ticket 35) its customer
     * {@code payment}; else {@code 401}.
     */
    OrderHistoryViews.TrackedOrder current(String token) {
        var grant = access.verify(token).orElseThrow(AuthenticationRequiredException::new);
        var detail = detailRead.execute(status -> orders.guestDetail(grant.orderId(), grant.version())
                .map(order -> complete(order, settings.cancellationCutoff())));
        return OrderHistoryViews.TrackedOrder.of(detail.orElseThrow(AuthenticationRequiredException::new));
    }

    /**
     * Ticket 38: cancels the Order the token grants, while it is a guest Order at the token's version (else
     * {@code 401}), when the current cutoff allows it; any other refusal is {@code StaleUpdateException} with nothing
     * written.
     */
    OrderHistoryViews.TrackedOrder cancel(String token) {
        var grant = access.verify(token).orElseThrow(AuthenticationRequiredException::new);
        var detail = write.execute(status -> {
            var locked = orders.lockGuest(grant.orderId(), grant.version())
                    .orElseThrow(AuthenticationRequiredException::new);
            Cutoff cutoff = cancellation.cancel(grant.orderId(), locked);
            return complete(orders.guestDetail(grant.orderId(), grant.version())
                    .orElseThrow(AuthenticationRequiredException::new), cutoff);
        });
        return OrderHistoryViews.TrackedOrder.of(detail);
    }

    /** The lines, the cancellation option (Ticket 38) and the customer {@code payment} (Ticket 35). */
    private OrderHistoryViews.OrderDetail complete(OrderHistoryRepository.Found found, Cutoff cutoff) {
        var order = found.order();
        return payments.attach(order.withLines(orders.lines(order.id()))
                .withCancellation(CancellationRules.option(order.status(), cutoff, found.requested())));
    }
}
