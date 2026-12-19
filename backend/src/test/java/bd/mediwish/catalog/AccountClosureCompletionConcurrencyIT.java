package bd.mediwish.catalog;

import bd.mediwish.address.AddressBookService;
import bd.mediwish.address.AddressFields;
import bd.mediwish.closure.ClosureSweep;
import bd.mediwish.health.DisconnectableTcpProxy;
import bd.mediwish.order.OpenOrderWork;
import bd.mediwish.testsupport.TestApplication;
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
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.net.http.HttpResponse;
import java.sql.Connection;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

import static bd.mediwish.catalog.AccountClosureTestApi.ACTIVE;
import static bd.mediwish.catalog.AccountClosureTestApi.CLOSED;
import static bd.mediwish.catalog.AccountClosureTestApi.CLOSING;
import static bd.mediwish.catalog.AccountClosureTestApi.view;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 47 IT-47-05 rows a to h, k, l, m, n and p (@cross-03-47 @cross-11-47 @cross-12-47 @cross-35-47 @cross-36-47
 * @cross-38-47): races, failure isolation and recovery of account completion on real PostgreSQL. Rows i and j (the
 * scheduled trigger, which restarts the application and keeps the changed properties for good) are in
 * {@code AccountClosureCompletionSweepIT}; row o (E1 on a {@code CLOSED} account) is the unit {@code
 * AccountClosureServiceTest}, because {@code AccountClosureService} is package-private. The sweep is off here
 * ({@code TestDatabase}), so every pass is an explicit {@code runClosurePass()}.
 *
 * <p>Style as {@code AccountClosureConcurrencyIT}: orderings that must hold are forced (a gate holding the
 * {@code users} row on its own connection, {@code awaitBlocked}, or sequential calls); genuine races are two calls
 * behind a barrier that assert allowed outcome sets (the implementation plan section 7 and B17), and never a
 * {@code 500} except the injected failures. A waiting account here is a Customer set closing by SQL with nothing open
 * ({@code closeBySql}, no request time, as the 46 fixtures); the sweep may therefore see it as a zero-count candidate.
 * Every test ends with its own waiting accounts completed or intact, so no test leaves a candidate behind for another
 * test's pass. Fresh users in every test.
 *
 * <p>Resolved ambiguities. Row b/d "data half removed" is asserted as: {@code CLOSED} implies {@code assertRemoved}
 * (every C4 effect), waiting implies the pre-pass {@code RemovedData} and session reasons unchanged. Row h's second
 * pass is run on the main application: the proxied application only carries the lost connection, and its own
 * post-failure behavior beyond "rolled back" is not asserted (the pass may end with an exception once its pool cannot
 * reconnect). Row m reads are asserted by their data: a read answered {@code 200} returns either the full pre-pass data
 * or none of it, and an {@code accountState} of {@code CLOSED} comes with empty or null data.
 */
@Tag("integration")
@DisplayName("IT-47-05 account completion races and recovery (@cross-03-47 @cross-11-47 @cross-12-47 @cross-35-47 "
        + "@cross-36-47 @cross-38-47)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@ExtendWith(OutputCaptureExtension.class)
class AccountClosureCompletionConcurrencyIT {
    private static final String CLOSING_CODE = "ACCOUNT_CLOSING";
    private static final String AUTH_REQUIRED = "AUTHENTICATION_REQUIRED";
    private static final String ACCOUNT_CLOSED_REASON = "account-closed";
    private static final Pattern FIXED_LINE = Pattern.compile(".*\"message\":\"closure\\.sweep\\.failed error=[A-Za-z0-9_.$]+\".*");
    private static final Pattern REFRESH_COOKIE = Pattern.compile("MW_REFRESH=([A-Za-z0-9_-]+);");

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private AccountClosureTestApi closure;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(15, ControlledNotificationProviders.class);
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

    // ---- a: two passes ----

    // IT-47-05 a
    @Test
    @Tag("concurrency")
    @DisplayName("IT-47-05 a two passes behind a barrier complete the waiting account once: one audit row, the other pass a no-op")
    void twoPassesCompleteOnce() throws Exception {
        var w = waiting();

        race(() -> pass(), () -> pass());

        assertThat(closure.closedState(w.id()).accountState()).isEqualTo(CLOSED);
        closure.assertRemoved(w.id());
        assertThat(closure.completionAudits(w.id())).as("one completion, one audit row").isOne();
        assertThat(closure.audits(w.id(), "ACCOUNT_CLOSED")).isOne();
        assertThat(closure.sessionReasons(w.id())).hasSize(2).containsOnly(ACCOUNT_CLOSED_REASON);
        var closedAt = closure.storedClosedAt(w.id());

        closure.runClosurePass();
        assertThat(closure.storedClosedAt(w.id())).as("a later pass changes nothing").isEqualTo(closedAt);
        assertThat(closure.completionAudits(w.id())).isOne();
    }

    // ---- b: pass x void ----

    // IT-47-05 b
    @Test
    @Tag("concurrency")
    @DisplayName("IT-47-05 b a pass racing the void of K's only collection: CLOSED then a late correction, or void first and K waits; never half removed")
    void passAndVoidOfTheOnlyCollection() throws Exception {
        var s1 = closure.customer();
        var s2 = closure.signIn(s1.account());
        var order = closure.refunds.collected(s1.actor(), closure.moderator, closure.d1);
        seedData(s1.actor());
        var w = closing(s1, s2);
        long version = closure.review.version(order.id());

        var answers = race(() -> pass(),
                () -> closure.collections.voidCollection(closure.moderator, order.id(), version,
                        CodCollectionTestApi.REASON));

        assertThat(answers.second().statusCode()).as("the void is an Order command: 200 in either order").isEqualTo(200);
        assertThat(closure.collections.activeRows(order.id())).as("the collection is voided").isEmpty();
        assertThat(api.application().bean(OpenOrderWork.class).count(w.id())).as("the Order is open again").isOne();
        String state = closure.closedState(w.id()).accountState();
        if (CLOSED.equals(state)) {
            closure.assertRemoved(w.id());
            assertThat(closure.completionAudits(w.id())).isOne();
            assertThat(closure.sessionReasons(w.id())).containsOnly(ACCOUNT_CLOSED_REASON);
            closure.runClosurePass();
            assertThat(closure.closedState(w.id()).accountState()).as("a late correction never reopens it")
                    .isEqualTo(CLOSED);
            assertThat(closure.completionAudits(w.id())).isOne();
        } else {
            assertThat(state).isEqualTo(CLOSING);
            assertThat(closure.removedData(w.id())).as("void first: nothing removed").isEqualTo(w.data());
            assertThat(closure.sessionReasons(w.id())).isEqualTo(w.reasons());
            assertThat(closure.completionAudits(w.id())).isZero();
            view(closure.progress(s1.actor()), CLOSING, 1);
            closure.runClosurePass();
            assertThat(closure.closedState(w.id()).accountState()).as("count 1 keeps it waiting").isEqualTo(CLOSING);
            // Positive control: recording the collection again resolves the item, and the next pass completes K.
            closure.refunds.record(closure.moderator, order.id(), null, null);
            closure.runClosurePass();
            assertThat(closure.closedState(w.id()).accountState()).isEqualTo(CLOSED);
            closure.assertRemoved(w.id());
            assertThat(closure.completionAudits(w.id())).isOne();
        }
    }

    // ---- c: E1 x refund request, E1 x cancel ----

    // IT-47-05 c refund variant
    @Test
    @Tag("concurrency")
    @DisplayName("IT-47-05 c E1 on a count-0 account racing a refund request on its settled Order stays inside the allowed set (B17)")
    void closureRequestAndRefundRequest() throws Exception {
        var s1 = closure.customer();
        var s2 = closure.signIn(s1.account());
        var settled = closure.refunds.collected(s1.actor(), closure.moderator, closure.d1);
        seedData(s1.actor());

        var answers = race(() -> closure.request(s1.actor(), s1.password()),
                () -> closure.refunds.submit(s2.actor(), settled.id(), RefundTestApi.REASON));

        var e1 = view(answers.first());
        String e1State = (String) e1.get("state");
        int request = answers.second().statusCode();
        long rows = closure.refunds.refundRows(settled.id()).size();
        boolean allowed = (CLOSING.equals(e1State) && request == 200)
                || (CLOSED.equals(e1State) && (request == 401 || request == 200));
        assertThat(allowed).as("E1 %s with request %s is in the allowed set", e1State, request).isTrue();
        assertThat(rows).as("a 200 left its row, a 401 left none").isEqualTo(request == 200 ? 1L : 0L);
        assertThat(closure.completionAudits(s1.id())).as("at most one completion").isLessThanOrEqualTo(1);
        if (CLOSED.equals(e1State)) {
            closure.closedView(answers.first(), s1.id());
            closure.assertRemoved(s1.id());
            assertThat(closure.completionAudits(s1.id())).isOne();
        } else {
            assertThat(e1).containsEntry("openItems", 1);
            assertThat(closure.closureState(s1.id()).accountState()).isEqualTo(CLOSING);
            assertThat(closure.completionAudits(s1.id())).isZero();
        }
        closure.runClosurePass();
        assertThat(closure.closedState(s1.id()).accountState()).as("the account never leaves its state")
                .isEqualTo(CLOSED.equals(e1State) ? CLOSED : CLOSING);
        if (!CLOSED.equals(e1State) && request == 200) {
            // Positive control: rejecting the request resolves the open item, and the next pass completes K.
            closure.refunds.rejected(closure.moderator, settled.id(), RefundTestApi.REJECTION);
            closure.runClosurePass();
            assertThat(closure.closedState(s1.id()).accountState()).isEqualTo(CLOSED);
            closure.assertRemoved(s1.id());
            assertThat(closure.completionAudits(s1.id())).isOne();
        }
    }

    // IT-47-05 c cancel variant
    @Test
    @Tag("concurrency")
    @DisplayName("IT-47-05 c E1 racing the customer cancel of K's only Placed Order: CLOSED after the cancel, or closing with 1 and the next pass completes")
    void closureRequestAndCancelOfTheOnlyOrder() throws Exception {
        var s1 = closure.customer();
        var s2 = closure.signIn(s1.account());
        var order = closure.review.plain(s1.actor());
        seedData(s1.actor());

        var answers = race(() -> closure.request(s1.actor(), s1.password()),
                () -> closure.cancels.customerCancel(s2.actor(), order.id()));

        assertThat(answers.second().statusCode()).as("the cancel is never 401 and never refused").isEqualTo(200);
        assertThat(closure.cancels.storedStatus(order.id())).isEqualTo(CancellationTestApi.CANCELLED);
        assertThat(closure.cancels.cancellationRow(order.id())).as("one cancellation row").isNotNull();
        var e1 = view(answers.first());
        if (CLOSED.equals(e1.get("state"))) {
            closure.closedView(answers.first(), s1.id());
        } else {
            assertThat(e1).containsEntry("state", CLOSING).containsEntry("openItems", 1);
            assertThat(closure.completionAudits(s1.id())).as("CLOSED never coexists with an open Order").isZero();
            closure.runClosurePass();
        }
        assertThat(closure.closedState(s1.id()).accountState()).isEqualTo(CLOSED);
        closure.assertRemoved(s1.id());
        assertThat(closure.completionAudits(s1.id())).isOne();
    }

    // ---- d: pass x last refund record ----

    // IT-47-05 d
    @Test
    @Tag("concurrency")
    @DisplayName("IT-47-05 d a pass racing the record of K's last refund completes it exactly once, in this pass or the next")
    void passAndTheLastRefundRecord() throws Exception {
        var s1 = closure.customer();
        var s2 = closure.signIn(s1.account());
        var pending = closure.refunds.pendingRequest(s1.actor(), closure.moderator, closure.d1);
        String amount = CodCollectionTestApi.text(pending.paid());
        closure.refunds.approved(closure.moderator, pending.id(), amount);
        seedData(s1.actor());
        var w = closing(s1, s2);
        assertThat(api.application().bean(OpenOrderWork.class).count(w.id())).as("the approved request is open").isOne();

        var answers = race(() -> pass(),
                () -> closure.refunds.recordRefund(closure.admin(), pending.id(), amount, null));

        assertThat(answers.second().statusCode()).as("the record answers 200 once").isEqualTo(200);
        closure.runClosurePass();
        assertThat(closure.closedState(w.id()).accountState()).isEqualTo(CLOSED);
        closure.assertRemoved(w.id());
        assertThat(closure.completionAudits(w.id())).as("exactly one completion").isOne();
        assertThat(closure.refunds.refundRecords(pending.id())).as("the refund is recorded once").hasSize(1);
        closure.runClosurePass();
        assertThat(closure.completionAudits(w.id())).isOne();
    }

    // ---- e: lost answer ----

    // IT-47-05 e
    @Test
    @Tag("concurrency")
    @DisplayName("IT-47-05 e E1 lost answer: the request committed, the retry with the same S1 is 401; one completion, one audit row")
    void aLostAnswerRetryIsUnauthorized() throws Exception {
        var s1 = closure.customer();
        var s2 = closure.signIn(s1.account());
        seedData(s1.actor());

        closure.closedView(closure.request(s1.actor(), s1.password()), s1.id());     // the answer the client never saw
        assertError(closure.request(s1.actor(), s1.password()), 401, AUTH_REQUIRED);     // the retry
        assertError(closure.request(s2.actor(), s1.password()), 401, AUTH_REQUIRED);

        assertThat(closure.completionAudits(s1.id())).isOne();
        assertThat(closure.activeSessions(s1.id())).isZero();
        closure.assertRemoved(s1.id());
    }

    // ---- f: failure inside completion ----

    // IT-47-05 f
    @Test
    @Tag("recovery")
    @DisplayName("IT-47-05 f a fault at COMMIT of the completion rolls back deletes, revocation and users update; one fixed log line; the next pass completes once")
    void aFaultInsideCompletionRollsEverythingBack(CapturedOutput output) throws Exception {
        var w = waiting();
        long linesBefore = failedLines(output).size();

        // The deferred update trigger on user_sessions fires at COMMIT, after all three removal steps ran.
        try (var ignored = notifications.withFailingUpdateTrigger("user_sessions")) {
            closure.runClosurePass();
        }

        assertThat(closure.closedState(w.id()).accountState()).isEqualTo(CLOSING);
        assertThat(closure.removedData(w.id())).as("profile, addresses, cart, sessions unchanged").isEqualTo(w.data());
        assertThat(closure.sessionReasons(w.id())).isEqualTo(w.reasons());
        assertThat(closure.completionAudits(w.id())).isZero();
        assertFixedLines(failedLines(output), linesBefore + 1, w.id().toString(), w.s1().username(),
                w.data().mobile(), w.data().email());

        closure.runClosurePass();
        assertThat(closure.closedState(w.id()).accountState()).isEqualTo(CLOSED);
        closure.assertRemoved(w.id());
        assertThat(closure.completionAudits(w.id())).as("completed once").isOne();
        assertThat(failedLines(output)).as("the successful pass logs no failure").hasSize((int) linesBefore + 1);
    }

    // ---- g: failure isolation ----

    // IT-47-05 g
    @Test
    @Tag("recovery")
    @DisplayName("IT-47-05 g a fault on K's users row only: L completes in the same pass, K stays closing with all data; the next pass completes K")
    void oneFailingAccountDoesNotStopThePass(CapturedOutput output) throws Exception {
        var k = waiting();
        var l = waiting();
        long linesBefore = failedLines(output).size();

        try (var ignored = notifications.withFailingUpdateTrigger("users", k.id())) {
            closure.runClosurePass();
        }

        assertThat(closure.closedState(l.id()).accountState()).as("L completed in the same pass").isEqualTo(CLOSED);
        closure.assertRemoved(l.id());
        assertThat(closure.completionAudits(l.id())).isOne();
        assertThat(closure.closedState(k.id()).accountState()).isEqualTo(CLOSING);
        assertThat(closure.removedData(k.id())).isEqualTo(k.data());
        assertThat(closure.sessionReasons(k.id())).isEqualTo(k.reasons());
        assertThat(closure.completionAudits(k.id())).isZero();
        assertFixedLines(failedLines(output), linesBefore + 1, k.id().toString(), l.id().toString(),
                k.s1().username(), l.s1().username(), k.data().mobile(), k.data().email(), l.data().mobile(),
                l.data().email());

        closure.runClosurePass();
        assertThat(closure.closedState(k.id()).accountState()).isEqualTo(CLOSED);
        closure.assertRemoved(k.id());
        assertThat(closure.completionAudits(k.id())).isOne();
        assertThat(closure.completionAudits(l.id())).as("L is not completed again").isOne();
    }

    // ---- h: lost database connection mid-pass ----

    // IT-47-05 h
    @Test
    @Tag("recovery")
    @DisplayName("IT-47-05 h a database connection lost while a pass waits on K's row rolls back; the next pass completes K")
    void aLostConnectionMidPassRollsBack(CapturedOutput output) throws Exception {
        var k = waiting();
        try (var proxy = new DisconnectableTcpProxy(api.database().host(), api.database().port());
             var proxied = TestApplication.start(CatalogTestApi.applicationProperties(
                     api.database().applicationProperties(proxy.port()), 15), MovableDiscountCalendar.class,
                     ControlledNotificationProviders.class)) {
            proxied.bean(MovableDiscountCalendar.Calendar.class).set(TODAY);
            try (Connection blocker = closure.holdUser(k.id()); var executor = Executors.newSingleThreadExecutor()) {
                int blockerPid = AccountClosureTestApi.pid(blocker);
                var pending = executor.submit(() -> {
                    proxied.bean(ClosureSweep.class).runOnce();
                    return null;
                });
                try {
                    ConcurrentDiscountIT.awaitBlocked(api.database(), blockerPid, 1);   // complete(K) waits on the row
                    proxy.disconnect();
                } finally {
                    blocker.rollback();
                }
                try {
                    pending.get(30, TimeUnit.SECONDS);
                } catch (ExecutionException lostPool) {
                    // The pass may end with an exception once its pool cannot reconnect: only the rollback is asserted.
                }
            } finally {
                proxy.reconnect();
            }
        }

        assertThat(closure.closedState(k.id()).accountState()).isEqualTo(CLOSING);
        assertThat(closure.removedData(k.id())).as("rolled back").isEqualTo(k.data());
        assertThat(closure.sessionReasons(k.id())).isEqualTo(k.reasons());
        assertThat(closure.completionAudits(k.id())).isZero();
        failedLines(output).forEach(line -> assertThat(line).matches(FIXED_LINE).doesNotContain(k.id().toString()));

        closure.runClosurePass();
        assertThat(closure.closedState(k.id()).accountState()).isEqualTo(CLOSED);
        closure.assertRemoved(k.id());
        assertThat(closure.completionAudits(k.id())).isOne();
    }

    // ---- k: completion x refresh ----

    // IT-47-05 k
    @Test
    @Tag("concurrency")
    @DisplayName("IT-47-05 k completion x refresh in both orders: refresh first answers 200 but its new token and cookie are then 401; completion first is 401; no active session, one audit row")
    void completionAndRefresh() throws Exception {
        // Refresh first (sequential: the refresh locks only the token and the session, so it cannot be gated by users).
        var first = waiting();
        var refreshed = closure.refreshed(first.s1());
        closure.runClosurePass();
        assertError(closure.progress(refreshed.actor()), 401, AUTH_REQUIRED);
        assertError(closure.refresh(refreshed), 401, AUTH_REQUIRED);
        assertNoSessionOneAudit(first.id());

        // Completion first.
        var second = waiting();
        closure.runClosurePass();
        assertError(closure.refresh(second.s1()), 401, AUTH_REQUIRED);
        assertNoSessionOneAudit(second.id());

        // A genuine race: either answer is allowed, and a 200's new credentials are dead after the commit.
        var third = waiting();
        var answers = race(() -> pass(), () -> closure.refresh(third.s1()));
        var refresh = answers.second();
        assertThat(refresh.statusCode()).isIn(200, 401);
        if (refresh.statusCode() == 200) {
            var actor = new CatalogTestApi.Actor(third.id(), third.s1().username(),
                    (String) json(refresh).get("accessToken"), "CUSTOMER");
            assertError(closure.progress(actor), 401, AUTH_REQUIRED);
            String rotated = null;
            for (String cookie : refresh.headers().allValues("Set-Cookie")) {
                var matcher = REFRESH_COOKIE.matcher(cookie);
                if (matcher.find()) rotated = matcher.group(1);
            }
            assertThat(rotated).as("rotated cookie").isNotNull();
            assertError(closure.refresh(new AccountClosureTestApi.Session(third.s1().account(), actor, rotated)),
                    401, AUTH_REQUIRED);
        } else {
            assertError(refresh, 401, AUTH_REQUIRED);
        }
        assertNoSessionOneAudit(third.id());
    }

    private void assertNoSessionOneAudit(UUID userId) throws Exception {
        assertThat(closure.closedState(userId).accountState()).isEqualTo(CLOSED);
        assertThat(closure.activeSessions(userId)).isZero();
        assertThat(closure.completionAudits(userId)).isOne();
    }

    // ---- l: completion x recovery completion, former staff ----

    // IT-47-05 l
    @Test
    @Tag("concurrency")
    @DisplayName("IT-47-05 l completion x recovery completion on a demoted former staff account in both orders: the password is always the marker, no session")
    void completionAndRecovery() throws Exception {
        var admin = closure.recoveryAdmin();

        // Recovery first: the password is replaced while still closing, then completion overwrites it with the marker.
        var p = closure.demotedCustomer("MODERATOR");
        closure.closeBySql(p.id());
        String code = closure.recoveryCode(admin, p.id());
        String fresh = AccountClosureTestApi.newPassword();
        assertThat(closure.completeRecovery(p.username(), code, fresh).statusCode()).isEqualTo(204);
        closure.runClosurePass();
        assertCompletedFormerStaff(p);
        assertThat(api.application().send("POST", "/api/auth/login", Map.of("Content-Type", "application/json"),
                PublicCartQuoteIT.encode(Map.of("identifier", p.username(), "password", fresh))).statusCode())
                .as("the recovered password no longer signs in").isEqualTo(401);

        // Completion first: the code (issued while closing) is ended, and recovery gets the invalid-code answer.
        var q = closure.demotedCustomer("MODERATOR");
        closure.closeBySql(q.id());
        String codeQ = closure.recoveryCode(admin, q.id());
        closure.runClosurePass();
        assertError(closure.completeRecovery(q.username(), codeQ, AccountClosureTestApi.newPassword()), 400,
                "RECOVERY_CODE_INVALID");
        assertCompletedFormerStaff(q);

        // A genuine race: 204 or the invalid-code answer, and the end state is the same.
        var r = closure.demotedCustomer("MODERATOR");
        closure.closeBySql(r.id());
        String codeR = closure.recoveryCode(admin, r.id());
        var answers = race(() -> pass(),
                () -> closure.completeRecovery(r.username(), codeR, AccountClosureTestApi.newPassword()));
        assertThat(answers.second().statusCode()).isIn(204, 400);
        if (answers.second().statusCode() == 400) assertError(answers.second(), 400, "RECOVERY_CODE_INVALID");
        closure.runClosurePass();
        assertCompletedFormerStaff(r);
    }

    private void assertCompletedFormerStaff(AccountClosureTestApi.Session former) throws Exception {
        assertThat(closure.closedState(former.id()).accountState()).isEqualTo(CLOSED);
        closure.assertRemovedKeepingUsername(former.id(), former.username());
        assertThat(closure.removedData(former.id()).passwordHash()).isEqualTo(AccountClosureTestApi.CLOSED_PASSWORD);
        assertThat(closure.activeSessions(former.id())).as("no session").isZero();
        assertThat(closure.completionAudits(former.id())).isOne();
    }

    // ---- m: completion x commands and reads authenticated just before the commit ----

    // IT-47-05 m
    @Test
    @Tag("concurrency")
    @DisplayName("IT-47-05 m a Bearer command racing the completion is 401 or 409 ACCOUNT_CLOSING and never writes (the 409 guard is proved at service level); a read returns all or none of the data")
    void completionAndOwnerRequests() throws Exception {
        String other = checkout.product("19.00");
        var commands = List.of(
                new Command("profile save", s -> {
                    var shown = closure.profile(s.actor());          // read first: only the PUT runs behind the gate
                    return () -> closure.editName(s.actor(), shown);
                }),
                new Command("address create", s -> () -> closure.addressCreate(s.actor(), UUID.randomUUID(), false)),
                new Command("cart line", s -> () -> closure.carts.put(s.actor(), other, 2)),
                new Command("checkout", s -> () -> closure.checkoutTyped(s.actor(),
                        List.of(PublicCartQuoteIT.line(other, 1)))));
        for (var command : commands) {
            var w = waiting();
            var answer = completionFirst(w.id(), command.prepared().command(w.s1()));
            int status = answer.statusCode();
            assertThat(status).as("%s: 401 or 409, never a write", command.name()).isIn(401, 409);
            if (status == 409) assertError(answer, 409, CLOSING_CODE);
            assertThat(closure.closedState(w.id()).accountState()).isEqualTo(CLOSED);
            closure.assertRemoved(w.id());                    // no address, cart line or profile data came back
            assertThat(closure.orderCount(w.id())).as("%s: no Order", command.name()).isZero();
            assertThat(closure.completionAudits(w.id())).isOne();
        }
        // Positive control: the same kind of command is accepted on an account that is not being completed.
        var control = closure.customer();
        assertThat(closure.carts.put(control.actor(), other, 2).statusCode()).isEqualTo(200);

        // Over HTTP the command's own authentication waits behind the gate and, after the commit, answers 401; the
        // 409 ACCOUNT_CLOSING row guard of the service is reached only by a call already past authentication, so it is
        // forced at service level (the public services; the cart and checkout guards are the same ACTIVE-only check).
        var profileW = waiting();
        var shown = closure.profile(profileW.s1().actor());
        var edit = new ProfileEdit("Synthetic Service Name", (String) shown.get("email"), (String) shown.get("mobile"),
                shown.get("dateOfBirth") == null ? null : LocalDate.parse((String) shown.get("dateOfBirth")),
                ((Number) shown.get("version")).longValue(), null);
        assertRefusedBehindCompletion(profileW, () -> api.application().bean(ProfileService.class)
                .update(profileW.id(), UUID.randomUUID(), edit));
        var addressW = waiting();
        var address = CheckoutApi.address();
        var fields = new AddressFields("Service label", (String) address.get("recipientName"),
                (String) address.get("mobile"), (String) address.get("addressLine"), (String) address.get("city"));
        assertRefusedBehindCompletion(addressW, () -> api.application().bean(AddressBookService.class)
                .create(addressW.id(), UUID.randomUUID(), fields, false));

        // Reads take no row lock: 200 is allowed, with all of the data (before) or none of it (after).
        var profileOwner = waiting();
        var profileBefore = closure.profile(profileOwner.s1().actor());
        var profileRead = race(() -> pass(), () -> api.send("GET", "/api/user/me/profile",
                profileOwner.s1().actor(), null)).second();
        assertThat(profileRead.statusCode()).isIn(200, 401);
        if (profileRead.statusCode() == 200) {
            var body = json(profileRead);
            boolean removed = body.get("mobile") == null;
            if (removed) {
                assertThat(body.get("email")).isNull();
                assertThat(body.get("fullName")).isNull();
            } else {
                assertThat(body.get("mobile")).as("a read before the commit returns the data")
                        .isEqualTo(profileBefore.get("mobile"));
            }
            if (body.containsKey("accountState")) assertThat(body.get("accountState")).isEqualTo(removed ? CLOSED : CLOSING);
        }
        var addressOwner = waiting();
        var addresses = race(() -> pass(), () -> api.send("GET", "/api/user/me/addresses",
                addressOwner.s1().actor(), null)).second();
        assertThat(addresses.statusCode()).isIn(200, 401);
        if (addresses.statusCode() == 200) {
            assertThat(items(json(addresses), "items")).as("all or none of the address book").size().isIn(0, 2);
        }
        var cartOwner = waiting();
        var cart = race(() -> pass(), () -> closure.carts.get(cartOwner.s1().actor())).second();
        assertThat(cart.statusCode()).isIn(200, 401);
        if (cart.statusCode() == 200) {
            var body = json(cart);
            assertThat(body.get("accountState")).isIn(CLOSING, CLOSED);
            assertThat(AccountCartApi.lines(body)).as("all or none of the cart").size().isIn(0, 1);
        }
        for (var owner : List.of(profileOwner, addressOwner, cartOwner)) closure.assertRemoved(owner.id());
    }

    // ---- n: two E1 ----

    // IT-47-05 n
    @Test
    @Tag("concurrency")
    @DisplayName("IT-47-05 n two E1 from two sessions on a count-0 account: exactly one 200 CLOSED, the other 409 ACCOUNT_CLOSING or 401; one audit row")
    void twoImmediateRequestsHaveOneWinner() throws Exception {
        var s1 = closure.customer();
        var s2 = closure.signIn(s1.account());
        seedData(s1.actor());

        var answers = race(() -> closure.request(s1.actor(), s1.password()),
                () -> closure.request(s2.actor(), s1.password()));

        var all = List.of(answers.first(), answers.second());
        var winners = all.stream().filter(answer -> answer.statusCode() == 200).toList();
        var losers = all.stream().filter(answer -> answer.statusCode() != 200).toList();
        assertThat(winners).hasSize(1);
        closure.closedView(winners.getFirst(), s1.id());
        var loser = losers.getFirst();
        assertThat(loser.statusCode()).isIn(409, 401);
        assertError(loser, loser.statusCode(), loser.statusCode() == 409 ? CLOSING_CODE : AUTH_REQUIRED);
        assertThat(closure.completionAudits(s1.id())).as("one completion, one audit row").isOne();
        closure.assertRemoved(s1.id());
    }

    // ---- p: failure on the immediate E1 branch ----

    // IT-47-05 p
    @Test
    @Tag("recovery")
    @DisplayName("IT-47-05 p a fault on the immediate E1 branch is a bounded 500 and rolls the request back too; the retry with the same session completes once")
    void aFaultOnTheImmediateBranchRollsTheRequestBack(CapturedOutput output) throws Exception {
        var s1 = closure.customer();
        var s2 = closure.signIn(s1.account());
        seedData(s1.actor());
        var before = closure.removedData(s1.id());
        long sessions = closure.activeSessions(s1.id());
        assertThat(sessions).isEqualTo(2);
        long linesBefore = failedLines(output).size();
        long auditsBefore = closure.auditTotal(s1.id());

        try (var ignored = notifications.withFailingUpdateTrigger("users", s1.id())) {
            var failed = closure.request(s1.actor(), s1.password());
            assertError(failed, 500, "INTERNAL_ERROR");
            assertOmits(failed, List.of(s1.password(), s1.actor().token(), s1.username()));
        }

        assertThat(closure.closureState(s1.id())).isEqualTo(new AccountClosureTestApi.ClosureState(ACTIVE, null));
        assertThat(closure.closedState(s1.id()).closedAt()).isNull();
        assertThat(closure.removedData(s1.id())).as("nothing removed").isEqualTo(before);
        assertThat(closure.activeSessions(s1.id())).as("sessions still active").isEqualTo(sessions);
        assertThat(closure.auditTotal(s1.id())).as("no audit row").isEqualTo(auditsBefore);
        assertThat(closure.completionAudits(s1.id())).isZero();
        assertThat(failedLines(output)).as("the immediate branch is not a sweep").hasSize((int) linesBefore);
        view(closure.progress(s2.actor()), ACTIVE, 0);

        closure.closedView(closure.request(s1.actor(), s1.password()), s1.id());
        assertThat(closure.completionAudits(s1.id())).as("the retry completes once").isOne();
        closure.assertRemoved(s1.id());
        assertThat(closure.sessionReasons(s1.id())).containsOnly(ACCOUNT_CLOSED_REASON);
    }

    @FunctionalInterface
    private interface Prepared {
        Callable<HttpResponse<String>> command(AccountClosureTestApi.Session session) throws Exception;
    }

    private record Command(String name, Prepared prepared) {}

    /**
     * A service call made behind a completion: it queues on K's row behind the pass, so it runs after the commit and
     * the service's own {@code ACTIVE}-only guard must refuse it with {@link AccountClosingException}; nothing is written.
     */
    private void assertRefusedBehindCompletion(Waiting w, Callable<?> service) throws Exception {
        Object outcome = completionFirst(w.id(), () -> {
            try {
                return service.call();
            } catch (Exception failure) {
                return failure;
            }
        });
        assertThat(outcome).as("the service refuses a call that waited behind the completion")
                .isInstanceOf(AccountClosingException.class);
        assertThat(closure.closedState(w.id()).accountState()).isEqualTo(CLOSED);
        closure.assertRemoved(w.id());                        // no address or profile data came back
        assertThat(closure.completionAudits(w.id())).isOne();
    }

    /**
     * The pass first, the command behind it: the gate holds K's {@code users} row, the pass queues on it, then the
     * command queues behind the pass. For an HTTP command that queue is its own authentication, so it answers 401
     * after the commit; a service call (no authentication) reaches its own row guard. PostgreSQL grants the lock in queue order, so the
     * completion commits before the command's transaction can write.
     */
    private <T> T completionFirst(UUID userId, Callable<T> command) throws Exception {
        try (Connection gate = closure.holdUser(userId); var executor = Executors.newFixedThreadPool(2)) {
            int gatePid = AccountClosureTestApi.pid(gate);
            try {
                var pass = executor.submit(() -> { closure.runClosurePass(); return null; });
                ConcurrentDiscountIT.awaitBlocked(api.database(), gatePid, 1);
                var pending = executor.submit(command);
                ConcurrentDiscountIT.awaitBlocked(api.database(), gatePid, 2);
                gate.rollback();
                pass.get(30, TimeUnit.SECONDS);
                return pending.get(30, TimeUnit.SECONDS);
            } finally {
                gate.rollback();
            }
        }
    }

    // ---- fixtures and helpers ----

    /** A waiting account's identity and what the pre-pass state looks like, for "nothing changed" comparisons. */
    private record Waiting(AccountClosureTestApi.Session s1, AccountClosureTestApi.Session s2,
                           AccountClosureTestApi.RemovedData data, List<String> reasons) {
        UUID id() { return s1.id(); }
    }

    /** A Customer with nothing open, closing by SQL, with two addresses, a cart line and two sessions. */
    private Waiting waiting() throws Exception {
        var s1 = closure.customer();
        var s2 = closure.signIn(s1.account());
        seedData(s1.actor());
        return closing(s1, s2);
    }

    private void seedData(CatalogTestApi.Actor k) throws Exception {
        for (int i = 0; i < 2; i++) {
            assertThat(closure.addressCreate(k, UUID.randomUUID(), i == 0).statusCode()).as("saved address").isEqualTo(201);
        }
        String product = checkout.product("21.00");
        assertThat(closure.carts.merge(k, UUID.randomUUID(), List.of(PublicCartQuoteIT.line(product, 1))).statusCode())
                .as("cart merge (a cart_merges row to remove)").isEqualTo(200);
        closure.carts.seedLines(k, List.of(product));
    }

    private Waiting closing(AccountClosureTestApi.Session s1, AccountClosureTestApi.Session s2) throws Exception {
        closure.closeBySql(s1.id());
        var data = closure.removedData(s1.id());
        assertThat(data.addresses()).as("fixture: addresses").isEqualTo(2);
        assertThat(data.cartLines()).as("fixture: cart").isOne();
        assertThat(data.cartMerges()).as("fixture: cart merge").isOne();
        assertThat(data.activeSessions()).as("fixture: sessions").isEqualTo(2);
        return new Waiting(s1, s2, data, closure.sessionReasons(s1.id()));
    }

    private String pass() {
        closure.runClosurePass();
        return "pass";
    }

    private static List<String> failedLines(CapturedOutput output) {
        return output.getAll().lines().filter(line -> line.contains("closure.sweep.failed")).toList();
    }

    /** {@code expected} fixed lines in all, each ending in a class name and carrying none of the secrets. */
    private static void assertFixedLines(List<String> lines, long expected, String... secrets) {
        assertThat(lines).hasSize((int) expected);
        for (String line : lines) {
            assertThat(line).matches(FIXED_LINE);
            for (String secret : secrets) if (secret != null) assertThat(line).doesNotContain(secret);
        }
    }

    private record Pair<A, B>(A first, B second) {}

    /** Two calls released together by a barrier; answers in argument order. */
    private static <A, B> Pair<A, B> race(Callable<A> first, Callable<B> second) throws Exception {
        try (var executor = Executors.newFixedThreadPool(2)) {
            var gate = new CyclicBarrier(2);
            var one = executor.submit(() -> { gate.await(7, TimeUnit.SECONDS); return first.call(); });
            var two = executor.submit(() -> { gate.await(7, TimeUnit.SECONDS); return second.call(); });
            return new Pair<>(one.get(30, TimeUnit.SECONDS), two.get(30, TimeUnit.SECONDS));
        }
    }
}
