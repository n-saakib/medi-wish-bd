package bd.mediwish.catalog;

import bd.mediwish.order.OpenOrderWork;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.math.BigDecimal;
import java.sql.SQLException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.AccountClosureTestApi.ACTIVE;
import static bd.mediwish.catalog.AccountClosureTestApi.CLOSING;
import static bd.mediwish.catalog.AccountClosureTestApi.password;
import static bd.mediwish.catalog.AccountClosureTestApi.requestedAt;
import static bd.mediwish.catalog.AccountClosureTestApi.view;
import static bd.mediwish.catalog.AccountClosureTestApi.withoutAudit;
import static bd.mediwish.catalog.CancellationRequestTestApi.CUSTOMER_REQUEST;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.DELIVERED;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 46 IT-46-01 (contract), IT-46-02 (regression) and IT-46-08 (progress classification) on real PostgreSQL,
 * for {@code POST} and {@code GET /api/user/me/closure}. IT-46-01 owns the request and progress contract: the exact
 * three-key view, one request time equal in E1, E2 and the stored column at microsecond precision, the check order of
 * the body and the password, the counted wrong password and the repeat. IT-46-02 owns the restriction matrix and the
 * allowed work of a closing account (profile, address, cart and checkout refused with {@code ACCOUNT_CLOSING}; reads,
 * replay, cancel, refund request, sign-in, refresh and sign-out kept; ordinary rules unchanged against an ACTIVE
 * control; staff work unchanged; guest Orders independent; Admin profile read shows no closure key). IT-46-08 builds one
 * Order per cell of the open-work table through the real flows and compares {@code openItems} with
 * {@code OpenOrderWork.isOpen}. Fresh users each time: a request cannot be undone, and no test resets an account that
 * the route closed. Cross tags: @cross-11-46, @cross-12-46, @cross-13-46, @cross-24-46, @cross-25-46, @cross-30-46,
 * @cross-33-46, @cross-34-46, @cross-35-46, @cross-36-46, @cross-38-46, @cross-43-46, @cross-44-46, @cross-45-46,
 * @cross-07-46, @cross-41-46, @cross-42-46.
 */
@Tag("integration")
@DisplayName("Ticket 46 account closure request (IT-46-01, IT-46-02, IT-46-08; @cross-11-46)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AccountClosureIT {
    private static final String WRONG = "Wrong-password-1";
    private static final String STALE = "STALE_UPDATE";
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

    // ======================================================================================================
    // IT-46-01 contract
    // ======================================================================================================

    // IT-46-01 a
    @Test
    @Tag("contract")
    @DisplayName("IT-46-01 a progress while ACTIVE shows the open count, exactly three keys, null time and writes nothing")
    void progressWhileActiveCountsOpenWorkAndWritesNothing() throws Exception {
        var f = closure.closingFixture();
        var before = closure.fingerprint(f.id());

        var shown = view(closure.progress(f.k()), ACTIVE, 2);
        assertThat(shown.get("requestedAt")).isNull();
        assertThat(shown.keySet()).containsExactlyInAnyOrder("state", "requestedAt", "openItems");
        assertThat(closure.closureState(f.id())).isEqualTo(new AccountClosureTestApi.ClosureState(ACTIVE, null));
        assertThat(closure.fingerprint(f.id())).as("a read writes nothing").isEqualTo(before);

        // A closing account set by SQL has no request time: the view shows null, never an invented time.
        var sql = closure.customer();
        closure.closeBySql(sql.id());
        var legacy = view(closure.progress(sql.actor()), CLOSING, 0);
        assertThat(legacy.get("requestedAt")).isNull();
        assertThat(closure.storedRequestTime(sql.id())).isNull();
    }

    // IT-46-01 b
    @Test
    @Tag("contract")
    @DisplayName("IT-46-01 b the request answers 200 with one time equal in E1, E2 and the column; nothing else changes")
    void theRequestAnswersOnceWithOneTimeAndChangesNothingElse() throws Exception {
        var f = closure.closingFixture();
        var before = closure.fingerprint(f.id());
        long outbox = closure.outbox(f.id());
        long sessions = closure.activeSessions(f.id());

        Instant lower = AccountClosureTestApi.micros(Instant.now());
        var response = closure.request(f.k(), f.s1().password());
        Instant upper = Instant.now();
        var shown = view(response, CLOSING, 2);
        String raw = AccountClosureTestApi.rawRequestedAt(shown);
        AccountClosureTestApi.assertMicrosecondPrecision(raw);                       // E1 is truncated by production
        Instant at = requestedAt(shown);                                              // parsed as sent, not truncated
        assertThat(at).isBetween(lower, upper);
        assertThat(closure.closureState(f.id())).isEqualTo(new AccountClosureTestApi.ClosureState(CLOSING, at));

        var read = view(closure.progress(f.k()), CLOSING, 2);
        assertThat(AccountClosureTestApi.rawRequestedAt(read)).as("E2 equals E1, as sent").isEqualTo(raw);
        assertThat(AccountClosureTestApi.rawRequestedAt(view(closure.progress(f.s2().actor()), CLOSING, 2)))
                .as("E2 from S2, as sent").isEqualTo(raw);

        assertThat(closure.fingerprint(f.id())).as("R1: only account_state and closure_requested_at moved")
                .isEqualTo(before);
        assertThat(closure.auditTotal(f.id())).as("no audit row on success").isZero();
        assertThat(closure.outbox(f.id())).as("no outbox row").isEqualTo(outbox);
        assertThat(closure.activeSessions(f.id())).as("no session revoked").isEqualTo(sessions);
        assertThat(closure.attempts(f.id())).as("the attempt window is cleared").isZero();
        assertThat(closure.storedRequestTime(f.id())).isEqualTo(at);
    }

    // IT-46-01 c
    @Test
    @Tag("contract")
    @DisplayName("IT-46-01 c a Customer with no Orders gets openItems 0 and (Ticket 47) is closed at once")
    void aCustomerWithNoOrdersIsClosedAtOnce() throws Exception {
        // Ticket 47 (46 A5/OQ6): a request with no open work completes in the same call, so the 46 outcome (closing,
        // profile and address kept) no longer exists for a zero count; the zero count is now answered CLOSED.
        var k = closure.customer();
        assertThat(closure.addressCreate(k.actor(), UUID.randomUUID(), true).statusCode()).isEqualTo(201);

        closure.closedView(closure.request(k.actor(), k.password()), k.id());

        assertThat(closure.closedState(k.id()).accountState()).isEqualTo(AccountClosureTestApi.CLOSED);
        closure.assertRemoved(k.id());
        assertError(closure.progress(k.actor()), 401, "AUTHENTICATION_REQUIRED");
        assertThat(closure.orderCount(k.id())).isZero();
    }

    // IT-46-01 d
    @Test
    @Tag("contract")
    @DisplayName("IT-46-01 d progress from the second session is identical and reads write nothing")
    void progressFromAnotherSessionIsIdenticalAndWritesNothing() throws Exception {
        var f = closure.closingFixture();
        closure.requested(f.s1());
        var before = closure.fingerprint(f.id());

        var first = json(closure.progress(f.s1().actor()));
        var second = json(closure.progress(f.s2().actor()));
        var again = json(closure.progress(f.s1().actor()));
        assertThat(second).isEqualTo(first);
        assertThat(again).isEqualTo(first);
        assertThat(closure.fingerprint(f.id())).isEqualTo(before);
        assertThat(closure.attempts(f.id())).isZero();
    }

    // IT-46-01 e
    @Test
    @Tag("contract")
    @DisplayName("IT-46-01 e a wrong password is 400 CURRENT_PASSWORD_INVALID, counted and audited once; the right one then clears it")
    void aWrongPasswordIsCountedAndAuditedOnceAndTheRightOneClearsIt() throws Exception {
        var f = closure.closingFixture();
        var before = withoutAudit(closure.fingerprint(f.id()));

        assertError(closure.request(f.k(), WRONG), 400, "CURRENT_PASSWORD_INVALID");
        assertThat(closure.closureState(f.id())).isEqualTo(new AccountClosureTestApi.ClosureState(ACTIVE, null));
        assertThat(closure.audits(f.id(), "CURRENT_PASSWORD_FAILED")).isOne();
        assertThat(closure.auditTotal(f.id())).isOne();
        assertThat(closure.attempts(f.id())).isOne();
        assertThat(withoutAudit(closure.fingerprint(f.id()))).as("state unchanged").isEqualTo(before);

        view(closure.request(f.k(), f.s1().password()), CLOSING, 2);
        assertThat(closure.attempts(f.id())).as("success clears the window").isZero();
        assertThat(closure.audits(f.id(), "CURRENT_PASSWORD_FAILED")).as("the earlier failure stays audited").isOne();
    }

    // IT-46-01 f
    @Test
    @Tag("contract")
    @DisplayName("IT-46-01 f a repeat is 409 ACCOUNT_CLOSING, also with a wrong password; time, counter and audit unchanged")
    void aRepeatIsRefusedWithoutCheckingOrCountingThePassword() throws Exception {
        var f = closure.closingFixture();
        closure.requested(f.s1());
        Instant at = closure.storedRequestTime(f.id());
        var before = closure.fingerprint(f.id());

        assertError(closure.request(f.k(), f.s1().password()), 409, CLOSING_CODE);
        assertError(closure.request(f.k(), WRONG), 409, CLOSING_CODE);
        assertError(closure.request(f.s2().actor(), WRONG), 409, CLOSING_CODE);

        assertThat(closure.storedRequestTime(f.id())).isEqualTo(at);
        assertThat(closure.attempts(f.id())).as("nothing counted").isZero();
        assertThat(closure.auditTotal(f.id())).isZero();
        assertThat(closure.fingerprint(f.id())).isEqualTo(before);
        assertThat(requestedAt(view(closure.progress(f.k()), CLOSING, 2))).as("the first request's time").isEqualTo(at);
    }

    // IT-46-01 g
    @Test
    @Tag("contract")
    @DisplayName("IT-46-01 g bad bodies are 400 INVALID_REQUEST and write nothing; a wrong 128-character password is counted")
    void badBodiesAreInvalidRequestAndWriteNothing() throws Exception {
        var f = closure.closingFixture();
        String correct = f.s1().password();
        var bodies = new ArrayList<Object>();
        bodies.add("{}");
        bodies.add(AccountClosureTestApi.body(null));
        bodies.add(AccountClosureTestApi.body(7));
        bodies.add(AccountClosureTestApi.body(true));
        bodies.add(AccountClosureTestApi.body(""));
        bodies.add(AccountClosureTestApi.body(password(129)));
        bodies.add(AccountClosureTestApi.body(password(1024)));
        for (String extra : List.of("state", "userId", "accountState", "requestedAt")) {
            var withExtra = new LinkedHashMap<String, Object>(AccountClosureTestApi.body(correct));
            withExtra.put(extra, "x");
            bodies.add(withExtra);
        }
        bodies.add("[]");
        bodies.add("\"x\"");
        bodies.add("null");
        var before = closure.fingerprint(f.id());
        for (Object body : bodies) {
            assertError(closure.send(f.k(), body), 400, "INVALID_REQUEST");
        }
        assertThat(closure.closureState(f.id())).isEqualTo(new AccountClosureTestApi.ClosureState(ACTIVE, null));
        assertThat(closure.attempts(f.id())).as("a bad body is not counted").isZero();
        assertThat(closure.fingerprint(f.id())).isEqualTo(before);

        // The 128-character limit is inclusive: a wrong password of that length is a counted wrong password.
        assertError(closure.request(f.k(), password(128)), 400, "CURRENT_PASSWORD_INVALID");
        assertThat(closure.attempts(f.id())).isOne();
        assertThat(closure.audits(f.id(), "CURRENT_PASSWORD_FAILED")).isOne();
    }

    // IT-46-01 h
    @Test
    @Tag("contract")
    @DisplayName("IT-46-01 h a whitespace-only password is 400 CURRENT_PASSWORD_INVALID, counted and audited once")
    void aWhitespaceOnlyPasswordIsAWrongPassword() throws Exception {
        var f = closure.closingFixture();

        assertError(closure.request(f.k(), "   "), 400, "CURRENT_PASSWORD_INVALID");

        assertThat(closure.closureState(f.id())).isEqualTo(new AccountClosureTestApi.ClosureState(ACTIVE, null));
        assertThat(closure.attempts(f.id())).isOne();
        assertThat(closure.audits(f.id(), "CURRENT_PASSWORD_FAILED")).isOne();
    }

    // ======================================================================================================
    // IT-46-02 regression: restrictions and allowed work
    // ======================================================================================================

    /** The extended fixture (openItems 4) after a real request from S1. */
    private AccountClosureTestApi.Fixture requestedFixture() throws Exception {
        var f = closure.closingFixture(true);
        view(closure.request(f.k(), f.s1().password()), CLOSING, 4);
        return f;
    }

    // IT-46-02 a
    @Test
    @Tag("regression")
    @DisplayName("IT-46-02 a profile name and mobile edits are 409 ACCOUNT_CLOSING with the row and counter unchanged")
    void profileEditsAreRefused() throws Exception {
        var f = requestedFixture();
        var before = closure.fingerprint(f.id());
        int attempts = closure.attempts(f.id());

        assertError(closure.editName(f.k()), 409, CLOSING_CODE);
        assertError(closure.editMobile(f.s1()), 409, CLOSING_CODE);

        assertThat(closure.fingerprint(f.id())).as("row and version unchanged").isEqualTo(before);
        assertThat(closure.attempts(f.id())).isEqualTo(attempts);
    }

    // IT-46-02 b
    @Test
    @Tag("regression")
    @DisplayName("IT-46-02 b address create, edit, delete and make-default are 409 ACCOUNT_CLOSING")
    void addressChangesAreRefused() throws Exception {
        var f = requestedFixture();
        var before = closure.fingerprint(f.id());
        var saved = closure.addresses(f.k());
        var current = saved.stream().filter(item -> Boolean.TRUE.equals(item.get("isDefault"))).findFirst().orElseThrow();
        var other = saved.stream().filter(item -> Boolean.FALSE.equals(item.get("isDefault"))).findFirst().orElseThrow();

        assertError(closure.addressCreate(f.k(), UUID.randomUUID(), false), 409, CLOSING_CODE);
        assertError(closure.addressEdit(f.k(), current, true), 409, CLOSING_CODE);
        assertError(closure.addressEdit(f.k(), other, true), 409, CLOSING_CODE);          // make-default
        assertError(closure.addressDelete(f.k(), other), 409, CLOSING_CODE);

        assertThat(closure.fingerprint(f.id())).isEqualTo(before);
    }

    // IT-46-02 c
    @Test
    @Tag("regression")
    @DisplayName("IT-46-02 c cart set quantity, remove, merge and seen-prices are 409 ACCOUNT_CLOSING")
    void cartChangesAreRefused() throws Exception {
        var f = requestedFixture();
        var before = closure.fingerprint(f.id());
        String saved = f.cartProducts().getFirst();
        String other = checkout.product("19.00");

        assertError(closure.carts.put(f.k(), saved, 3), 409, CLOSING_CODE);
        assertError(closure.carts.delete(f.k(), saved), 409, CLOSING_CODE);
        assertError(closure.cartMerge(f.k(), other), 409, CLOSING_CODE);
        assertError(closure.carts.seen(f.k()), 409, CLOSING_CODE);

        assertThat(closure.fingerprint(f.id())).isEqualTo(before);
        assertThat(AccountCartApi.lineIds(AccountCartApi.cart(closure.carts.get(f.k()))))
                .containsExactlyInAnyOrderElementsOf(f.cartProducts());
    }

    // IT-46-02 d
    @Test
    @Tag("regression")
    @DisplayName("IT-46-02 d checkout with a new placement id is 409 ACCOUNT_CLOSING, no Order is created and the cart is kept")
    void newCheckoutsAreRefused() throws Exception {
        var f = requestedFixture();
        var before = closure.fingerprint(f.id());
        var global = checkout.fingerprint();
        var lines = f.cartLines();

        assertError(closure.checkoutTyped(f.k(), lines), 409, CLOSING_CODE);
        assertError(closure.checkoutSaved(f.k(), lines, f.addressIds().getFirst()), 409, CLOSING_CODE);
        assertError(closure.checkoutTyped(f.s2().actor(), lines), 409, CLOSING_CODE);

        assertThat(closure.fingerprint(f.id())).as("no Order, cart kept").isEqualTo(before);
        assertThat(checkout.fingerprint()).isEqualTo(global);
    }

    // IT-46-02 e
    @Test
    @Tag("regression")
    @DisplayName("IT-46-02 e the allowed reads answer 200 with the pre-request bodies, apart from accountState")
    void allowedReadsAreUnchangedApartFromTheState() throws Exception {
        var f = closure.closingFixture(true);
        var before = readsOf(f);
        view(closure.request(f.k(), f.s1().password()), CLOSING, 4);
        var after = readsOf(f);

        assertThat(after.keySet()).isEqualTo(before.keySet());
        for (var name : before.keySet()) {
            assertThat(strip(after.get(name))).as("body of %s", name).isEqualTo(strip(before.get(name)));
        }
        for (String stated : List.of("profile", "addresses", "cart")) {
            assertThat(before.get(stated)).containsEntry("accountState", ACTIVE);
            assertThat(after.get(stated)).as("accountState of %s", stated).containsEntry("accountState", CLOSING);
        }
    }

    /** Every allowed read of K, by name, as parsed bodies; each asserted {@code 200}. */
    private Map<String, Map<String, Object>> readsOf(AccountClosureTestApi.Fixture f) throws Exception {
        var reads = new LinkedHashMap<String, Map<String, Object>>();
        var me = api.send("GET", "/api/user/me", f.k(), null);
        assertThat(me.statusCode()).isEqualTo(200);
        reads.put("me", json(me));
        reads.put("profile", closure.profile(f.k()));
        var addresses = api.send("GET", "/api/user/me/addresses", f.k(), null);
        assertThat(addresses.statusCode()).isEqualTo(200);
        reads.put("addresses", json(addresses));
        reads.put("cart", AccountCartApi.cart(closure.carts.get(f.k())));
        var history = checkout.history(f.k(), "");
        assertThat(history.statusCode()).isEqualTo(200);
        reads.put("history", json(history));
        for (var order : f.orders()) {
            var detail = checkout.detail(f.k(), order.id());
            assertThat(detail.statusCode()).as("detail of %s", order.tracking()).isEqualTo(200);
            reads.put("detail " + order.id(), json(detail));
        }
        var progress = closure.progress(f.k());
        assertThat(progress.statusCode()).isEqualTo(200);
        reads.put("progress keys", Map.<String, Object>of("keys", List.copyOf(json(progress).keySet().stream().sorted().toList())));
        return reads;
    }

    private static Map<String, Object> strip(Map<String, Object> body) {
        var copy = new LinkedHashMap<>(body);
        copy.remove("accountState");
        return copy;
    }

    // IT-46-02 f
    @Test
    @Tag("regression")
    @DisplayName("IT-46-02 f replay, cancel, refund request, refresh, sign-out and sign-in still work; the count follows")
    void existingWorkAndSessionsStillWork() throws Exception {
        var f = closure.closingFixture(true);
        var earlier = checkout.body(UUID.randomUUID(), f.cartLines());
        String tracking = CheckoutApi.trackingNumber(CheckoutApi.placed(checkout.placeAccount(f.k(), earlier), 201,
                false));
        view(closure.request(f.k(), f.s1().password()), CLOSING, 5);

        var replay = CheckoutApi.placed(checkout.placeAccount(f.k(), earlier), 200, false);
        assertThat(CheckoutApi.trackingNumber(replay)).as("same Tracking Number").isEqualTo(tracking);
        assertThat(closure.orderCount(f.id())).as("no second Order").isEqualTo(f.orders().size() + 1L);

        assertThat(closure.cancels.customerCancel(f.k(), f.placed().id()).statusCode()).isEqualTo(200);
        assertThat(closure.cancels.storedStatus(f.placed().id())).isEqualTo(CancellationTestApi.CANCELLED);
        view(closure.progress(f.k()), CLOSING, 4);                                   // placed leaves

        assertThat(closure.refunds.submit(f.k(), f.settled().id(), RefundTestApi.REASON).statusCode()).isEqualTo(200);
        assertThat(closure.refunds.refundRows(f.settled().id())).singleElement()
                .satisfies(row -> assertThat(row.state()).isEqualTo(RefundTestApi.PENDING));
        view(closure.progress(f.k()), CLOSING, 5);                                   // settled joins

        var refreshed = closure.refreshed(f.s2());
        view(closure.progress(refreshed.actor()), CLOSING, 5);
        assertThat(closure.logout(refreshed).statusCode()).isEqualTo(204);
        var again = closure.signIn(f.s1().account());
        view(closure.progress(again.actor()), CLOSING, 5);
        assertThat(closure.closureState(f.id()).accountState()).isEqualTo(CLOSING);
    }

    // IT-46-02 g
    @Test
    @Tag("regression")
    @DisplayName("IT-46-02 g ordinary cancel and refund rules still apply: the same codes as an ACTIVE control, nothing written")
    void ordinaryRulesAreKeptAndGrantNothing() throws Exception {
        var f = closure.closingFixture(true);
        var control = closure.customer();
        var controlOut = closure.outcomes.outOrder(DispatchTestApi.Kind.PLAIN, control.actor(), closure.moderator,
                closure.d1);
        var controlRefundable = closure.refunds.pendingRequest(control.actor(), closure.moderator, closure.d1).order();
        var controlCancelled = closure.review.plain(control.actor());
        assertThat(closure.cancels.customerCancel(control.actor(), controlCancelled.id()).statusCode()).isEqualTo(200);
        var other = closure.customer();
        var otherOrder = closure.review.plain(other.actor());
        view(closure.request(f.k(), f.s1().password()), CLOSING, 4);
        var before = closure.fingerprint(f.id());

        // Each row: the status of an ACTIVE control and of the closing K for the same kind of Order.
        var rows = new LinkedHashMap<String, int[]>();
        rows.put("cancel out", new int[]{
                closure.cancels.customerCancel(control.actor(), controlOut.id()).statusCode(),
                closure.cancels.customerCancel(f.k(), f.out().id()).statusCode()});
        rows.put("cancel delivered", new int[]{
                closure.cancels.customerCancel(control.actor(), controlRefundable.id()).statusCode(),
                closure.cancels.customerCancel(f.k(), f.refundable().id()).statusCode()});
        rows.put("refund on uncollected cancelled", new int[]{
                closure.refunds.submit(control.actor(), controlCancelled.id(), RefundTestApi.REASON).statusCode(),
                closure.refunds.submit(f.k(), f.cancelled().id(), RefundTestApi.REASON).statusCode()});
        rows.put("another Customer's Order", new int[]{
                closure.cancels.customerCancel(control.actor(), otherOrder.id()).statusCode(),
                closure.cancels.customerCancel(f.k(), otherOrder.id()).statusCode()});
        rows.forEach((name, codes) -> assertThat(codes[1]).as("%s: closing equals the ACTIVE control", name)
                .isEqualTo(codes[0]));
        assertThat(rows.get("cancel out")[1]).isEqualTo(409);
        assertThat(rows.get("cancel delivered")[1]).isEqualTo(409);
        assertThat(rows.get("refund on uncollected cancelled")[1]).isEqualTo(409);
        assertThat(rows.get("another Customer's Order")[1]).isEqualTo(404);
        assertError(closure.cancels.customerCancel(f.k(), f.out().id()), 409, STALE);
        assertError(closure.cancels.customerCancel(f.k(), f.refundable().id()), 409, STALE);
        assertError(closure.refunds.submit(f.k(), f.cancelled().id(), RefundTestApi.REASON), 409, STALE);
        assertError(closure.cancels.customerCancel(f.k(), otherOrder.id()), 404, "NOT_FOUND");

        // Paired control: a second refund request on refundable answers 200 unchanged, as for the ACTIVE control.
        int controlSecond = closure.refunds.submit(control.actor(), controlRefundable.id(), RefundTestApi.REASON)
                .statusCode();
        assertThat(controlSecond).isEqualTo(200);
        assertThat(closure.refunds.submit(f.k(), f.refundable().id(), RefundTestApi.REASON).statusCode())
                .isEqualTo(controlSecond);
        assertThat(closure.refunds.refundRows(f.refundable().id())).as("no second request row").hasSize(1);

        assertThat(closure.fingerprint(f.id())).as("nothing written; closure grants nothing").isEqualTo(before);
    }

    // IT-46-02 h
    @Test
    @Tag("regression")
    @DisplayName("IT-46-02 h staff fulfilment, collection, refund and cancellation-request work on K's Orders is unchanged")
    void staffWorkIsUnchanged() throws Exception {
        var f = requestedFixture();
        var staff = closure.moderator;
        var admin = checkout.admin();
        var d1 = closure.d1;
        String id2 = f.placed2().id();

        // M confirms placed2, D1 takes it ready, picked up and Delivered, and M records its COD collection.
        assertThat(checkout.staffConfirm(staff, id2, Map.of("version", closure.review.version(id2))).statusCode())
                .as("confirm").isEqualTo(200);
        stillClosing(f);
        closure.dispatch.markReady(f.placed2(), staff, d1);
        closure.dispatch.pickedUp(d1, id2);
        stillClosing(f);
        assertThat(closure.outcomes.delivered(d1.session(), id2, closure.review.version(id2)).statusCode())
                .as("delivered").isEqualTo(200);
        stillClosing(f);
        closure.collections.recorded(staff, id2, null, null);
        stillClosing(f);
        var collected = closure.refunds.account(f.k(), id2);
        assertThat(collected).containsEntry("status", DELIVERED);
        var collectedPayment = object(collected.get("payment"));
        assertThat(collectedPayment.get("paid")).as("K sees the collection").isNotNull();
        assertThat(collectedPayment.get("refund")).as("no refund request appears by itself").isNull();

        // Ticket 43: M records a cancellation request on out; the Order stays Out For Delivery and K sees it requested.
        closure.requests.requestedOrder(staff, f.out(), CUSTOMER_REQUEST);
        stillClosing(f);
        var requested = closure.refunds.account(f.k(), f.out().id());
        assertThat(requested).containsEntry("status", OUT).containsEntry("cancellation", CancellationTestApi.REQUESTED);

        // Ticket 36: M approves the pending request, A records the refund.
        var payable = closure.collections.payable(f.refundable().id());
        String amount = payable.toPlainString();
        assertThat(object(object(closure.refunds.account(f.k(), f.refundable().id()).get("payment")).get("refund")))
                .as("still the customer's pending request").containsEntry("state", "REQUESTED");
        closure.refunds.approved(staff, f.refundable().id(), amount);
        stillClosing(f);
        assertThat(object(object(closure.refunds.account(f.k(), f.refundable().id()).get("payment")).get("refund")))
                .containsEntry("state", RefundTestApi.APPROVED);
        closure.refunds.recordedRefund(admin, f.refundable().id(), amount, "Synthetic refund note.");
        stillClosing(f);

        var refunded = closure.refunds.account(f.k(), f.refundable().id());
        assertThat(refunded).containsEntry("status", DELIVERED);
        var refundedPayment = object(refunded.get("payment"));
        assertThat(new BigDecimal((String) refundedPayment.get("refunded"))).isEqualByComparingTo(payable);
        var refund = object(refundedPayment.get("refund"));
        assertThat(refund).containsEntry("state", RefundTestApi.REFUNDED);
        assertThat(refund.get("refundedOn")).as("K sees the date the refund was sent").isNotNull();
        assertThat(closure.refunds.refundRows(f.refundable().id())).last()
                .satisfies(row -> assertThat(row.state()).isEqualTo(RefundTestApi.COMPLETED));
        view(closure.progress(f.k()), CLOSING, 2);   // placed and out stay open; placed2 collected, refundable refunded
    }

    private void stillClosing(AccountClosureTestApi.Fixture f) throws Exception {
        assertThat(closure.closureState(f.id()).accountState()).isEqualTo(CLOSING);
        assertThat(closure.closureState(f.id()).closureRequestedAt()).isNotNull();
    }

    // IT-46-02 i
    @Test
    @Tag("regression")
    @DisplayName("IT-46-02 i guest Orders with K's mobile keep their own access, cancel, search and regeneration")
    void guestOrdersAreIndependent() throws Exception {
        var f = requestedFixture();
        var staff = closure.moderator;
        var userRow = AccountClosureTestApi.userRow(closure.fingerprint(f.id()));
        var guest = f.guest();

        String cookie = closure.cancels.open(guest);                                  // 204 plus cookie
        var tracked = checkout.trackedOrder(cookie);
        assertThat(tracked.statusCode()).isEqualTo(200);
        assertOmits(tracked, List.of("closure", CLOSING, "accountState", "openItems"));

        int credential = api.database().single("SELECT guest_credential_version FROM orders WHERE id = ?::uuid",
                Integer.class, guest.id());
        var regenerated = GuestPasswordRegenerationIT.result(checkout.regenerateGuestPassword(staff, guest.id(),
                GuestPasswordRegenerationIT.command(UUID.randomUUID(), credential, List.of("ADDRESS"), "VERIFIED",
                        "Caller confirmed the address.")));
        var lookup = checkout.lookupGuest(guest.tracking(), regenerated.password());
        assertThat(lookup.statusCode()).isEqualTo(204);
        String fresh = CheckoutApi.accessCookie(lookup);
        assertThat(closure.cancels.guestCancel(fresh).statusCode()).as("guest cancel").isEqualTo(200);

        var second = closure.guestOrder(f.mobile());                                  // a new signed-out checkout, 201
        assertOmits(checkout.trackedOrder(closure.cancels.open(second)), List.of("closure", CLOSING, "openItems"));

        // Ticket 44: staff search by K's mobile finds exactly the two guest Orders and none of K's account Orders.
        var search = checkout.staffGuestSearch(staff, Map.of("mobile", f.mobile()));
        assertThat(search.statusCode()).isEqualTo(200);
        var found = items(json(search), "items");
        assertThat(found).extracting(item -> item.get("trackingNumber"))
                .containsExactlyInAnyOrder(guest.tracking(), second.tracking());
        assertThat(found).extracting(item -> item.get("id")).containsExactlyInAnyOrder(guest.id(), second.id());
        for (var order : f.orders()) assertThat(search.body()).doesNotContain(order.tracking());

        assertThat(AccountClosureTestApi.userRow(closure.fingerprint(f.id()))).as("no users row touched")
                .isEqualTo(userRow);
        view(closure.progress(f.k()), CLOSING, 4);                                    // guest Orders never counted
    }

    // IT-46-02 j
    @Test
    @Tag("regression")
    @DisplayName("IT-46-02 j an Admin reading K's profile sees accountState CLOSURE_REQUESTED and no closure key")
    void anAdminSeesTheStateAndNoClosureKeys() throws Exception {
        var f = closure.closingFixture();
        var control = closure.customer();
        var admin = checkout.admin();
        var activeView = api.send("GET", "/api/admin/users/" + control.id() + "/profile", admin, null);
        assertThat(activeView.statusCode()).isEqualTo(200);
        view(closure.request(f.k(), f.s1().password()), CLOSING, 2);

        var shown = api.send("GET", "/api/admin/users/" + f.id() + "/profile", admin, null);
        assertThat(shown.statusCode()).isEqualTo(200);
        var body = json(shown);
        assertThat(body).containsEntry("accountState", CLOSING);
        assertThat(body.keySet()).as("the same keys as for an ACTIVE Customer").isEqualTo(json(activeView).keySet());
        assertOmits(shown, List.of("closure", "requestedAt", "openItems"));
    }

    // ======================================================================================================
    // IT-46-08 classification against real Orders
    // ======================================================================================================

    private record Cell(String name, ManualReviewTestApi.Placed order, boolean open) {}

    // IT-46-08
    @Test
    @Tag("contract")
    @DisplayName("IT-46-08 openItems counts one Order per open cell once and agrees with OpenOrderWork.isOpen "
            + "(@cross-38-46 @cross-41-46 @cross-42-46 @cross-43-46 @cross-35-46 @cross-36-46)")
    void openItemsFollowTheClassificationTable() throws Exception {
        var k = closure.customer();
        var a = k.actor();
        var staff = closure.moderator;
        var admin = checkout.admin();
        var d1 = closure.d1;
        var cells = new ArrayList<Cell>();

        cells.add(new Cell("PLACED", closure.review.plain(a), true));
        cells.add(new Cell("CONFIRMED", closure.dispatch.confirmed(DispatchTestApi.Kind.PLAIN, a, staff), true));
        cells.add(new Cell("READY_FOR_DELIVERY",
                closure.dispatch.readyOrder(DispatchTestApi.Kind.PLAIN, a, staff, d1).order(), true));
        cells.add(new Cell("OUT_FOR_DELIVERY",
                closure.outcomes.outOrder(DispatchTestApi.Kind.PLAIN, a, staff, d1), true));
        var outWithRequest = closure.outcomes.outOrder(DispatchTestApi.Kind.PLAIN, a, staff, d1);
        closure.requests.requestedOrder(staff, outWithRequest, CUSTOMER_REQUEST);
        cells.add(new Cell("OUT_FOR_DELIVERY with a cancellation request", outWithRequest, true));
        cells.add(new Cell("FAILED_DELIVERY",
                closure.outcomes.failedOrder(DispatchTestApi.Kind.PLAIN, a, staff, d1), true));
        cells.add(new Cell("DELIVERED uncollected",
                closure.collections.deliveredOrder(DispatchTestApi.Kind.PLAIN, a, staff, d1), true));

        var voided = closure.refunds.collected(a, staff, d1);
        closure.refunds.voided(staff, voided.id());
        cells.add(new Cell("DELIVERED with a voided collection", voided, true));

        cells.add(new Cell("DELIVERED collected, no request", closure.refunds.collected(a, staff, d1), false));
        cells.add(new Cell("DELIVERED collected, PENDING_REVIEW",
                closure.refunds.pendingRequest(a, staff, d1).order(), true));
        var approved = closure.refunds.pendingRequest(a, staff, d1);
        closure.refunds.approve(approved, staff, approved.paid().toPlainString());
        cells.add(new Cell("DELIVERED collected, APPROVED", approved.order(), true));
        var rejected = closure.refunds.pendingRequest(a, staff, d1);
        closure.refunds.rejected(staff, rejected.id(), RefundTestApi.REJECTION);
        cells.add(new Cell("DELIVERED collected, REJECTED", rejected.order(), false));
        var completed = closure.refunds.pendingRequest(a, staff, d1);
        closure.refunds.approve(completed, staff, completed.paid().toPlainString());
        closure.refunds.recordedRefund(admin, completed.id(), completed.paid().toPlainString(), "Synthetic note.");
        cells.add(new Cell("DELIVERED collected, COMPLETED", completed.order(), false));

        var again = closure.refunds.pendingRequest(a, staff, d1);                    // REJECTED then PENDING_REVIEW
        closure.refunds.rejected(staff, again.id(), RefundTestApi.REJECTION);
        assertThat(closure.refunds.submit(a, again.id(), RefundTestApi.REASON).statusCode()).isEqualTo(200);
        cells.add(new Cell("REJECTED then a new PENDING_REVIEW", again.order(), true));

        var withdrawn = closure.collections.deliveredOrder(DispatchTestApi.Kind.PLAIN, a, staff, d1);
        BigDecimal payable = closure.collections.payable(withdrawn.id());
        closure.collections.recorded(staff, withdrawn.id(), payable.add(new BigDecimal("5.00")), "Synthetic excess note.");   // excess, which needs a note
        closure.refunds.voided(staff, withdrawn.id());
        assertThat(closure.refunds.refundRows(withdrawn.id())).extracting(RefundTestApi.RefundRow::state)
                .contains(RefundTestApi.WITHDRAWN);
        cells.add(new Cell("WITHDRAWN, no active collection", withdrawn, true));

        var cancelled = closure.review.plain(a);
        assertThat(closure.cancels.customerCancel(a, cancelled.id()).statusCode()).isEqualTo(200);
        cells.add(new Cell("CANCELLED", cancelled, false));
        var returned = closure.outcomes.failedOrder(DispatchTestApi.Kind.PLAIN, a, staff, d1);
        assertThat(closure.outcomes.returned(staff, returned.id(), closure.review.version(returned.id()))
                .statusCode()).isEqualTo(200);
        cells.add(new Cell("RETURNED", returned, false));

        // Two open causes (a voided collection and a PENDING_REVIEW request) on one Order: built by SQL.
        var two = closure.refunds.collected(a, staff, d1);
        closure.refunds.voided(staff, two.id());
        insertPendingRequest(two.id());
        cells.add(new Cell("voided collection and PENDING_REVIEW", two, true));

        // Never counted: a guest Order with K's mobile, and another Customer's Order.
        closure.guestOrder(mobileOf(k));
        closure.review.plain(closure.customer().actor());

        int expected = (int) cells.stream().filter(Cell::open).count();
        view(closure.progress(a), ACTIVE, expected);

        // Parity with the executable specification, cell by cell and in total.
        int specified = 0;
        for (var cell : cells) {
            boolean open = specOpen(cell.order().id());
            assertThat(open).as("OpenOrderWork.isOpen for %s", cell.name()).isEqualTo(cell.open());
            if (open) specified++;
        }
        assertThat(specified).isEqualTo(expected);

        // WITHDRAWN is open until an exact collection is recorded again, then not open.
        closure.collections.recorded(staff, withdrawn.id(), null, null);
        assertThat(specOpen(withdrawn.id())).isFalse();
        view(closure.progress(a), ACTIVE, expected - 1);
    }

    // IT-46-08 transitions
    @Test
    @Tag("contract")
    @DisplayName("IT-46-08 cancel, deliver, collect and record refund move the count on the next read")
    void transitionsMoveTheCountOnTheNextRead() throws Exception {
        var k = closure.customer();
        var a = k.actor();
        var staff = closure.moderator;
        var d1 = closure.d1;

        var first = closure.review.plain(a);
        view(closure.progress(a), ACTIVE, 1);
        assertThat(closure.cancels.customerCancel(a, first.id()).statusCode()).isEqualTo(200);
        view(closure.progress(a), ACTIVE, 0);

        var order = closure.review.plain(a);
        view(closure.progress(a), ACTIVE, 1);
        assertThat(checkout.staffConfirm(staff, order.id(), Map.of("version", closure.review.version(order.id())))
                .statusCode()).isEqualTo(200);
        closure.dispatch.markReady(order, staff, d1);
        closure.dispatch.pickedUp(d1, order.id());
        view(closure.progress(a), ACTIVE, 1);
        assertThat(closure.outcomes.delivered(d1.session(), order.id(), closure.review.version(order.id()))
                .statusCode()).isEqualTo(200);
        view(closure.progress(a), ACTIVE, 1);                                         // delivered, money not settled
        closure.collections.recorded(staff, order.id(), null, null);
        view(closure.progress(a), ACTIVE, 0);                                         // collected at the exact total
        assertThat(closure.refunds.submit(a, order.id(), RefundTestApi.REASON).statusCode()).isEqualTo(200);
        view(closure.progress(a), ACTIVE, 1);
        String amount = closure.collections.payable(order.id()).toPlainString();
        closure.refunds.approved(staff, order.id(), amount);
        view(closure.progress(a), ACTIVE, 1);
        closure.refunds.recordedRefund(checkout.admin(), order.id(), amount, "Synthetic note.");
        view(closure.progress(a), ACTIVE, 0);
    }

    private boolean specOpen(String orderId) throws SQLException {
        String status = api.database().single("SELECT status FROM orders WHERE id = ?::uuid", String.class, orderId);
        boolean active = api.database().single("SELECT count(*) FROM cod_collections WHERE order_id = ?::uuid "
                + "AND voided_at IS NULL", Long.class, orderId) > 0;
        var states = api.database().query("SELECT state FROM refund_requests WHERE order_id = ?::uuid "
                + "AND state IN ('PENDING_REVIEW', 'APPROVED')", row -> row.getString(1), orderId);
        return OpenOrderWork.isOpen(status, active, states.isEmpty() ? null : states.getFirst());
    }

    private void insertPendingRequest(String orderId) throws SQLException {
        assertThat(api.database().update("INSERT INTO refund_requests (id, order_id, source, state, requested_amount, "
                + "customer_reason, requested_at, order_version) VALUES (?, ?::uuid, 'CUSTOMER', 'PENDING_REVIEW', "
                + "117.25, 'Synthetic reason', now(), ?)", UUID.randomUUID(), orderId,
                closure.review.version(orderId))).isOne();
    }

    private String mobileOf(AccountClosureTestApi.Session session) throws SQLException {
        return api.database().single("SELECT mobile FROM users WHERE id = ?", String.class, session.id());
    }
}
