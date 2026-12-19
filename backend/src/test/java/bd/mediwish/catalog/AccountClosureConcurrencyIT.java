package bd.mediwish.catalog;

import bd.mediwish.address.AddressBookService;
import bd.mediwish.address.AddressFields;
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

import java.net.http.HttpResponse;
import java.sql.Connection;
import java.time.Duration;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.AccountClosureTestApi.ACTIVE;
import static bd.mediwish.catalog.AccountClosureTestApi.CLOSING;
import static bd.mediwish.catalog.AccountClosureTestApi.requestedAt;
import static bd.mediwish.catalog.AccountClosureTestApi.view;
import static bd.mediwish.catalog.AccountClosureTestApi.withoutAudit;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 46 IT-46-03: races and recovery of the closure request on real PostgreSQL (@cross-25-46, @cross-11-46,
 * @cross-12-46, @cross-24-46, @cross-35-46, @cross-38-46, @cross-07-46). Every Bearer request takes a share lock on the
 * {@code users} row while it authenticates, so a gate cannot order two HTTP requests that are both in flight. "Closure
 * first" is therefore forced by a gate holding the row {@code FOR UPDATE}: the command waits in authentication (the
 * HTTP command is a single request, so any read it needs is made before the gate is taken), the gate writes the closing
 * state and commits, and the command then meets a closing account. "Command first" is sequential calls. A genuine race
 * is two HTTP requests behind a barrier that assert only the allowed outcome sets, and that a {@code 200} or {@code 201}
 * left its write and a {@code 409} left nothing. Profile save and address create are also driven at service level
 * ({@code ProfileService.update}, {@code AddressBookService.create}: public services, called through the application
 * context, as {@code ConcurrentProfileIT} and {@code ConcurrentAddressBookIT} do); checkout, cart, cancel and refund
 * request services are package-private in {@code order} and {@code cart}, so those rows use HTTP.
 */
@Tag("integration")
@DisplayName("IT-46-03 account closure races and recovery (@cross-25-46 @cross-11-46 @cross-12-46 @cross-24-46 "
        + "@cross-35-46 @cross-38-46 @cross-07-46)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AccountClosureConcurrencyIT {
    private static final String CLOSING_CODE = "ACCOUNT_CLOSING";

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

    // ---- a: closure x checkout ----

    // IT-46-03 a
    @Test
    @Tag("concurrency")
    @DisplayName("IT-46-03 a closure first refuses the checkout; checkout first counts its Order; a race allows either")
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

        // A real race: the closure always answers 200; the checkout is 201 (counted) or 409 (nothing written).
        var h = closure.closingFixture();
        var beforeRace = withoutAudit(closure.fingerprint(h.id()));
        var answers = race(() -> closure.request(h.k(), h.s1().password()),
                () -> closure.checkoutTyped(h.s2().actor(), h.cartLines()));
        assertThat(answers.getFirst().statusCode()).isEqualTo(200);
        int checkoutStatus = answers.getLast().statusCode();
        assertThat(checkoutStatus).isIn(201, 409);
        if (checkoutStatus == 409) {
            assertError(answers.getLast(), 409, CLOSING_CODE);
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

    // ---- b: closure x profile save, address create, cart line, merge ----

    // IT-46-03 b
    @Test
    @Tag("concurrency")
    @DisplayName("IT-46-03 b closure first refuses each command; command first is committed and then closed; a race allows either")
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
            assertThat(answers.getFirst().statusCode()).as("%s race: closure", command.name()).isEqualTo(200);
            int status = answers.getLast().statusCode();
            assertThat(status).as("%s race: command", command.name()).isIn(200, 201, 409);
            if (status == 409) {
                assertError(answers.getLast(), 409, CLOSING_CODE);
                assertThat(withoutAudit(closure.fingerprint(h.id()))).as("%s race: refused, nothing written",
                        command.name()).isEqualTo(beforeRace);
            } else {
                assertThat(withoutAudit(closure.fingerprint(h.id()))).as("%s race: accepted, the write exists",
                        command.name()).isNotEqualTo(beforeRace);
            }
            assertThat(closure.closureState(h.id()).accountState()).isEqualTo(CLOSING);
        }
    }

    // IT-46-03 b, service level
    @Test
    @Tag("concurrency")
    @DisplayName("IT-46-03 b closure committed while a profile save or an address create waits at service level refuses it")
    void closureFirstAtServiceLevel() throws Exception {
        var f = closure.closingFixture();
        var before = withoutAudit(closure.fingerprint(f.id()));
        var shown = closure.profile(f.k());
        var edit = new ProfileEdit("Synthetic Service Name", (String) shown.get("email"), (String) shown.get("mobile"),
                shown.get("dateOfBirth") == null ? null : LocalDate.parse((String) shown.get("dateOfBirth")),
                ((Number) shown.get("version")).longValue(), null);
        serviceCallBehindTheGate(f.id(), () -> api.application().bean(ProfileService.class)
                .update(f.id(), UUID.randomUUID(), edit));
        assertThat(withoutAudit(closure.fingerprint(f.id()))).as("profile save: nothing written").isEqualTo(before);

        var g = closure.closingFixture();
        var beforeAddress = withoutAudit(closure.fingerprint(g.id()));
        var address = CheckoutApi.address();
        var fields = new AddressFields("Service label", (String) address.get("recipientName"),
                (String) address.get("mobile"), (String) address.get("addressLine"), (String) address.get("city"));
        serviceCallBehindTheGate(g.id(), () -> api.application().bean(AddressBookService.class)
                .create(g.id(), UUID.randomUUID(), fields, false));
        assertThat(withoutAudit(closure.fingerprint(g.id()))).as("address create: nothing written")
                .isEqualTo(beforeAddress);
    }

    // ---- c: closure x cancel and refund request ----

    // IT-46-03 c
    @Test
    @Tag("concurrency")
    @DisplayName("IT-46-03 c closure never blocks a cancel or a refund request: both answer 200 in either order")
    void closureDoesNotBlockExistingWork() throws Exception {
        var f = closure.closingFixture();
        var cancelRace = race(() -> closure.request(f.k(), f.s1().password()),
                () -> closure.cancels.customerCancel(f.s2().actor(), f.placed().id()));
        assertThat(cancelRace).extracting(HttpResponse::statusCode).containsExactly(200, 200);
        assertThat(closure.cancels.storedStatus(f.placed().id())).isEqualTo(CancellationTestApi.CANCELLED);
        assertThat(closure.closureState(f.id()).accountState()).isEqualTo(CLOSING);

        var g = closure.closingFixture();
        var refundRace = race(() -> closure.request(g.k(), g.s1().password()),
                () -> closure.refunds.submit(g.s2().actor(), g.settled().id(), RefundTestApi.REASON));
        assertThat(refundRace).extracting(HttpResponse::statusCode).containsExactly(200, 200);
        assertThat(closure.refunds.refundRows(g.settled().id())).singleElement()
                .satisfies(row -> assertThat(row.state()).isEqualTo(RefundTestApi.PENDING));
        assertThat(closure.closureState(g.id()).accountState()).isEqualTo(CLOSING);
        view(closure.progress(g.k()), CLOSING, 3);                                   // settled joins the open work
    }

    // ---- d: closure x recovery ----

    // IT-46-03 d1
    @Test
    @Tag("concurrency")
    @DisplayName("IT-46-03 d1 recovery first revokes S1: its closure request is 401 and nothing is stored; a new session succeeds")
    void recoveryFirstRevokesTheSessionBeforeTheClosure() throws Exception {
        var k = closure.customer();
        closure.review.plain(k.actor());                  // Ticket 47: one open Order, so the new session's request still waits
        var admin = closure.recoveryAdmin();
        String code = closure.recoveryCode(admin, k.id());
        String fresh = AccountClosureTestApi.newPassword();
        assertThat(closure.completeRecovery(k.username(), code, fresh).statusCode()).isEqualTo(204);

        assertError(closure.request(k.actor(), k.password()), 401, "AUTHENTICATION_REQUIRED");
        assertThat(closure.closureState(k.id())).isEqualTo(new AccountClosureTestApi.ClosureState(ACTIVE, null));

        var again = closure.signIn(new AccountCartApi.Account(k.id(), k.username(), fresh));
        view(closure.request(again.actor(), fresh), CLOSING, 1);
    }

    // IT-46-03 d2
    @Test
    @Tag("concurrency")
    @DisplayName("IT-46-03 d2 closure first, then recovery: the state stays CLOSURE_REQUESTED, sessions are revoked, "
            + "a new sign-in is restricted")
    void closureFirstThenRecoveryKeepsTheClosure() throws Exception {
        var k = closure.customer();
        closure.review.plain(k.actor());                  // Ticket 47: one open Order, so the account stays CLOSURE_REQUESTED
        view(closure.request(k.actor(), k.password()), CLOSING, 1);
        var state = closure.closureState(k.id());
        var admin = closure.recoveryAdmin();
        String code = closure.recoveryCode(admin, k.id());
        String fresh = AccountClosureTestApi.newPassword();

        assertThat(closure.completeRecovery(k.username(), code, fresh).statusCode()).isEqualTo(204);

        assertThat(closure.closureState(k.id())).as("recovery never writes the state or the time").isEqualTo(state);
        assertThat(closure.activeSessions(k.id())).as("sessions revoked").isZero();
        assertError(closure.progress(k.actor()), 401, "AUTHENTICATION_REQUIRED");
        var again = closure.signIn(new AccountCartApi.Account(k.id(), k.username(), fresh));
        assertThat(requestedAt(view(closure.progress(again.actor()), CLOSING, 1))).isEqualTo(state.closureRequestedAt());
        assertError(closure.editName(again.actor()), 409, CLOSING_CODE);
    }

    // ---- e: two closure requests ----

    // IT-46-03 e
    @Test
    @Tag("concurrency")
    @DisplayName("IT-46-03 e two requests released together: one 200 and one 409 ACCOUNT_CLOSING; the stored time is the winner's")
    void twoRequestsHaveOneWinner() throws Exception {
        var f = closure.closingFixture();
        var answers = race(() -> closure.request(f.s1().actor(), f.s1().password()),
                () -> closure.request(f.s2().actor(), f.s1().password()));
        assertThat(answers).extracting(HttpResponse::statusCode).containsExactlyInAnyOrder(200, 409);
        var winner = answers.stream().filter(answer -> answer.statusCode() == 200).findFirst().orElseThrow();
        var loser = answers.stream().filter(answer -> answer.statusCode() == 409).findFirst().orElseThrow();
        assertError(loser, 409, CLOSING_CODE);
        assertThat(closure.storedRequestTime(f.id())).isEqualTo(requestedAt(view(winner)));
        assertThat(closure.attempts(f.id())).as("neither request was counted as wrong").isZero();
        assertThat(closure.auditTotal(f.id())).isZero();
    }

    // ---- f: a lost connection during the authentication lock wait ----

    // IT-46-03 f
    @Test
    @Tag("recovery")
    @DisplayName("IT-46-03 f a connection lost during the lock wait is a bounded 500, nothing is stored and the retry succeeds once")
    void aConnectionLostDuringTheLockWaitWritesNothingAndTheRetrySucceedsOnce() throws Exception {
        var k = closure.customer();
        closure.review.plain(k.actor());                  // Ticket 47: one open Order, so the retry's request still waits
        try (var proxy = new DisconnectableTcpProxy(api.database().host(), api.database().port());
             var proxied = TestApplication.start(CatalogTestApi.applicationProperties(
                     api.database().applicationProperties(proxy.port()), 15), MovableDiscountCalendar.class,
                     ControlledNotificationProviders.class)) {
            proxied.bean(MovableDiscountCalendar.Calendar.class).set(TODAY);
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
        }
    }

    // ---- g: a failure at commit ----

    // IT-46-03 g
    @Test
    @Tag("recovery")
    @DisplayName("IT-46-03 g a failure when the users row is updated is a 500, state stays ACTIVE with no time; the retry succeeds")
    void aFailureAtCommitRollsTheRequestBack() throws Exception {
        var f = closure.closingFixture();
        var before = closure.fingerprint(f.id());

        try (var ignored = notifications.withFailingUpdateTrigger("users")) {
            var failed = closure.request(f.k(), f.s1().password());
            assertError(failed, 500, "INTERNAL_ERROR");
            assertOmits(failed, List.of(f.s1().password(), f.k().token(), f.s1().username()));
        }

        assertThat(closure.closureState(f.id())).isEqualTo(new AccountClosureTestApi.ClosureState(ACTIVE, null));
        assertThat(closure.fingerprint(f.id())).isEqualTo(before);
        var shown = view(closure.request(f.k(), f.s1().password()), CLOSING, 2);
        assertThat(closure.storedRequestTime(f.id())).isEqualTo(requestedAt(shown));
    }

    // ---- h: restart ----

    // IT-46-03 h
    @Test
    @Tag("recovery")
    @DisplayName("IT-46-03 h a restart keeps the state and the time; the S2 refresh token still works and stays restricted")
    void aRestartKeepsTheStateAndTheTime() throws Exception {
        var f = closure.closingFixture();
        var shown = closure.requested(f.s1());
        var state = closure.closureState(f.id());
        assertThat(state.closureRequestedAt()).isEqualTo(requestedAt(shown));

        api.restart(TODAY);

        assertThat(closure.closureState(f.id())).isEqualTo(state);
        var refreshed = closure.refreshed(f.s2());
        var read = view(closure.progress(refreshed.actor()), CLOSING, 2);
        assertThat(requestedAt(read)).isEqualTo(state.closureRequestedAt());
        assertError(closure.editName(refreshed.actor()), 409, CLOSING_CODE);
        assertError(closure.request(refreshed.actor(), f.s1().password()), 409, CLOSING_CODE);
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

    /** Two requests released together by a barrier; answers in callable order. */
    private static List<HttpResponse<String>> race(Callable<HttpResponse<String>> first,
                                                   Callable<HttpResponse<String>> second) throws Exception {
        try (var executor = Executors.newFixedThreadPool(2)) {
            var gate = new CyclicBarrier(2);
            var one = executor.submit(() -> { gate.await(7, TimeUnit.SECONDS); return first.call(); });
            var two = executor.submit(() -> { gate.await(7, TimeUnit.SECONDS); return second.call(); });
            return List.of(one.get(30, TimeUnit.SECONDS), two.get(30, TimeUnit.SECONDS));
        }
    }

}
