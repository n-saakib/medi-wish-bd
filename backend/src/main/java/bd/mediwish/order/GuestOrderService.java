package bd.mediwish.order;

import bd.mediwish.auth.AuthenticationFailedException;
import bd.mediwish.auth.AuthenticationRequiredException;
import bd.mediwish.auth.TooManyAttemptsException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.UUID;

/**
 * Ticket 30 guest Order tracking: a lookup checks the Tracking Number and password once against that guest Order's
 * Argon2 verifier and issues derived access; a read uses only that access, re-checked against the Order's current
 * credential version. Nothing reads, creates or changes an account or session.
 */
@Service
class GuestOrderService {
    private final OrderHistoryRepository orders;
    private final CustomerPayments payments;
    private final GuestOrderAccess access;
    private final GuestLookupLimiter limiter;
    private final PasswordEncoder passwords;
    private final TransactionTemplate credentialRead;
    private final TransactionTemplate detailRead;
    /** Verified when no guest Order matches, so known and unknown Tracking Numbers cost the same Argon2 work (D6). */
    private final String dummyVerifier;

    GuestOrderService(OrderHistoryRepository orders, CustomerPayments payments, GuestOrderAccess access,
                      GuestLookupLimiter limiter, PasswordEncoder passwords, PlatformTransactionManager transactions) {
        this.orders = orders;
        this.payments = payments;
        this.access = access;
        this.limiter = limiter;
        this.passwords = passwords;
        this.credentialRead = new TransactionTemplate(transactions);
        this.credentialRead.setReadOnly(true);
        this.detailRead = new TransactionTemplate(transactions);
        this.detailRead.setReadOnly(true);
        this.detailRead.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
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
                .map(order -> payments.attach(order.withLines(orders.lines(order.id())))));
        return OrderHistoryViews.TrackedOrder.of(detail.orElseThrow(AuthenticationRequiredException::new));
    }
}
