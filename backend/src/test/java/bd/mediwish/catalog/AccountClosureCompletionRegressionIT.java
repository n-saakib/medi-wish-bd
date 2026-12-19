package bd.mediwish.catalog;

import bd.mediwish.address.AddressBookService;
import bd.mediwish.address.AddressFields;
import bd.mediwish.order.OpenOrderWork;
import bd.mediwish.user.AccountClosingException;
import bd.mediwish.user.ProfileEdit;
import bd.mediwish.user.ProfileService;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.sql.SQLException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static bd.mediwish.catalog.AccountClosureTestApi.CLOSED;
import static bd.mediwish.catalog.AccountClosureTestApi.CLOSING;
import static bd.mediwish.catalog.AccountClosureTestApi.view;
import static bd.mediwish.catalog.ControlledNotificationProviders.UNAVAILABLE;
import static bd.mediwish.catalog.NotificationTestApi.message;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.catalog.NotificationTestApi.triples;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 47 IT-47-04 rows a to g (@cross-11-47 @cross-12-47 @cross-26-47 @cross-52-47): what the earlier stories still
 * promise once a closing account can be completed. Row a: Orders with money still pending keep the account waiting
 * through three passes with every R1 guard intact. Row b: a stored {@code FAILED}, {@code PENDING} or {@code UNKNOWN}
 * notification delivery never blocks completion and its rows are retained. Rows c and d: the Ticket 11 profile and the
 * Ticket 12 address services refuse a {@code CLOSED} User and the address tables stay empty. Row e: Ticket 46's
 * restricted writes still hold for a waiting account. Row f: an EMAIL delivery still retrying when the email is removed
 * ends {@code FAILED}/{@code NO_RECIPIENT} (Ticket 52 {@code NO_CONTACT}) and the account stays {@code CLOSED}. Row g:
 * a closing account that is no longer a Customer is skipped while a waiting Customer completes in the same pass.
 *
 * <p>Every refusal or "still waiting" assertion is paired with an account that completes in the same
 * {@code runClosurePass()}, so a sweep that did nothing cannot pass. The scheduled sweep is off in tests. Fresh Users
 * and Orders per case; every Order is built before the closure request.
 */
@Tag("integration")
@Tag("regression")
@DisplayName("IT-47-04 account closure completion regression (@cross-11-47 @cross-12-47 @cross-26-47 @cross-52-47)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AccountClosureCompletionRegressionIT {
    private static final String CLOSING_CODE = "ACCOUNT_CLOSING";

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private AccountClosureTestApi closure;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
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

    // ---- a: terminal parcels with money still pending ----

    // IT-47-04 a
    @Test
    @DisplayName("IT-47-04 a Orders with pending money keep the account waiting through three passes; every guard and read still holds")
    void pendingMoneyKeepsTheAccountWaiting() throws Exception {
        var k = closure.customer();
        var a = k.actor();
        var second = closure.signIn(k.account());
        var staff = closure.moderator;
        var d1 = closure.d1;

        var uncollected = closure.collections.deliveredOrder(DispatchTestApi.Kind.PLAIN, a, staff, d1);
        var pendingReview = closure.refunds.pendingRequest(a, staff, d1).order();
        var approved = closure.refunds.pendingRequest(a, staff, d1);
        closure.refunds.approve(approved, staff, approved.paid().toPlainString());     // APPROVED, not yet recorded
        var voided = closure.refunds.collected(a, staff, d1);
        closure.refunds.voided(staff, voided.id());                                    // Delivered, collection voided
        var failed = closure.outcomes.failedOrder(DispatchTestApi.Kind.PLAIN, a, staff, d1);
        var orders = List.of(uncollected, pendingReview, approved.order(), voided, failed);

        for (int i = 0; i < 3; i++) {
            UUID id = UUID.randomUUID();
            assertThat(closure.addressCreate(a, id, i == 0).statusCode()).as("saved address").isEqualTo(201);
        }
        var products = List.of(checkout.product("21.00"), checkout.product("34.00"));
        closure.carts.seedLines(a, products);
        var lines = products.stream().map(product -> PublicCartQuoteIT.line(product, 1)).toList();
        assertThat(addressChanges(k.id())).as("address change rows exist").isPositive();

        int open = 0;
        for (var order : orders) {
            assertThat(specOpen(order.id())).as("OpenOrderWork.isOpen of %s", order.tracking()).isTrue();
            open++;
        }
        closure.requested(k);
        view(closure.progress(a), CLOSING, open);

        var control = waitingControl();                                                // completes in the first pass
        var fingerprint = closure.fingerprint(k.id());
        var evidence = closure.retainedEvidence(k.id());
        long changes = addressChanges(k.id());
        long sessions = closure.activeSessions(k.id());
        assertThat(sessions).isEqualTo(2);

        for (int pass = 1; pass <= 3; pass++) {
            closure.runClosurePass();
            assertThat(closure.closureState(k.id()).accountState()).as("pass %d", pass).isEqualTo(CLOSING);
            assertThat(closure.fingerprint(k.id())).as("pass %d: nothing changed", pass).isEqualTo(fingerprint);
            assertThat(closure.retainedEvidence(k.id())).isEqualTo(evidence);
            assertThat(addressChanges(k.id())).isEqualTo(changes);
            assertThat(closure.activeSessions(k.id())).isEqualTo(sessions);
            assertThat(closure.completionAudits(k.id())).isZero();
            if (pass == 1) assertCompleted(control);                                   // the pass did run
        }

        for (var actor : List.of(a, second.actor())) {
            assertThat(api.send("GET", "/api/user/me/profile", actor, null).statusCode()).isEqualTo(200);
            assertThat(closure.addresses(actor)).hasSize(3);
            assertThat(closure.carts.get(actor).statusCode()).isEqualTo(200);
            assertThat(checkout.history(actor, "").statusCode()).isEqualTo(200);
            view(closure.progress(actor), CLOSING, open);
            assertError(closure.editName(actor), 409, CLOSING_CODE);
            assertError(closure.addressCreate(actor, UUID.randomUUID(), false), 409, CLOSING_CODE);
            assertError(closure.carts.put(actor, products.getFirst(), 4), 409, CLOSING_CODE);
            assertError(closure.checkoutTyped(actor, lines), 409, CLOSING_CODE);
        }
        assertThat(closure.fingerprint(k.id())).as("the refused writes changed nothing").isEqualTo(fingerprint);
    }

    // ---- b: notification states never block completion ----

    // IT-47-04 b
    @Test
    @DisplayName("IT-47-04 b a FAILED SMS delivery does not block completion; the rows stay and the Ticket 52 list still shows it")
    void aFailedDeliveryDoesNotBlock() throws Exception {
        var done = completesWith("FAILED", "REJECTED", false);
        assertThat(notifications.listed(closure.moderator, done.tracking())).as("still in the failed list").isTrue();
        assertThat(message(done.messages(), "ORDER_PLACED", "SMS")).containsEntry("status", "FAILED")
                .containsEntry("reason", "REFUSED").containsEntry("followedUp", null);
    }

    // IT-47-04 b (follow-up variant)
    @Test
    @DisplayName("IT-47-04 b the same with the Ticket 52 follow-up recorded: completed, the follow-up is retained")
    void aFollowedUpDeliveryDoesNotBlock() throws Exception {
        var done = completesWith("FAILED", "REJECTED", true);
        assertThat(notifications.listed(closure.moderator, done.tracking())).as("a followed-up failure leaves the open list")
                .isFalse();
        assertThat(message(done.messages(), "ORDER_PLACED", "SMS")).containsEntry("status", "FAILED")
                .satisfies(item -> assertThat(item.get("followedUp")).isNotNull());
    }

    // IT-47-04 b
    @Test
    @DisplayName("IT-47-04 b a PENDING (retrying) delivery does not block completion and is retained untouched")
    void aPendingDeliveryDoesNotBlock() throws Exception {
        var done = completesWith("PENDING", "PROVIDER_UNAVAILABLE", false);
        assertThat(message(done.messages(), "ORDER_PLACED", "SMS")).containsEntry("status", "PENDING");
        assertThat(notifications.listed(closure.moderator, done.tracking())).isFalse();
    }

    // IT-47-04 b
    @Test
    @DisplayName("IT-47-04 b an uncertain (UNKNOWN) delivery does not block completion and is still listed as UNCERTAIN")
    void anUnknownDeliveryDoesNotBlock() throws Exception {
        var done = completesWith("UNKNOWN", "PROVIDER_UNKNOWN", false);
        assertThat(message(done.messages(), "ORDER_PLACED", "SMS")).containsEntry("status", "UNCERTAIN");
        assertThat(notifications.listed(closure.moderator, done.tracking())).isTrue();
    }

    private record Completed(String tracking, java.util.Map<String, Object> messages) {}

    /**
     * K's only Order is a Delivered, collected one with a rejected refund request; after its last event is sent the
     * SMS delivery of {@code ORDER_PLACED} is set to {@code state}/{@code outcome} (guarded SQL on a {@code SENT} row).
     * The request is accepted while the request is open (count 1), the request is rejected (count 0) and one pass
     * completes K; a second account (control) completes in the same pass. The Order evidence, delivery rows included, is
     * byte-equal before and after.
     */
    private Completed completesWith(String state, String outcome, boolean followUp) throws Exception {
        var k = closure.customer();
        var pending = closure.refunds.pendingRequest(k.actor(), closure.moderator, closure.d1);
        String tracking = pending.order().tracking();
        closure.requested(k);
        view(closure.progress(k.actor()), CLOSING, 1);
        closure.rejectRefund(pending);                                                 // the last open item resolves
        notifications.drain();                                                         // every delivery is SENT
        var seeded = notifications.seedOutcome(tracking, "ORDER_PLACED", "SMS", state, outcome);
        assertThat(seeded.state()).isEqualTo(state);
        if (followUp) {
            var body = notifications.followUp(closure.moderator, pending.order().id(), triples("ORDER_PLACED/SMS"));
            assertThat(message(body, "ORDER_PLACED", "SMS").get("followedUp")).isNotNull();
        }
        var control = waitingControl();
        var evidence = closure.retainedEvidence(k.id());
        view(closure.progress(k.actor()), CLOSING, 0);

        closure.runClosurePass();

        assertThat(closure.closureState(k.id()).accountState()).isEqualTo(CLOSED);
        closure.assertRemoved(k.id());
        assertThat(closure.completionAudits(k.id())).isOne();
        assertThat(closure.retainedEvidence(k.id())).as("the delivery rows are retained").isEqualTo(evidence);
        assertThat(notifications.delivery(tracking, "ORDER_PLACED", "SMS").state()).isEqualTo(state);
        assertCompleted(control);
        var messages = NotificationTestApi.messagesBody(
                notifications.messagesResponse(closure.moderator, notifications.orderId(tracking)));
        return new Completed(tracking, messages);
    }

    // ---- c and d: the Ticket 11 and Ticket 12 services refuse a CLOSED User ----

    // IT-47-04 c
    @Test
    @DisplayName("IT-47-04 c ProfileService.update for a CLOSED User is refused with AccountClosingException and changes no row")
    void theProfileServiceRefusesAClosedUser() throws Exception {
        var f = closure.historyFixture();
        var shown = closure.profile(f.k());
        var email = (String) shown.get("email");
        var mobile = (String) shown.get("mobile");
        long version = ((Number) shown.get("version")).longValue();
        var service = api.application().bean(ProfileService.class);
        var control = closure.customer();
        var controlShown = closure.profile(control.actor());

        closure.closedView(closure.request(f.k(), f.s1().password()), f.id());
        closure.assertRemoved(f.id());
        var before = closure.fingerprint(f.id());

        assertThatThrownBy(() -> service.update(f.id(), UUID.randomUUID(),
                new ProfileEdit("Synthetic Service Name", email, mobile, null, version, null)))
                .isInstanceOf(AccountClosingException.class);
        assertThatThrownBy(() -> service.update(f.id(), UUID.randomUUID(),
                new ProfileEdit(null, null, null, null, version + 1, null)))
                .as("whatever the edit holds, the state decides first").isInstanceOf(AccountClosingException.class);

        assertThat(closure.fingerprint(f.id())).as("no row changed").isEqualTo(before);
        closure.assertRemoved(f.id());
        // Positive control: the same service accepts an ACTIVE User's edit.
        var accepted = service.update(control.id(), UUID.randomUUID(), new ProfileEdit("Synthetic Control Name",
                (String) controlShown.get("email"), (String) controlShown.get("mobile"), null,
                ((Number) controlShown.get("version")).longValue(), null));
        assertThat(accepted).isNotNull();
    }

    // IT-47-04 d
    @Test
    @DisplayName("IT-47-04 d AddressBookService create, update and delete for a CLOSED User are refused; saved addresses and change rows stay 0 and 0")
    void theAddressServiceRefusesAClosedUser() throws Exception {
        var f = closure.historyFixture();
        assertThat(addressRows(f.id())).isEqualTo(3);
        assertThat(addressChanges(f.id())).isPositive();
        var control = closure.customer();
        var service = api.application().bean(AddressBookService.class);

        closure.closedView(closure.request(f.k(), f.s1().password()), f.id());
        assertThat(addressRows(f.id())).isZero();
        assertThat(addressChanges(f.id())).isZero();
        var before = closure.fingerprint(f.id());

        var address = CheckoutApi.address();
        var fields = new AddressFields("Service label", (String) address.get("recipientName"),
                (String) address.get("mobile"), (String) address.get("addressLine"), (String) address.get("city"));
        assertThatThrownBy(() -> service.create(f.id(), UUID.randomUUID(), fields, true))
                .isInstanceOf(AccountClosingException.class);
        assertThatThrownBy(() -> service.update(f.id(), f.addressIds().getFirst(), fields, true, 0L))
                .isInstanceOf(AccountClosingException.class);
        assertThatThrownBy(() -> service.delete(f.id(), f.addressIds().getFirst(), 0L))
                .isInstanceOf(AccountClosingException.class);

        assertThat(addressRows(f.id())).as("saved_addresses").isZero();
        assertThat(addressChanges(f.id())).as("saved_address_changes").isZero();
        assertThat(closure.fingerprint(f.id())).as("nothing written").isEqualTo(before);
        // Positive control: the same service accepts an ACTIVE User's create.
        assertThat(service.create(control.id(), UUID.randomUUID(), fields, true).created()).isTrue();
    }

    // ---- e: Ticket 46 R1 still holds for a waiting account ----

    // IT-47-04 e
    @Test
    @DisplayName("IT-47-04 e a waiting account still refuses a pre-request token's writes, a saved-cart merge and a placement with 409 ACCOUNT_CLOSING; reads are 200")
    void theTicket46GuardsHoldForAWaitingAccount() throws Exception {
        var f = closure.closingFixture();
        closure.requested(f.s1());
        var again = closure.signIn(f.s1().account());                                  // the sign-in that would merge a cart
        var control = waitingControl();
        closure.runClosurePass();                                                      // K still has two open Orders
        assertCompleted(control);
        assertThat(closure.closureState(f.id()).accountState()).isEqualTo(CLOSING);
        var before = closure.fingerprint(f.id());

        for (var actor : List.of(f.s2().actor(), again.actor())) {                     // S2 predates the request
            assertError(closure.cartMerge(actor, f.cartProducts().getFirst()), 409, CLOSING_CODE);
            assertError(closure.checkoutTyped(actor, f.cartLines()), 409, CLOSING_CODE);
            assertError(closure.checkoutSaved(actor, f.cartLines(), f.addressIds().getFirst()), 409, CLOSING_CODE);
            assertError(closure.editName(actor), 409, CLOSING_CODE);
            assertThat(api.send("GET", "/api/user/me/profile", actor, null).statusCode()).isEqualTo(200);
            assertThat(api.send("GET", "/api/user/me/addresses", actor, null).statusCode()).isEqualTo(200);
            assertThat(closure.carts.get(actor).statusCode()).isEqualTo(200);
            assertThat(checkout.history(actor, "").statusCode()).isEqualTo(200);
            view(closure.progress(actor), CLOSING, 2);
        }
        assertThat(closure.fingerprint(f.id())).as("nothing written").isEqualTo(before);
    }

    // ---- f: an EMAIL delivery whose recipient disappears ----

    // IT-47-04 f
    @Test
    @DisplayName("IT-47-04 f an EMAIL delivery retrying when the email is removed ends FAILED/NO_RECIPIENT, reads NO_CONTACT and K stays CLOSED")
    void aRetryingEmailEndsWithoutARecipient() throws Exception {
        var k = closure.customer();
        var pending = closure.refunds.pendingRequest(k.actor(), closure.moderator, closure.d1);
        String tracking = pending.order().tracking();
        notifications.drain();                                                         // the earlier events are sent
        closure.requested(k);
        view(closure.progress(k.actor()), CLOSING, 1);

        ControlledNotificationProviders.script("EMAIL", UNAVAILABLE);
        closure.rejectRefund(pending);                                                 // K's last resolving event
        Instant start = t0();
        notifications.runOnce(start);
        var email = notifications.delivery(tracking, "REFUND_REJECTED", "EMAIL");
        assertThat(email.state()).as("backing off").isEqualTo("PENDING");
        assertThat(email.attempts()).isOne();
        assertThat(notifications.delivery(tracking, "REFUND_REJECTED", "SMS").state()).isEqualTo("SENT");
        var control = waitingControl();

        closure.runClosurePass();                                                      // the email is nulled here

        assertThat(closure.closureState(k.id()).accountState()).isEqualTo(CLOSED);
        assertThat(closure.removedData(k.id()).email()).isNull();
        assertCompleted(control);
        notifications.runOnce(start.plus(notifications.backoff(1)));                   // the next notification pass

        var ended = notifications.delivery(tracking, "REFUND_REJECTED", "EMAIL");
        assertThat(ended.state()).isEqualTo("FAILED");
        assertThat(ended.outcome()).isEqualTo("NO_RECIPIENT");
        assertThat(ControlledNotificationProviders.calls(email.dedupeKey())).as("no call without a recipient")
                .hasSize(1);
        assertThat(closure.closureState(k.id()).accountState()).as("K stays closed").isEqualTo(CLOSED);
        var body = NotificationTestApi.messagesBody(
                notifications.messagesResponse(closure.moderator, notifications.orderId(tracking)));
        assertThat(message(body, "REFUND_REJECTED", "EMAIL")).containsEntry("status", "FAILED")
                .containsEntry("reason", "NO_CONTACT");
        assertThat(notifications.listed(closure.moderator, tracking)).isTrue();
    }

    // ---- g: a closing account that is no longer a Customer ----

    // IT-47-04 g
    @Test
    @DisplayName("IT-47-04 g a closing account whose role changed is skipped with all data kept and no audit row; a waiting Customer completes in the same pass")
    void aNonCustomerClosingAccountIsSkipped() throws Exception {
        var odd = closure.customer();
        var pending = closure.refunds.pendingRequest(odd.actor(), closure.moderator, closure.d1);
        closure.requested(odd);
        assertThat(api.database().update("UPDATE user_roles SET role = 'MODERATOR' WHERE user_id = ?", odd.id()))
                .isOne();
        closure.resolveRefund(pending);                                                // the count is 0 now
        var control = waitingControl();
        var state = closure.closureState(odd.id());
        var before = closure.fingerprint(odd.id());
        var removed = closure.removedData(odd.id());
        long audits = closure.auditTotal(odd.id());
        assertThat(removed.mobile()).isNotNull();

        closure.runClosurePass();

        assertCompleted(control);                                                      // the pass ran
        assertThat(closure.closureState(odd.id())).as("skipped: still closing").isEqualTo(state);
        assertThat(closure.closureState(odd.id()).accountState()).isEqualTo(CLOSING);
        assertThat(closure.removedData(odd.id())).as("all data kept").isEqualTo(removed);
        assertThat(closure.fingerprint(odd.id())).isEqualTo(before);
        assertThat(closure.auditTotal(odd.id())).as("no audit row").isEqualTo(audits);
        assertThat(closure.completionAudits(odd.id())).isZero();
        assertThat(closure.activeSessions(odd.id())).isEqualTo(1);
        closure.runClosurePass();
        assertThat(closure.closureState(odd.id())).as("a second pass skips it again").isEqualTo(state);
    }

    // ---- helpers ----

    /** A Customer whose last open item is resolved while closing: it waits for exactly one pass. */
    private AccountClosureTestApi.Session waitingControl() throws Exception {
        var control = closure.customer();
        var pending = closure.refunds.pendingRequest(control.actor(), closure.moderator, closure.d1);
        assertThat(closure.requested(control)).containsEntry("openItems", 1);
        closure.resolveRefund(pending);
        assertThat(closure.closureState(control.id()).accountState()).isEqualTo(CLOSING);
        return control;
    }

    /** The positive control: the account completed with its data removed and exactly one audit row. */
    private void assertCompleted(AccountClosureTestApi.Session control) throws SQLException {
        assertThat(closure.closureState(control.id()).accountState()).as("the control account completed")
                .isEqualTo(CLOSED);
        closure.assertRemoved(control.id());
        assertThat(closure.completionAudits(control.id())).isOne();
    }

    private long addressRows(UUID userId) throws SQLException {
        return api.database().single("SELECT count(*) FROM saved_addresses WHERE user_id = ?", Long.class, userId);
    }

    private long addressChanges(UUID userId) throws SQLException {
        return api.database().single("SELECT count(*) FROM saved_address_changes WHERE user_id = ?", Long.class,
                userId);
    }

    /** {@link OpenOrderWork#isOpen} applied to the Order's stored status, active collection and open refund request. */
    private boolean specOpen(String orderId) throws SQLException {
        String status = api.database().single("SELECT status FROM orders WHERE id = ?::uuid", String.class, orderId);
        boolean active = api.database().single("SELECT count(*) FROM cod_collections WHERE order_id = ?::uuid "
                + "AND voided_at IS NULL", Long.class, orderId) > 0;
        var states = new ArrayList<>(api.database().query("SELECT state FROM refund_requests WHERE order_id = ?::uuid "
                + "AND state IN ('PENDING_REVIEW', 'APPROVED')", row -> row.getString(1), orderId));
        return OpenOrderWork.isOpen(status, active, states.isEmpty() ? null : states.getFirst());
    }
}
