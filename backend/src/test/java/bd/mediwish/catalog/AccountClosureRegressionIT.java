package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import static bd.mediwish.catalog.AccountClosureTestApi.CLOSING;
import static bd.mediwish.catalog.AccountClosureTestApi.view;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 46 IT-46-04 regression (@cross-24-46, @cross-25-46, @cross-07-46, @cross-03-46): what a closing account keeps
 * and loses across the earlier stories. The saved cart reads, and its guest merge, sent from a new sign-in after the
 * request, is refused (Ticket 24); the access tokens of a second session, before and after a refresh, are restricted on
 * writes and open on reads (Ticket 03); support-assisted recovery (Ticket 07) revokes the old session and leaves a
 * restricted new one with the same request time; and neither the request nor the recovery adds an Order, refund,
 * cancellation, collection or outbox row.
 */
@Tag("integration")
@Tag("regression")
@DisplayName("IT-46-04 account closure regression (@cross-24-46, @cross-25-46, @cross-07-46, @cross-03-46)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AccountClosureRegressionIT {
    private static final String CLOSING_CODE = "ACCOUNT_CLOSING";

    private DiscountTestApi api;
    private NotificationTestApi notifications;
    private AccountClosureTestApi closure;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        var checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        closure = new AccountClosureTestApi(checkout);
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-46-04 a
    @Test
    @DisplayName("IT-46-04 a the saved cart reads 200 with the closing state; a guest-cart merge from a new sign-in is 409; nothing changes")
    void theSavedCartReadsAndTheGuestMergeIsRefused() throws Exception {
        var f = closure.closingFixture();
        closure.requested(f.s1());
        var again = closure.signIn(f.s1().account());                                 // the sign-in that would merge a guest cart
        var before = closure.fingerprint(f.id());

        var cart = AccountCartApi.cart(closure.carts.get(again.actor()));
        assertThat(cart).containsEntry("accountState", CLOSING);
        assertThat(AccountCartApi.lineIds(cart)).containsExactlyInAnyOrderElementsOf(f.cartProducts());
        assertError(closure.cartMerge(again.actor(), f.cartProducts().getFirst()), 409, CLOSING_CODE);

        assertThat(closure.fingerprint(f.id())).isEqualTo(before);
        assertThat(closure.closureState(f.id()).accountState()).isEqualTo(CLOSING);
    }

    // IT-46-04 b
    @Test
    @DisplayName("IT-46-04 b a second session's pre-request and refreshed tokens are 409 on writes and 200 on reads")
    void anotherSessionsTokensAreRestrictedOnWritesAndOpenOnReads() throws Exception {
        var f = closure.closingFixture();
        closure.requested(f.s1());
        var before = closure.fingerprint(f.id());
        var refreshed = closure.refreshed(f.s2());

        for (var actor : java.util.List.of(f.s2().actor(), refreshed.actor())) {
            assertError(closure.editName(actor), 409, CLOSING_CODE);
            assertError(closure.addressCreate(actor, java.util.UUID.randomUUID(), false), 409, CLOSING_CODE);
            assertError(closure.carts.put(actor, f.cartProducts().getFirst(), 4), 409, CLOSING_CODE);
            assertError(closure.checkoutTyped(actor, f.cartLines()), 409, CLOSING_CODE);
            assertThat(api.send("GET", "/api/user/me/profile", actor, null).statusCode()).isEqualTo(200);
            assertThat(api.send("GET", "/api/user/me/addresses", actor, null).statusCode()).isEqualTo(200);
            assertThat(closure.carts.get(actor).statusCode()).isEqualTo(200);
            assertThat(new CheckoutApi(api).history(actor, "").statusCode()).isEqualTo(200);
            view(closure.progress(actor), CLOSING, 2);
        }
        assertThat(closure.fingerprint(f.id())).isEqualTo(before);
    }

    // IT-46-04 c
    @Test
    @DisplayName("IT-46-04 c recovery revokes the old session and leaves a restricted new one with the same request time")
    void recoveryKeepsTheRestrictedState() throws Exception {
        var f = closure.closingFixture();
        closure.requested(f.s1());
        var state = closure.closureState(f.id());
        var admin = closure.recoveryAdmin();
        String code = closure.recoveryCode(admin, f.id());
        String fresh = AccountClosureTestApi.newPassword();

        assertThat(closure.completeRecovery(f.s1().username(), code, fresh).statusCode()).isEqualTo(204);

        assertError(closure.progress(f.k()), 401, "AUTHENTICATION_REQUIRED");
        var again = closure.signIn(new AccountCartApi.Account(f.id(), f.s1().username(), fresh));
        var shown = view(closure.progress(again.actor()), CLOSING, 2);
        assertThat(AccountClosureTestApi.requestedAt(shown)).isEqualTo(state.closureRequestedAt());
        assertError(closure.editName(again.actor()), 409, CLOSING_CODE);
        assertError(closure.carts.put(again.actor(), f.cartProducts().getFirst(), 4), 409, CLOSING_CODE);
        assertThat(api.send("GET", "/api/user/me/profile", again.actor(), null).statusCode()).isEqualTo(200);
        assertThat(new CheckoutApi(api).history(again.actor(), "").statusCode()).isEqualTo(200);
        assertThat(closure.cancels.customerCancel(again.actor(), f.placed().id()).statusCode())
                .as("cancel under the usual rules").isEqualTo(200);
        assertThat(closure.closureState(f.id())).as("the request time is unchanged").isEqualTo(state);
    }

    // IT-46-04 d
    @Test
    @DisplayName("IT-46-04 d no Order, refund, cancellation, collection or outbox row is added by the request or by recovery")
    void noAutomaticEffects() throws Exception {
        var f = closure.closingFixture();
        var before = closure.orderSide(f.id());
        long outbox = closure.outbox(f.id());

        closure.requested(f.s1());
        assertThat(closure.orderSide(f.id())).as("after the request").isEqualTo(before);

        var admin = closure.recoveryAdmin();
        String code = closure.recoveryCode(admin, f.id());
        assertThat(closure.completeRecovery(f.s1().username(), code, AccountClosureTestApi.newPassword())
                .statusCode()).isEqualTo(204);

        assertThat(closure.orderSide(f.id())).as("after recovery").isEqualTo(before);
        assertThat(closure.outbox(f.id())).isEqualTo(outbox);
        assertThat(closure.refunds.refundRows(f.refundable().id())).singleElement()
                .satisfies(row -> assertThat(row.state()).isEqualTo(RefundTestApi.PENDING));
        assertThat(closure.cancels.storedStatus(f.refundable().id())).isEqualTo("DELIVERED");
    }
}
