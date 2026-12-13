package bd.mediwish.order;

import bd.mediwish.auth.AuthenticationFailedException;
import bd.mediwish.auth.AuthenticationRequiredException;
import bd.mediwish.auth.TooManyAttemptsException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.PlatformTransactionManager;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * Ticket 30 U-B4: the lookup order (limiter, read, Argon2), the identical failure and the version-guarded read. Ticket
 * 35 U-B4: the tracked Order gains its customer {@code payment}, read only for a granted Order.
 */
class GuestOrderServiceTest {
    private static final String TRACKING = "MW-7K3Q-92XD";
    private static final String PASSWORD = "H4F7PQ2MX9QZ";
    private static final String CLIENT = "192.0.2.10";
    private final OrderHistoryRepository orders = mock(OrderHistoryRepository.class);
    private final GuestLookupLimiter limiter = mock(GuestLookupLimiter.class);
    private final PasswordEncoder passwords = mock(PasswordEncoder.class);
    private final CodCollectionRepository collections = mock(CodCollectionRepository.class);
    private final RefundRequestRepository refunds = mock(RefundRequestRepository.class);
    private final GuestOrderAccess access = new GuestOrderAccess(GuestOrderAccessTest.properties(true),
            new GuestLookupLimiterTest.MutableClock(Instant.now()), Duration.ofMinutes(30));
    private final UUID id = UUID.randomUUID();
    private GuestOrderService service;

    @BeforeEach
    void start() {
        when(passwords.encode(anyString())).thenReturn("$argon2id$dummy");
        service = new GuestOrderService(orders, new CustomerPayments(collections, refunds), access, limiter, passwords, mock(PlatformTransactionManager.class));
        when(limiter.tryAcquire(TRACKING, CLIENT)).thenReturn(true);
    }

    // U-B4
    @Test
    void aLimiterRefusalIsTooManyAttemptsBeforeAnyReadOrArgon2() {
        when(limiter.tryAcquire(TRACKING, CLIENT)).thenReturn(false);
        assertThatThrownBy(() -> service.lookup(lookup(), CLIENT)).isInstanceOf(TooManyAttemptsException.class);
        verifyNoInteractions(orders);
        verify(passwords, never()).matches(anyString(), anyString());
    }

    @Test
    void anUnknownTrackingNumberVerifiesAgainstTheDummyAndFails() {
        when(orders.guestCredential(TRACKING)).thenReturn(Optional.empty());
        when(passwords.matches(PASSWORD, "$argon2id$dummy")).thenReturn(true);
        assertThatThrownBy(() -> service.lookup(lookup(), CLIENT)).isInstanceOf(AuthenticationFailedException.class);
        verify(passwords, times(1)).matches(PASSWORD, "$argon2id$dummy");
    }

    @Test
    void aWrongPasswordFailsAndTheRightOneIssuesAccessForThatOrderAndVersion() {
        when(orders.guestCredential(TRACKING))
                .thenReturn(Optional.of(new OrderHistoryViews.GuestCredential(id, "$argon2id$stored", 4)));
        when(passwords.matches(PASSWORD, "$argon2id$stored")).thenReturn(false, true);
        assertThatThrownBy(() -> service.lookup(lookup(), CLIENT)).isInstanceOf(AuthenticationFailedException.class);

        var grant = access.verify(service.lookup(lookup(), CLIENT)).orElseThrow();
        assertThat(grant.orderId()).isEqualTo(id);
        assertThat(grant.version()).isEqualTo(4);
        verify(limiter, times(2)).tryAcquire(TRACKING, CLIENT);
    }

    @Test
    void currentReadsTheOrderOnlyAtTheTokensExactVersion() {
        var detail = detail();
        var lines = List.of(OrderHistoryViews.OrderLine.of("Napa 500 mg", "Strip of 10", 2,
                new java.math.BigDecimal("12.00"), new java.math.BigDecimal("24.00")));
        when(orders.guestDetail(id, 2)).thenReturn(Optional.of(detail));
        when(orders.guestDetail(id, 1)).thenReturn(Optional.empty());
        when(orders.lines(id)).thenReturn(lines);
        when(collections.active(id)).thenReturn(new java.math.BigDecimal("41.25"));

        var tracked = service.current(access.issue(id, 2));
        assertThat(tracked).isEqualTo(new OrderHistoryViews.TrackedOrder(TRACKING, "PLACED", "COD",
                detail.placedAt(), lines, detail.summary(), detail.delivery(),
                new OrderHistoryViews.CustomerPayment("41.25", true, null)));
        assertThatThrownBy(() -> service.current(access.issue(id, 1)))
                .as("a stale version, or no longer a guest Order").isInstanceOf(AuthenticationRequiredException.class);
        verify(orders, times(1)).lines(id);
        verify(collections, times(1)).active(id);
        verify(refunds, times(1)).latestVisible(id);
    }

    @Test
    void anInvalidTokenIsAuthenticationRequiredWithoutARead() {
        for (String token : new String[] {"garbage", "", null}) {
            assertThatThrownBy(() -> service.current(token)).isInstanceOf(AuthenticationRequiredException.class);
        }
        verifyNoInteractions(orders, collections, refunds);
    }

    @Test
    void theTrackedOrderIsTheDetailWithoutItsId() {
        var detail = detail();
        var tracked = OrderHistoryViews.TrackedOrder.of(detail);
        assertThat(OrderHistoryViews.TrackedOrder.class.getRecordComponents()).extracting("name")
                .containsExactly("trackingNumber", "status", "paymentMethod", "placedAt", "lines", "summary",
                        "delivery", "payment");
        assertThat(tracked.trackingNumber()).isEqualTo(detail.trackingNumber());
        assertThat(tracked.lines()).isEqualTo(detail.lines());
        assertThat(tracked.toString()).doesNotContain(id.toString());
        assertThat(new OrderHistoryViews.GuestCredential(id, "$argon2id$stored", 4).toString())
                .doesNotContain(id.toString(), "argon2", "4");
    }

    private OrderHistoryViews.OrderDetail detail() {
        return new OrderHistoryViews.OrderDetail(id, TRACKING, "PLACED", "COD", "2026-12-08T09:41:12.123456Z",
                List.of(), OrderHistoryViews.Summary.of(new java.math.BigDecimal("24.00"), java.math.BigDecimal.ZERO,
                        new java.math.BigDecimal("17.25"), new java.math.BigDecimal("41.25")),
                new OrderHistoryViews.Delivery("Test Guest", "01711111111", "House 1, Road 2", "City"),
                OrderHistoryViews.CustomerPayment.NONE);
    }

    private static GuestOrderRequests.Lookup lookup() {
        return new GuestOrderRequests.Lookup(TRACKING, PASSWORD);
    }
}
