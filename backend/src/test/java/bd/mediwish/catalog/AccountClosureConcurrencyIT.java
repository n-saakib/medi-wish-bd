package bd.mediwish.catalog;

import bd.mediwish.address.AddressBookService;
import bd.mediwish.address.AddressFields;
import bd.mediwish.closure.ClosureSweep;
import bd.mediwish.health.DisconnectableTcpProxy;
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
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

import static bd.mediwish.catalog.AccountClosureTestApi.ACTIVE;
import static bd.mediwish.catalog.AccountClosureTestApi.CLOSED;
import static bd.mediwish.catalog.AccountClosureTestApi.CLOSING;
import static bd.mediwish.catalog.AccountClosureTestApi.race;
import static bd.mediwish.catalog.AccountClosureTestApi.requestedAt;
import static bd.mediwish.catalog.AccountClosureTestApi.view;
import static bd.mediwish.catalog.AccountClosureTestApi.withoutAudit;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Account closure races, lost connections and failures at commit on real PostgreSQL (Ticket 46 IT-46-03 and Ticket 47
 * IT-47-05; @cross-25-46, @cross-11-46, @cross-12-46, @cross-24-46, @cross-35-46, @cross-38-46, @cross-07-46). Every
 * Bearer request takes a share lock on the {@code users} row while it authenticates, so a gate cannot order two HTTP
 * requests that are both in flight. "Closure first" is therefore forced by a gate holding the row {@code FOR UPDATE}:
 * the command waits in authentication (the HTTP command is a single request, so any read it needs is made before the
 * gate is taken), the gate writes the closing state and commits, and the command then meets a closing account. A
 * checkout that is ahead of the closure request is forced by a {@code FOR SHARE} holder, which authentication passes
 * and the request's own row lock does not. A cancel and a refund request do not lock the User row, so those pairs are
 * two requests behind a barrier that assert only the allowed outcome sets. Profile save and address create are also
 * driven at service level ({@code ProfileService.update}, {@code AddressBookService.create}: public services, called
 * through the application context); checkout, cart, cancel and refund request services are package-private, so those
 * rows use HTTP.
 *
 * <p>The sweep is off here ({@code TestDatabase}), so every pass is an explicit {@code runClosurePass()}. A pass sees
 * every waiting account of the schema, so each test ends with its accounts closed or waiting with open Orders. The
 * completion races (two passes, a pass against a command, sessions, recovery and owner requests) are in
 * {@code AccountClosureCompletionConcurrencyIT}; the scheduled trigger is in {@code AccountClosureCompletionSweepIT}.
 */
@Tag("integration")
@DisplayName("IT-46-03 account closure races and recovery (@cross-25-46 @cross-11-46 @cross-12-46 @cross-24-46 "
        + "@cross-35-46 @cross-38-46 @cross-07-46)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@ExtendWith(OutputCaptureExtension.class)
class AccountClosureConcurrencyIT {
    private static final String CLOSING_CODE = "ACCOUNT_CLOSING";
    private static final String AUTH_REQUIRED = "AUTHENTICATION_REQUIRED";
    private static final String ACCOUNT_CLOSED_REASON = "account-closed";
    private static final Pattern FIXED_LINE = Pattern.compile(".*\"message\":\"closure\\.sweep\\.failed error=[A-Za-z0-9_.$]+\".*");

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

    // IT-46-03 a
    @Test
    @Tag("concurrency")
    @DisplayName("IT-46-03 a closure first refuses the checkout; a checkout first, or ahead of a waiting request, "
            + "is counted; a race allows either")
    void closureAndCheckout() throws Exception {
        // Closure first: the gate closes the account while the checkout waits in authentication.
        var f = closure.closingFixture();
        var before = withoutAudit(closure.fingerprint(f.id()));
        var refused = closureFirst(f.id(), () -> closure.checkoutTyped(f.k(), f.cartLines()));
        assertError(refused, 409, CLOSING_CODE);
        assertThat(closure.closureState(f.id()).accountState()).isEqualTo(CLOSING);
        assertThat(withoutAudit(closure.fingerprint(f.id()))).as("no Order, cart kept").isEqualTo(before);

        // Checkout first: the Order exists and the closure counts it.
        var g = closure.closingFixture();
        var placed = CheckoutApi.placed(closure.checkoutTyped(g.k(), g.cartLines()), 201, false);
        assertThat(placed).containsKey("order");
        view(closure.request(g.k(), g.s1().password()), CLOSING, 3);
        assertThat(closure.orderCount(g.id())).isEqualTo(g.orders().size() + 1L);

        // Checkout ahead, on an account with nothing open: the request waits for the User row while the Order is
        // inserted, so it must count after taking the row.
        var k = closure.customer();
        var k2 = closure.signIn(k.account());
        closure.seedData(k.actor());
        var data = closure.removedData(k.id());
        var reasons = closure.sessionReasons(k.id());
        HttpResponse<String> waiting;
        try (Connection ahead = api.database().connect(); var executor = Executors.newSingleThreadExecutor()) {
            ahead.setAutoCommit(false);
            try {
                try (var lock = ahead.prepareStatement("SELECT id FROM users WHERE id = ? FOR SHARE")) {
                    lock.setObject(1, k.id());
                    lock.executeQuery().close();
                }
                int aheadPid = AccountClosureTestApi.pid(ahead);
                var pending = executor.submit(() -> closure.request(k.actor(), k.password()));
                ConcurrentDiscountIT.awaitBlocked(api.database(), aheadPid, 1);
                NotificationTestApi.seedOrder(ahead, k.id(), Instant.now());
                ahead.commit();
                waiting = pending.get(30, TimeUnit.SECONDS);
            } finally {
                ahead.rollback();
            }
        }
        view(waiting, CLOSING, 1);
        assertThat(closure.removedData(k.id())).as("checkout ahead: nothing removed").isEqualTo(data);
        assertThat(closure.sessionReasons(k.id())).isEqualTo(reasons);
        assertThat(closure.completionAudits(k.id())).isZero();
        view(closure.progress(k2.actor()), CLOSING, 1);

        // A real race: the closure always answers 200; the checkout is 201 (counted) or 409 (nothing written).
        var h = closure.closingFixture();
        var beforeRace = withoutAudit(closure.fingerprint(h.id()));
        var answers = race(() -> closure.request(h.k(), h.s1().password()),
                () -> closure.checkoutTyped(h.s2().actor(), h.cartLines()));
        assertThat(answers.first().statusCode()).isEqualTo(200);
        int checkoutStatus = answers.second().statusCode();
        assertThat(checkoutStatus).isIn(201, 409);
        if (checkoutStatus == 409) {
            assertError(answers.second(), 409, CLOSING_CODE);
            assertThat(withoutAudit(closure.fingerprint(h.id()))).as("a refused checkout wrote nothing, cart kept")
                    .isEqualTo(beforeRace);
        } else {
            assertThat(withoutAudit(closure.fingerprint(h.id()))).as("an accepted checkout left its Order")
                    .isNotEqualTo(beforeRace);
        }
        int expected = 2 + (checkoutStatus == 201 ? 1 : 0);
        view(closure.progress(h.k()), CLOSING, expected);
        assertThat(closure.orderCount(h.id())).isEqualTo(h.orders().size() + (checkoutStatus == 201 ? 1L : 0L));
    }

    // IT-46-03 b
    @Test
    @Tag("concurrency")
    @DisplayName("IT-46-03 b closure first refuses each command and service call; command first is committed and then "
            + "closed; a race allows either")
    void closureAndOwnerCommands() throws Exception {
        String other = checkout.product("19.00");
        record Command(String name, java.util.function.Function<AccountClosureTestApi.Fixture,
                Callable<HttpResponse<String>>> run) {}
        // Each callable is one HTTP request: the profile is read here, before any gate is taken, and only the PUT is sent.
        var commands = List.of(
                new Command("profile save", f -> {
                    try {
                        var shown = closure.profile(f.k());
                        return () -> closure.editName(f.k(), shown);
                    } catch (Exception failure) { throw new IllegalStateException(failure); }
                }),
                new Command("address create", f -> () -> closure.addressCreate(f.k(), UUID.randomUUID(), false)),
                new Command("cart line", f -> () -> closure.carts.put(f.k(), other, 2)),
                new Command("cart merge", f -> () -> closure.cartMerge(f.k(), other)));

        for (var command : commands) {
            // Closure first (gate).
            var f = closure.closingFixture();
            var before = withoutAudit(closure.fingerprint(f.id()));
            var last = closureFirst(f.id(), command.run().apply(f));
            assertError(last, 409, CLOSING_CODE);
            assertThat(withoutAudit(closure.fingerprint(f.id()))).as("%s: nothing written", command.name())
                    .isEqualTo(before);

            // Command first: committed, then the closure is accepted.
            var g = closure.closingFixture();
            var beforeCommand = withoutAudit(closure.fingerprint(g.id()));
            assertThat(command.run().apply(g).call().statusCode()).as("%s first", command.name()).isIn(200, 201);
            assertThat(withoutAudit(closure.fingerprint(g.id()))).as("%s is committed", command.name())
                    .isNotEqualTo(beforeCommand);
            view(closure.request(g.k(), g.s1().password()), CLOSING, 2);

            // A race: the closure is 200; the command is 200 (or 201) with its write, or 409 with nothing written.
            var h = closure.closingFixture();
            var beforeRace = withoutAudit(closure.fingerprint(h.id()));
            var answers = race(() -> closure.request(h.k(), h.s1().password()), command.run().apply(h));
            assertThat(answers.first().statusCode()).as("%s race: closure", command.name()).isEqualTo(200);
            int status = answers.second().statusCode();
            assertThat(status).as("%s race: command", command.name()).isIn(200, 201, 409);
            if (status == 409) {
                assertError(answers.second(), 409, CLOSING_CODE);
                assertThat(withoutAudit(closure.fingerprint(h.id()))).as("%s race: refused, nothing written",
                        command.name()).isEqualTo(beforeRace);
            } else {
                assertThat(withoutAudit(closure.fingerprint(h.id()))).as("%s race: accepted, the write exists",
                        command.name()).isNotEqualTo(beforeRace);
            }
            assertThat(closure.closureState(h.id()).accountState()).isEqualTo(CLOSING);
        }

        // IT-46-03 b, service level: the services themselves refuse a save and a create that waited behind the gate.
        var p = closure.closingFixture();
        var beforeSave = withoutAudit(closure.fingerprint(p.id()));
        var shown = closure.profile(p.k());
        var edit = new ProfileEdit("Synthetic Service Name", (String) shown.get("email"), (String) shown.get("mobile"),
                shown.get("dateOfBirth") == null ? null : LocalDate.parse((String) shown.get("dateOfBirth")),
                ((Number) shown.get("version")).longValue(), null);
        serviceCallBehindTheGate(p.id(), () -> api.application().bean(ProfileService.class)
                .update(p.id(), UUID.randomUUID(), edit));
        assertThat(withoutAudit(closure.fingerprint(p.id()))).as("profile save: nothing written").isEqualTo(beforeSave);

        var q = closure.closingFixture();
        var beforeAddress = withoutAudit(closure.fingerprint(q.id()));
        var address = CheckoutApi.address();
        var fields = new AddressFields("Service label", (String) address.get("recipientName"),
                (String) address.get("mobile"), (String) address.get("addressLine"), (String) address.get("city"));
        serviceCallBehindTheGate(q.id(), () -> api.application().bean(AddressBookService.class)
                .create(q.id(), UUID.randomUUID(), fields, false));
        assertThat(withoutAudit(closure.fingerprint(q.id()))).as("address create: nothing written")
                .isEqualTo(beforeAddress);
    }

    // IT-46-03 c; IT-47-05 c (B17)
    @Test
    @Tag("concurrency")
    @DisplayName("IT-46-03 c, IT-47-05 c closure never blocks a cancel or a refund request, waiting or immediate "
            + "(@cross-03-47 @cross-11-47 @cross-12-47 @cross-35-47 @cross-36-47 @cross-38-47)")
    void closureDoesNotBlockExistingWork() throws Exception {
        var f = closure.closingFixture();
        var cancelRace = race(() -> closure.request(f.k(), f.s1().password()),
                () -> closure.cancels.customerCancel(f.s2().actor(), f.placed().id()));
        assertThat(List.of(cancelRace.first().statusCode(), cancelRace.second().statusCode())).containsExactly(200, 200);
        assertThat(closure.cancels.storedStatus(f.placed().id())).isEqualTo(CancellationTestApi.CANCELLED);
        assertThat(closure.closureState(f.id()).accountState()).isEqualTo(CLOSING);

        var g = closure.closingFixture();
        var refundRace = race(() -> closure.request(g.k(), g.s1().password()),
                () -> closure.refunds.submit(g.s2().actor(), g.settled().id(), RefundTestApi.REASON));
        assertThat(List.of(refundRace.first().statusCode(), refundRace.second().statusCode())).containsExactly(200, 200);
        assertThat(closure.refunds.refundRows(g.settled().id())).singleElement()
                .satisfies(row -> assertThat(row.state()).isEqualTo(RefundTestApi.PENDING));
        assertThat(closure.closureState(g.id()).accountState()).isEqualTo(CLOSING);
        view(closure.progress(g.k()), CLOSING, 3);                                   // settled joins the open work

        // The same pairs on an account the request closes at once (B17): a refund request on its settled Order.
        var r1 = closure.customer();
        var r2 = closure.signIn(r1.account());
        var lastSettled = closure.refunds.collected(r1.actor(), closure.moderator, closure.d1);
        closure.seedData(r1.actor());

        var refundPair = race(() -> closure.request(r1.actor(), r1.password()),
                () -> closure.refunds.submit(r2.actor(), lastSettled.id(), RefundTestApi.REASON));

        var e1Refund = view(refundPair.first());
        String refundState = (String) e1Refund.get("state");
        int refundStatus = refundPair.second().statusCode();
        long refundCount = closure.refunds.refundRows(lastSettled.id()).size();
        boolean allowed = (CLOSING.equals(refundState) && refundStatus == 200)
                || (CLOSED.equals(refundState) && (refundStatus == 401 || refundStatus == 200));
        assertThat(allowed).as("E1 %s with request %s is in the allowed set", refundState, refundStatus).isTrue();
        assertThat(refundCount).as("a 200 left its row, a 401 left none").isEqualTo(refundStatus == 200 ? 1L : 0L);
        assertThat(closure.completionAudits(r1.id())).as("at most one completion").isLessThanOrEqualTo(1);
        if (CLOSED.equals(refundState)) {
            closure.closedView(refundPair.first(), r1.id());
            closure.assertRemoved(r1.id());
            assertThat(closure.completionAudits(r1.id())).isOne();
        } else {
            assertThat(e1Refund).containsEntry("openItems", 1);
            assertThat(closure.closureState(r1.id()).accountState()).isEqualTo(CLOSING);
            assertThat(closure.completionAudits(r1.id())).isZero();
        }
        closure.runClosurePass();
        assertThat(closure.closedState(r1.id()).accountState()).as("the account never leaves its state")
                .isEqualTo(CLOSED.equals(refundState) ? CLOSED : CLOSING);
        if (!CLOSED.equals(refundState) && refundStatus == 200) {
            // Positive control: rejecting the request resolves the open item, and the next pass completes K.
            closure.refunds.rejected(closure.moderator, lastSettled.id(), RefundTestApi.REJECTION);
            closure.runClosurePass();
            assertThat(closure.closedState(r1.id()).accountState()).isEqualTo(CLOSED);
            closure.assertRemoved(r1.id());
            assertThat(closure.completionAudits(r1.id())).isOne();
        }

        // The same, a cancel of the account's only Placed Order.
        var c1 = closure.customer();
        var c2 = closure.signIn(c1.account());
        var only = closure.review.plain(c1.actor());
        closure.seedData(c1.actor());

        var cancelPair = race(() -> closure.request(c1.actor(), c1.password()),
                () -> closure.cancels.customerCancel(c2.actor(), only.id()));

        assertThat(cancelPair.second().statusCode()).as("the cancel is never 401 and never refused").isEqualTo(200);
        assertThat(closure.cancels.storedStatus(only.id())).isEqualTo(CancellationTestApi.CANCELLED);
        assertThat(closure.cancels.cancellationRow(only.id())).as("one cancellation row").isNotNull();
        var e1Cancel = view(cancelPair.first());
        if (CLOSED.equals(e1Cancel.get("state"))) {
            closure.closedView(cancelPair.first(), c1.id());
        } else {
            assertThat(e1Cancel).containsEntry("state", CLOSING).containsEntry("openItems", 1);
            assertThat(closure.completionAudits(c1.id())).as("CLOSED never coexists with an open Order").isZero();
            closure.runClosurePass();
        }
        assertThat(closure.closedState(c1.id()).accountState()).isEqualTo(CLOSED);
        closure.assertRemoved(c1.id());
        assertThat(closure.completionAudits(c1.id())).isOne();
    }

    // IT-46-03 d1, d2; IT-46-04 c, d
    @Test
    @Tag("concurrency")
    @Tag("regression")
    @DisplayName("IT-46-03 d, IT-46-04 c d recovery first revokes S1 and stores no request; request first, then recovery, "
            + "keeps the state, the time and every Order and leaves a restricted new session (@cross-07-46)")
    void recoveryAndTheRequestInBothOrders() throws Exception {
        // Recovery first: the old session's request is 401 and nothing is stored; a new session succeeds.
        var k = closure.customer();
        closure.review.plain(k.actor());                  // one open Order, so the new session's request still waits
        var admin = closure.recoveryAdmin();
        String code = closure.recoveryCode(admin, k.id());
        String fresh = AccountClosureTestApi.newPassword();
        assertThat(closure.completeRecovery(k.username(), code, fresh).statusCode()).isEqualTo(204);

        assertError(closure.request(k.actor(), k.password()), 401, AUTH_REQUIRED);
        assertThat(closure.closureState(k.id())).isEqualTo(new AccountClosureTestApi.ClosureState(ACTIVE, null));

        var again = closure.signIn(new AccountCartApi.Account(k.id(), k.username(), fresh));
        view(closure.request(again.actor(), fresh), CLOSING, 1);

        // Request first: recovery never writes the state or the time, and nothing is done to the Orders.
        var f = closure.closingFixture();
        var orderSide = closure.orderSide(f.id());
        long outbox = closure.outbox(f.id());
        closure.requested(f.s1());
        var state = closure.closureState(f.id());
        assertThat(closure.orderSide(f.id())).as("after the request").isEqualTo(orderSide);
        String secondCode = closure.recoveryCode(admin, f.id());
        String recovered = AccountClosureTestApi.newPassword();

        assertThat(closure.completeRecovery(f.s1().username(), secondCode, recovered).statusCode()).isEqualTo(204);

        assertThat(closure.closureState(f.id())).as("recovery never writes the state or the time").isEqualTo(state);
        assertThat(closure.activeSessions(f.id())).as("sessions revoked").isZero();
        assertThat(closure.orderSide(f.id())).as("after recovery").isEqualTo(orderSide);
        assertThat(closure.outbox(f.id())).isEqualTo(outbox);
        assertThat(closure.refunds.refundRows(f.refundable().id())).singleElement()
                .satisfies(row -> assertThat(row.state()).isEqualTo(RefundTestApi.PENDING));
        assertThat(closure.cancels.storedStatus(f.refundable().id())).isEqualTo("DELIVERED");
        assertError(closure.progress(f.k()), 401, AUTH_REQUIRED);

        var restricted = closure.signIn(new AccountCartApi.Account(f.id(), f.s1().username(), recovered));
        var shown = view(closure.progress(restricted.actor()), CLOSING, 2);
        assertThat(requestedAt(shown)).isEqualTo(state.closureRequestedAt());
        assertError(closure.editName(restricted.actor()), 409, CLOSING_CODE);
        assertError(closure.carts.put(restricted.actor(), f.cartProducts().getFirst(), 4), 409, CLOSING_CODE);
        assertThat(api.send("GET", "/api/user/me/profile", restricted.actor(), null).statusCode()).isEqualTo(200);
        assertThat(checkout.history(restricted.actor(), "").statusCode()).isEqualTo(200);
        assertThat(closure.cancels.customerCancel(restricted.actor(), f.placed().id()).statusCode())
                .as("cancel under the usual rules").isEqualTo(200);
        assertThat(closure.closureState(f.id())).as("the request time is unchanged").isEqualTo(state);
    }

    // IT-46-03 e; IT-47-05 n
    @Test
    @Tag("concurrency")
    @DisplayName("IT-46-03 e, IT-47-05 n two requests released together: one 200, the other 409 ACCOUNT_CLOSING (or 401 "
            + "once closed); the stored time is the winner's and one audit row at most")
    void twoRequestsHaveOneWinner() throws Exception {
        var f = closure.closingFixture();
        var answers = race(() -> closure.request(f.s1().actor(), f.s1().password()),
                () -> closure.request(f.s2().actor(), f.s1().password()));
        var both = List.of(answers.first(), answers.second());
        assertThat(both).extracting(HttpResponse::statusCode).containsExactlyInAnyOrder(200, 409);
        var winner = both.stream().filter(answer -> answer.statusCode() == 200).findFirst().orElseThrow();
        var loser = both.stream().filter(answer -> answer.statusCode() == 409).findFirst().orElseThrow();
        assertError(loser, 409, CLOSING_CODE);
        assertThat(closure.storedRequestTime(f.id())).isEqualTo(requestedAt(view(winner)));
        assertThat(closure.attempts(f.id())).as("neither request was counted as wrong").isZero();
        assertThat(closure.auditTotal(f.id())).isZero();

        // Nothing open: exactly one request closes the account.
        var s1 = closure.customer();
        var s2 = closure.signIn(s1.account());
        closure.seedData(s1.actor());

        var immediate = race(() -> closure.request(s1.actor(), s1.password()),
                () -> closure.request(s2.actor(), s1.password()));

        var all = List.of(immediate.first(), immediate.second());
        var winners = all.stream().filter(answer -> answer.statusCode() == 200).toList();
        var losers = all.stream().filter(answer -> answer.statusCode() != 200).toList();
        assertThat(winners).hasSize(1);
        closure.closedView(winners.getFirst(), s1.id());
        var other = losers.getFirst();
        assertThat(other.statusCode()).isIn(409, 401);
        assertError(other, other.statusCode(), other.statusCode() == 409 ? CLOSING_CODE : AUTH_REQUIRED);
        assertThat(closure.completionAudits(s1.id())).as("one completion, one audit row").isOne();
        closure.assertRemoved(s1.id());
    }

    // IT-46-03 g; IT-47-05 f, g, p
    @Test
    @Tag("recovery")
    @DisplayName("IT-46-03 g, IT-47-05 f g p a fault at COMMIT rolls back the request, the immediate completion and the pass "
            + "for that account only; the same call then succeeds")
    void aFailureAtCommitRollsEverythingBack(CapturedOutput output) throws Exception {
        // The deferred update trigger on the users row fires at COMMIT, after every removal statement ran.

        // Row: the request on an account with two open items.
        var f = closure.closingFixture();
        var before = closure.fingerprint(f.id());
        try (var ignored = notifications.withFailingUpdateTrigger("users", f.id())) {
            var failed = closure.request(f.k(), f.s1().password());
            assertError(failed, 500, "INTERNAL_ERROR");
            assertOmits(failed, List.of(f.s1().password(), f.k().token(), f.s1().username()));
        }
        assertThat(closure.closureState(f.id())).isEqualTo(new AccountClosureTestApi.ClosureState(ACTIVE, null));
        assertThat(closure.fingerprint(f.id())).isEqualTo(before);
        var shown = view(closure.request(f.k(), f.s1().password()), CLOSING, 2);
        assertThat(closure.storedRequestTime(f.id())).isEqualTo(requestedAt(shown));
        assertThat(closure.completionAudits(f.id())).isZero();

        // Row: the request on an account with nothing open, which completes in the same call.
        var s1 = closure.customer();
        var s2 = closure.signIn(s1.account());
        closure.seedData(s1.actor());
        var data = closure.removedData(s1.id());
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
        assertThat(closure.removedData(s1.id())).as("nothing removed").isEqualTo(data);
        assertThat(closure.activeSessions(s1.id())).as("sessions still active").isEqualTo(sessions);
        assertThat(closure.auditTotal(s1.id())).as("no audit row").isEqualTo(auditsBefore);
        assertThat(closure.completionAudits(s1.id())).isZero();
        assertThat(failedLines(output)).as("the immediate branch is not a sweep").hasSize((int) linesBefore);
        view(closure.progress(s2.actor()), ACTIVE, 0);

        closure.closedView(closure.request(s1.actor(), s1.password()), s1.id());
        assertThat(closure.completionAudits(s1.id())).as("the retry completes once").isOne();
        closure.assertRemoved(s1.id());
        assertThat(closure.sessionReasons(s1.id())).containsOnly(ACCOUNT_CLOSED_REASON);

        // Row: one pass over this account and a healthy one.
        var k = closure.waiting();
        var l = closure.waiting();

        try (var ignored = notifications.withFailingUpdateTrigger("users", k.id())) {
            closure.runClosurePass();
        }

        assertThat(closure.closedState(l.id()).accountState()).as("L completed in the same pass").isEqualTo(CLOSED);
        closure.assertRemoved(l.id());
        assertThat(closure.completionAudits(l.id())).isOne();
        assertThat(closure.closedState(k.id()).accountState()).isEqualTo(CLOSING);
        assertThat(closure.removedData(k.id())).as("profile, addresses, cart, sessions unchanged").isEqualTo(k.data());
        assertThat(closure.sessionReasons(k.id())).isEqualTo(k.reasons());
        assertThat(closure.completionAudits(k.id())).isZero();
        assertFixedLines(failedLines(output), linesBefore + 1, k.id().toString(), l.id().toString(),
                k.s1().username(), l.s1().username(), k.data().mobile(), k.data().email(), l.data().mobile(),
                l.data().email());

        closure.runClosurePass();
        assertThat(closure.closedState(k.id()).accountState()).isEqualTo(CLOSED);
        closure.assertRemoved(k.id());
        assertThat(closure.completionAudits(k.id())).as("completed once").isOne();
        assertThat(closure.completionAudits(l.id())).as("L is not completed again").isOne();
        assertThat(failedLines(output)).as("the successful pass logs no failure").hasSize((int) linesBefore + 1);
    }

    // IT-46-03 f; IT-47-05 h
    @Test
    @Tag("recovery")
    @DisplayName("IT-46-03 f, IT-47-05 h a connection lost during the lock wait of a request (a bounded 500, then a retry) "
            + "or of a pass writes nothing; the next try succeeds once")
    void aLostConnectionWritesNothingAndTheNextTrySucceeds(CapturedOutput output) throws Exception {
        var k = closure.customer();
        closure.review.plain(k.actor());                  // Ticket 47: one open Order, so the retry's request still waits
        AccountClosureTestApi.Waiting w;                  // the account of the pass, step 2
        try (var proxy = new DisconnectableTcpProxy(api.database().host(), api.database().port());
             var proxied = TestApplication.start(CatalogTestApi.applicationProperties(
                     api.database().applicationProperties(proxy.port()), 15), MovableDiscountCalendar.class,
                     ControlledNotificationProviders.class)) {
            proxied.bean(MovableDiscountCalendar.Calendar.class).set(TODAY);
            // Step 1: the request.
            var headers = Map.of("Authorization", "Bearer " + k.actor().token(), "Content-Type", "application/json");
            String body = PublicCartQuoteIT.encode(AccountClosureTestApi.body(k.password()));
            var before = closure.fingerprint(k.id());

            HttpResponse<String> lost;
            try (Connection blocker = closure.holdUser(k.id()); var executor = Executors.newSingleThreadExecutor()) {
                int blockerPid = AccountClosureTestApi.pid(blocker);
                var pending = executor.submit(() -> proxied.send("POST", AccountClosureTestApi.CLOSURE, headers, body));
                try {
                    ConcurrentDiscountIT.awaitBlocked(api.database(), blockerPid, 1);
                    proxy.disconnect();
                } finally {
                    blocker.rollback();
                }
                lost = pending.get(30, TimeUnit.SECONDS);
            } finally {
                proxy.reconnect();
            }
            assertError(lost, 500, "INTERNAL_ERROR");
            assertOmits(lost, List.of(k.password(), k.actor().token(), k.username()));
            assertThat(closure.closureState(k.id())).isEqualTo(new AccountClosureTestApi.ClosureState(ACTIVE, null));
            assertThat(closure.fingerprint(k.id())).as("nothing written").isEqualTo(before);

            // Bounded retry while the pool reconnects through the proxy: the one wait outside this test's control.
            long deadline = System.nanoTime() + Duration.ofSeconds(15).toNanos();
            HttpResponse<String> recovered;
            do {
                recovered = proxied.send("POST", AccountClosureTestApi.CLOSURE, headers, body);
                if (recovered.statusCode() == 200) break;
                Thread.sleep(100);
            } while (System.nanoTime() < deadline);
            assertThat(recovered.statusCode()).as("the retry succeeds").isEqualTo(200);
            var shown = view(recovered, CLOSING, 1);
            assertThat(closure.storedRequestTime(k.id())).isEqualTo(requestedAt(shown));
            assertError(proxied.send("POST", AccountClosureTestApi.CLOSURE, headers, body), 409, CLOSING_CODE);

            // Step 2: a pass in the same application. Its account is made only now, so step 1 cannot complete it.
            w = closure.waiting();
            try (Connection blocker = closure.holdUser(w.id()); var executor = Executors.newSingleThreadExecutor()) {
                int blockerPid = AccountClosureTestApi.pid(blocker);
                var pending = executor.submit(() -> {
                    proxied.bean(ClosureSweep.class).runOnce();
                    return null;
                });
                try {
                    ConcurrentDiscountIT.awaitBlocked(api.database(), blockerPid, 1);   // complete(W) waits on the row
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

        assertThat(closure.closedState(w.id()).accountState()).isEqualTo(CLOSING);
        assertThat(closure.removedData(w.id())).as("rolled back").isEqualTo(w.data());
        assertThat(closure.sessionReasons(w.id())).isEqualTo(w.reasons());
        assertThat(closure.completionAudits(w.id())).isZero();
        failedLines(output).forEach(line -> assertThat(line).matches(FIXED_LINE).doesNotContain(w.id().toString()));

        closure.runClosurePass();
        assertThat(closure.closedState(w.id()).accountState()).isEqualTo(CLOSED);
        closure.assertRemoved(w.id());
        assertThat(closure.completionAudits(w.id())).isOne();
    }

    // ---- helpers ----

    /**
     * The command waits in authentication behind a gate holding the User's row; the gate then writes the closing state
     * and commits, so the command meets a closing account. Returns the command's answer.
     */
    private HttpResponse<String> closureFirst(UUID userId, Callable<HttpResponse<String>> command) throws Exception {
        try (Connection gate = closure.holdUser(userId); var executor = Executors.newSingleThreadExecutor()) {
            int gatePid = AccountClosureTestApi.pid(gate);
            try {
                var pending = executor.submit(command);
                ConcurrentDiscountIT.awaitBlocked(api.database(), gatePid, 1);
                closure.closeAndRelease(gate, userId);
                return pending.get(30, TimeUnit.SECONDS);
            } finally {
                gate.rollback();
            }
        }
    }

    /**
     * The service call waits on the User row behind the gate; the gate writes the closing state and commits, and the
     * call fails with {@link AccountClosingException}.
     */
    private void serviceCallBehindTheGate(UUID userId, Callable<?> command) throws Exception {
        try (Connection gate = closure.holdUser(userId); var executor = Executors.newSingleThreadExecutor()) {
            int gatePid = AccountClosureTestApi.pid(gate);
            try {
                var pending = executor.submit(command);
                ConcurrentDiscountIT.awaitBlocked(api.database(), gatePid, 1);
                closure.closeAndRelease(gate, userId);
                assertThatThrownBy(() -> pending.get(30, TimeUnit.SECONDS)).isInstanceOf(ExecutionException.class)
                        .hasCauseInstanceOf(AccountClosingException.class);
            } finally {
                gate.rollback();
            }
        }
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
}
