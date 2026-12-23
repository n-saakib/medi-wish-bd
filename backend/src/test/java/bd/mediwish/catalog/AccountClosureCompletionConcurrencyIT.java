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

import java.net.http.HttpResponse;
import java.sql.Connection;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

import static bd.mediwish.catalog.AccountClosureTestApi.CLOSED;
import static bd.mediwish.catalog.AccountClosureTestApi.CLOSING;
import static bd.mediwish.catalog.AccountClosureTestApi.race;
import static bd.mediwish.catalog.AccountClosureTestApi.view;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Account completion against everything that can happen at the same moment, on real PostgreSQL (Ticket 47 IT-47-05 rows
 * a, b, d, k, l and m; @cross-03-47 @cross-11-47 @cross-12-47 @cross-35-47 @cross-36-47 @cross-38-47): two passes, a
 * pass against a void or the last Refund, sessions, recovery, and owner commands and reads. Request races, lost
 * connections and failures at commit are in {@code AccountClosureConcurrencyIT}; the scheduled trigger is in
 * {@code AccountClosureCompletionSweepIT}. The sweep is off here ({@code TestDatabase}), so every pass is an explicit
 * {@code runClosurePass()}.
 *
 * <p>Orderings that must hold are forced (a gate holding the {@code users} row on its own connection,
 * {@code awaitBlocked}, or sequential calls); genuine races are two calls behind a barrier that assert allowed outcome
 * sets. A waiting account is a Customer set closing by SQL with nothing open ({@code waiting()}, no request time); the
 * sweep sees it as a candidate, so every test ends with its own waiting accounts completed or intact with an open item.
 * Fresh users in every test.
 *
 * <p>Resolved ambiguities. "Data half removed" is asserted as: {@code CLOSED} implies {@code assertRemoved}, waiting
 * implies the pre-pass {@code RemovedData} and session reasons unchanged. A read answered {@code 200} returns either the
 * full pre-pass data or none of it, and an {@code accountState} of {@code CLOSED} comes with empty or null data.
 */
@Tag("integration")
@DisplayName("IT-47-05 account completion races (@cross-03-47 @cross-11-47 @cross-12-47 @cross-35-47 @cross-36-47 "
        + "@cross-38-47)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AccountClosureCompletionConcurrencyIT {
    private static final String CLOSING_CODE = "ACCOUNT_CLOSING";
    private static final String AUTH_REQUIRED = "AUTHENTICATION_REQUIRED";
    private static final String ACCOUNT_CLOSED_REASON = "account-closed";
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

    // IT-47-05 a
    @Test
    @Tag("concurrency")
    @DisplayName("IT-47-05 a two passes behind a barrier complete the waiting account once: one audit row, the other pass a no-op")
    void twoPassesCompleteOnce() throws Exception {
        var w = closure.waiting();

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

    // IT-47-05 b, d
    @Test
    @Tag("concurrency")
    @DisplayName("IT-47-05 b d a pass racing the void of K's only collection, or the record of K's last refund, completes "
            + "K once or leaves all data; a late correction never reopens it")
    void aPassAndACommandOnTheLastItem() throws Exception {
        // Row: the void of the only collection.
        var v1 = closure.customer();
        var v2 = closure.signIn(v1.account());
        var only = closure.refunds.collected(v1.actor(), closure.moderator, closure.d1);
        closure.seedData(v1.actor());
        var voided = closure.closing(v1, v2);
        long onlyVersion = closure.review.version(only.id());

        var voidPair = race(() -> pass(),
                () -> closure.collections.voidCollection(closure.moderator, only.id(), onlyVersion,
                        CodCollectionTestApi.REASON));

        assertThat(voidPair.second().statusCode()).as("the void is an Order command: 200 in either only").isEqualTo(200);
        assertThat(closure.collections.activeRows(only.id())).as("the collection is voided").isEmpty();
        assertThat(api.application().bean(OpenOrderWork.class).count(voided.id())).as("the Order is open again").isOne();
        String voidState = closure.closedState(voided.id()).accountState();
        if (CLOSED.equals(voidState)) {
            closure.assertRemoved(voided.id());
            assertThat(closure.completionAudits(voided.id())).isOne();
            assertThat(closure.sessionReasons(voided.id())).containsOnly(ACCOUNT_CLOSED_REASON);
            closure.runClosurePass();
            assertThat(closure.closedState(voided.id()).accountState()).as("a late correction never reopens it")
                    .isEqualTo(CLOSED);
            assertThat(closure.completionAudits(voided.id())).isOne();
        } else {
            assertThat(voidState).isEqualTo(CLOSING);
            assertThat(closure.removedData(voided.id())).as("void first: nothing removed").isEqualTo(voided.data());
            assertThat(closure.sessionReasons(voided.id())).isEqualTo(voided.reasons());
            assertThat(closure.completionAudits(voided.id())).isZero();
            view(closure.progress(v1.actor()), CLOSING, 1);
            closure.runClosurePass();
            assertThat(closure.closedState(voided.id()).accountState()).as("count 1 keeps it waiting").isEqualTo(CLOSING);
            // Positive control: recording the collection again resolves the item, and the next pass completes K.
            closure.refunds.record(closure.moderator, only.id(), null, null);
            closure.runClosurePass();
            assertThat(closure.closedState(voided.id()).accountState()).isEqualTo(CLOSED);
            closure.assertRemoved(voided.id());
            assertThat(closure.completionAudits(voided.id())).isOne();
        }

        // Row: the record of the last Refund.
        var r1 = closure.customer();
        var r2 = closure.signIn(r1.account());
        var pending = closure.refunds.pendingRequest(r1.actor(), closure.moderator, closure.d1);
        String amount = CodCollectionTestApi.text(pending.paid());
        closure.refunds.approved(closure.moderator, pending.id(), amount);
        closure.seedData(r1.actor());
        var refunded = closure.closing(r1, r2);
        assertThat(api.application().bean(OpenOrderWork.class).count(refunded.id())).as("the approved request is open").isOne();

        var refundPair = race(() -> pass(),
                () -> closure.refunds.recordRefund(closure.admin(), pending.id(), amount, null));

        assertThat(refundPair.second().statusCode()).as("the record refundPair 200 once").isEqualTo(200);
        closure.runClosurePass();
        assertThat(closure.closedState(refunded.id()).accountState()).isEqualTo(CLOSED);
        closure.assertRemoved(refunded.id());
        assertThat(closure.completionAudits(refunded.id())).as("exactly one completion").isOne();
        assertThat(closure.refunds.refundRecords(pending.id())).as("the refund is recorded once").hasSize(1);
        closure.runClosurePass();
        assertThat(closure.completionAudits(refunded.id())).isOne();
    }

    // IT-47-05 k
    @Test
    @Tag("concurrency")
    @DisplayName("IT-47-05 k completion x refresh in both orders, and a sign-in queued behind it: refresh first answers "
            + "200 but its new token and cookie are then 401; completion first is 401; no active session, one audit row")
    void noSessionOutlivesTheCompletion() throws Exception {
        // Refresh first (sequential: the refresh locks only the token and the session, so it cannot be gated by users).
        var first = closure.waiting();
        var refreshed = closure.refreshed(first.s1());
        closure.runClosurePass();
        assertError(closure.progress(refreshed.actor()), 401, AUTH_REQUIRED);
        assertError(closure.refresh(refreshed), 401, AUTH_REQUIRED);
        assertNoSessionOneAudit(first.id());

        // Completion first.
        var second = closure.waiting();
        closure.runClosurePass();
        assertError(closure.refresh(second.s1()), 401, AUTH_REQUIRED);
        assertNoSessionOneAudit(second.id());

        // A genuine race: either answer is allowed, and a 200's new credentials are dead after the commit.
        var third = closure.waiting();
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

        // A sign-in whose password is checked before the completion opens no session after it.
        var fourth = closure.waiting();
        var signIn = completionFirst(fourth.id(), () -> api.application().send("POST", "/api/auth/login",
                Map.of("Content-Type", "application/json"), PublicCartQuoteIT.encode(
                        Map.of("identifier", fourth.s1().username(), "password", fourth.s1().password()))));
        assertError(signIn, 401, "AUTHENTICATION_FAILED");
        assertNoSessionOneAudit(fourth.id());
    }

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

        // Recovery queued behind the pass: the completion that runs first ends the code.
        var r = closure.demotedCustomer("MODERATOR");
        closure.closeBySql(r.id());
        String codeR = closure.recoveryCode(admin, r.id());
        var queued = completionFirst(r.id(),
                () -> closure.completeRecovery(r.username(), codeR, AccountClosureTestApi.newPassword()));
        assertError(queued, 400, "RECOVERY_CODE_INVALID");
        assertCompletedFormerStaff(r);
    }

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
            var w = closure.waiting();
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
        var profileW = closure.waiting();
        var shown = closure.profile(profileW.s1().actor());
        var edit = new ProfileEdit("Synthetic Service Name", (String) shown.get("email"), (String) shown.get("mobile"),
                shown.get("dateOfBirth") == null ? null : LocalDate.parse((String) shown.get("dateOfBirth")),
                ((Number) shown.get("version")).longValue(), null);
        assertRefusedBehindCompletion(profileW, () -> api.application().bean(ProfileService.class)
                .update(profileW.id(), UUID.randomUUID(), edit));
        var addressW = closure.waiting();
        var address = CheckoutApi.address();
        var fields = new AddressFields("Service label", (String) address.get("recipientName"),
                (String) address.get("mobile"), (String) address.get("addressLine"), (String) address.get("city"));
        assertRefusedBehindCompletion(addressW, () -> api.application().bean(AddressBookService.class)
                .create(addressW.id(), UUID.randomUUID(), fields, false));

        // After the completion: every profile and address write of the services is refused. The address IDs are the
        // ones the account held before.
        var gone = closure.waiting();
        var goneProfile = closure.profile(gone.s1().actor());
        var email = (String) goneProfile.get("email");
        var mobile = (String) goneProfile.get("mobile");
        long version = ((Number) goneProfile.get("version")).longValue();
        UUID addressId = api.database().single("SELECT id FROM saved_addresses WHERE user_id = ? ORDER BY id LIMIT 1",
                UUID.class, gone.id());
        closure.runClosurePass();
        closure.assertRemoved(gone.id());
        var written = closure.fingerprint(gone.id());
        var profiles = api.application().bean(ProfileService.class);
        var addressBook = api.application().bean(AddressBookService.class);
        assertThatThrownBy(() -> profiles.update(gone.id(), UUID.randomUUID(),
                new ProfileEdit("Synthetic Service Name", email, mobile, null, version, null)))
                .isInstanceOf(AccountClosingException.class);
        assertThatThrownBy(() -> profiles.update(gone.id(), UUID.randomUUID(),
                new ProfileEdit(null, null, null, null, version + 1, null)))
                .as("whatever the edit holds, the state decides first").isInstanceOf(AccountClosingException.class);
        assertThatThrownBy(() -> addressBook.create(gone.id(), UUID.randomUUID(), fields, true))
                .isInstanceOf(AccountClosingException.class);
        assertThatThrownBy(() -> addressBook.update(gone.id(), addressId, fields, true, 0L))
                .isInstanceOf(AccountClosingException.class);
        assertThatThrownBy(() -> addressBook.delete(gone.id(), addressId, 0L))
                .isInstanceOf(AccountClosingException.class);
        assertThat(closure.fingerprint(gone.id())).as("nothing written").isEqualTo(written);
        closure.assertRemoved(gone.id());                     // saved addresses and change rows stay 0
        // Positive control: the same services accept an ACTIVE account's profile save and address create.
        var active = closure.customer();
        var activeProfile = closure.profile(active.actor());
        assertThat(profiles.update(active.id(), UUID.randomUUID(), new ProfileEdit("Synthetic Control Name",
                (String) activeProfile.get("email"), (String) activeProfile.get("mobile"), null,
                ((Number) activeProfile.get("version")).longValue(), null))).isNotNull();
        assertThat(addressBook.create(active.id(), UUID.randomUUID(), fields, true).created()).isTrue();

        // Reads take no row lock: 200 is allowed, with all of the data (before) or none of it (after).
        var profileOwner = closure.waiting();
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
        var addressOwner = closure.waiting();
        var addresses = race(() -> pass(), () -> api.send("GET", "/api/user/me/addresses",
                addressOwner.s1().actor(), null)).second();
        assertThat(addresses.statusCode()).isIn(200, 401);
        if (addresses.statusCode() == 200) {
            assertThat(items(json(addresses), "items")).as("all or none of the address book").size().isIn(0, 2);
        }
        var cartOwner = closure.waiting();
        var cart = race(() -> pass(), () -> closure.carts.get(cartOwner.s1().actor())).second();
        assertThat(cart.statusCode()).isIn(200, 401);
        if (cart.statusCode() == 200) {
            var body = json(cart);
            assertThat(body.get("accountState")).isIn(CLOSING, CLOSED);
            assertThat(AccountCartApi.lines(body)).as("all or none of the cart").size().isIn(0, 1);
        }
        for (var owner : List.of(profileOwner, addressOwner, cartOwner)) closure.assertRemoved(owner.id());
    }

    private void assertNoSessionOneAudit(UUID userId) throws Exception {
        assertThat(closure.closedState(userId).accountState()).isEqualTo(CLOSED);
        assertThat(closure.activeSessions(userId)).isZero();
        assertThat(closure.completionAudits(userId)).isOne();
    }

    private void assertCompletedFormerStaff(AccountClosureTestApi.Session former) throws Exception {
        assertThat(closure.closedState(former.id()).accountState()).isEqualTo(CLOSED);
        closure.assertRemovedKeepingUsername(former.id(), former.username());
        assertThat(closure.removedData(former.id()).passwordHash()).isEqualTo(AccountClosureTestApi.CLOSED_PASSWORD);
        assertThat(closure.activeSessions(former.id())).as("no session").isZero();
        assertThat(closure.completionAudits(former.id())).isOne();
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
    private void assertRefusedBehindCompletion(AccountClosureTestApi.Waiting w, Callable<?> service) throws Exception {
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

    // ---- helpers ----

    private String pass() {
        closure.runClosurePass();
        return "pass";
    }
}
