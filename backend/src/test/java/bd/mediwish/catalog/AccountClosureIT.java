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
import java.net.http.HttpResponse;
import java.sql.SQLException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;

import static bd.mediwish.catalog.AccountClosureTestApi.ACTIVE;
import static bd.mediwish.catalog.AccountClosureTestApi.CLOSING;
import static bd.mediwish.catalog.AccountClosureTestApi.VIEW_KEYS;
import static bd.mediwish.catalog.AccountClosureTestApi.password;
import static bd.mediwish.catalog.AccountClosureTestApi.rawRequestedAt;
import static bd.mediwish.catalog.AccountClosureTestApi.requestedAt;
import static bd.mediwish.catalog.AccountClosureTestApi.view;
import static bd.mediwish.catalog.AccountClosureTestApi.withoutAudit;
import static bd.mediwish.catalog.CancellationRequestTestApi.CUSTOMER_REQUEST;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.DELIVERED;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * The account closure request and the waiting account (Tickets 46 and 68), {@code POST} and {@code GET
 * /api/user/me/closure} on real PostgreSQL. It holds the request and progress contract (the exact three-key view, one
 * request time equal in both answers and the stored column at microsecond precision, the check order of the body, the
 * state and the password, the counted wrong password and the shared attempt limit), the role refusal, the restriction
 * matrix from every session and the work a closing account keeps (reads, replay, cancel, refund request, sign-in,
 * refresh, sign-out, staff work; ordinary rules unchanged against an ACTIVE control), and the open-work
 * classification, one Order per cell of the table built through the real flows. Completion is
 * {@code AccountClosureCompletionIT}; callers, methods, media types, body size and path shapes are
 * {@code RouteAccessIT}. Fresh users each time: a request cannot be undone. Cross tags: @cross-11-46, @cross-12-46,
 * @cross-13-46, @cross-24-46, @cross-25-46, @cross-30-46, @cross-33-46, @cross-34-46, @cross-35-46, @cross-36-46,
 * @cross-38-46, @cross-43-46, @cross-44-46, @cross-45-46, @cross-03-46, @cross-08-46, @cross-41-46, @cross-42-46.
 */
@Tag("integration")
@DisplayName("Ticket 46 account closure request and the waiting account (@cross-11-46)")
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

    // IT-46-01 a, b, d; IT-46-05 the token's own account and the response content
    @Test
    @Tag("contract")
    @DisplayName("IT-46-01 b the request answers 200 with one time equal in E1, E2 and the column; nothing else changes")
    void theRequestAnswersOnceWithOneTimeAndChangesNothingElse() throws Exception {
        var f = closure.closingFixture();
        var other = closure.customer();
        var otherBefore = closure.fingerprint(other.id());
        var secrets = closure.secretsOf(f);
        var before = closure.fingerprint(f.id());
        var removedBefore = closure.removedData(f.id());
        var sessionsBefore = closure.sessionReasons(f.id());
        long outbox = closure.outbox(f.id());

        var activeAnswer = closure.progress(f.k());
        assertThat(view(activeAnswer, ACTIVE, 2).get("requestedAt")).as("before").isNull();
        assertThat(closure.closureState(f.id())).as("before")
                .isEqualTo(new AccountClosureTestApi.ClosureState(ACTIVE, null));
        assertThat(closure.fingerprint(f.id())).as("before: a read writes nothing").isEqualTo(before);

        Instant lower = AccountClosureTestApi.micros(Instant.now());
        var response = closure.request(f.k(), f.s1().password());
        Instant upper = Instant.now();
        var shown = view(response, CLOSING, 2);
        String raw = rawRequestedAt(shown);
        AccountClosureTestApi.assertMicrosecondPrecision(raw);                       // E1 is truncated by production
        Instant at = requestedAt(shown);                                              // parsed as sent, not truncated
        assertThat(at).as("request").isBetween(lower, upper);
        assertThat(closure.closureState(f.id())).as("request: the column holds the answered time")
                .isEqualTo(new AccountClosureTestApi.ClosureState(CLOSING, at));

        // The fingerprint leaves out exactly the state, the request time and the completion time of the User row.
        assertThat(closure.fingerprint(f.id())).as("only two columns: User row, addresses, cart, Orders, audit")
                .isEqualTo(before);
        assertThat(closure.storedClosedAt(f.id())).as("only two columns: no completion time").isNull();
        assertThat(closure.auditTotal(f.id())).as("only two columns: no audit row on success").isZero();
        assertThat(closure.outbox(f.id())).as("only two columns: no outbox row").isEqualTo(outbox);
        assertThat(closure.removedData(f.id())).as("only two columns: nothing removed").isEqualTo(removedBefore);
        assertThat(closure.sessionReasons(f.id())).as("only two columns: no session revoked").isEqualTo(sessionsBefore);
        assertThat(closure.completionAudits(f.id())).as("only two columns: no completion").isZero();
        assertThat(closure.attempts(f.id())).as("the attempt window is cleared").isZero();

        var first = closure.progress(f.k());
        var second = closure.progress(f.s2().actor());
        var again = closure.progress(f.k());
        assertThat(first.body()).as("the read answers as the request did").isEqualTo(response.body());
        assertThat(rawRequestedAt(view(first, CLOSING, 2))).as("E2 equals E1, as sent").isEqualTo(raw);
        assertThat(rawRequestedAt(view(second, CLOSING, 2))).as("E2 from S2, as sent").isEqualTo(raw);
        assertThat(second.body()).as("other session").isEqualTo(first.body());
        assertThat(again.body()).as("a second read").isEqualTo(first.body());
        assertThat(closure.fingerprint(f.id())).as("other session: nothing written").isEqualTo(before);
        assertThat(closure.attempts(f.id())).isZero();

        for (var answer : List.of(activeAnswer, response, first, second)) {
            assertThat(json(answer).keySet()).as("answers").containsExactlyInAnyOrderElementsOf(VIEW_KEYS);
            assertOmits(answer, secrets);
        }

        assertThat(closure.closureState(other.id())).as("other customer")
                .isEqualTo(new AccountClosureTestApi.ClosureState(ACTIVE, null));
        assertThat(closure.attempts(other.id())).as("other customer").isZero();
        assertThat(closure.fingerprint(other.id())).as("other customer: nothing written").isEqualTo(otherBefore);

        // A closing account set by SQL has no request time: the view shows null, never an invented time.
        closure.closeBySql(other.id());
        assertThat(view(closure.progress(other.actor()), CLOSING, 0).get("requestedAt")).as("no stored time").isNull();
        assertThat(closure.storedRequestTime(other.id())).isNull();
        assertThat(api.database().update("UPDATE users SET account_state = 'ACTIVE' WHERE id = ?", other.id()))
                .as("back to ACTIVE, so no pass of this schema closes it").isOne();
    }

    // IT-46-01 e, h; IT-46-05 control characters
    @Test
    @Tag("contract")
    @DisplayName("IT-46-01 e a wrong password is 400 CURRENT_PASSWORD_INVALID, counted and audited once; the right one then clears it")
    void aWrongPasswordIsCountedAndAuditedOnceAndTheRightOneClearsIt() throws Exception {
        var f = closure.closingFixture();
        var before = withoutAudit(closure.fingerprint(f.id()));
        var secrets = closure.secretsOf(f);
        var rows = new LinkedHashMap<String, String>();
        rows.put("wrong text", WRONG);
        rows.put("spaces only", "   ");
        rows.put("128 characters", password(128));                      // the limit is inclusive
        // Sent as JSON escapes: one control character and half a surrogate pair.
        String marker = "closure-marker-" + UUID.randomUUID().toString().substring(0, 8);
        rows.put("a control character and half a surrogate pair", "\\u0001\\ud800" + marker);

        int count = 0;
        for (var row : rows.entrySet()) {
            String name = row.getKey();
            var response = closure.send(f.k(), "{\"currentPassword\":\"" + row.getValue() + "\"}");
            count++;
            assertThat(response.statusCode()).as(name).isEqualTo(400);
            assertError(response, 400, "CURRENT_PASSWORD_INVALID");
            assertOmits(response, secrets);
            if (!row.getValue().isBlank()) {
                assertOmits(response, List.of(name.startsWith("a control") ? marker : row.getValue()));
            }
            assertThat(closure.closureState(f.id())).as(name)
                    .isEqualTo(new AccountClosureTestApi.ClosureState(ACTIVE, null));
            assertThat(closure.attempts(f.id())).as("%s: counted once", name).isEqualTo(count);
            assertThat(closure.audits(f.id(), "CURRENT_PASSWORD_FAILED")).as("%s: audited once", name).isEqualTo(count);
            assertThat(closure.auditTotal(f.id())).as(name).isEqualTo(count);
            assertThat(withoutAudit(closure.fingerprint(f.id()))).as("%s: state unchanged", name).isEqualTo(before);
        }

        view(closure.request(f.k(), f.s1().password()), CLOSING, 2);
        assertThat(closure.attempts(f.id())).as("success clears the window").isZero();
        assertThat(closure.audits(f.id(), "CURRENT_PASSWORD_FAILED")).as("the earlier failures stay audited")
                .isEqualTo(count);
    }

    // IT-46-01 f
    @Test
    @Tag("contract")
    @DisplayName("IT-46-01 f a repeat is 409 ACCOUNT_CLOSING, also with a wrong password; time, counter and audit unchanged")
    void aRepeatIsRefusedWithoutCheckingOrCountingThePassword() throws Exception {
        var f = closure.closingFixture();
        var secrets = closure.secretsOf(f);
        secrets.add(WRONG);
        closure.requested(f.s1());
        Instant at = closure.storedRequestTime(f.id());
        var before = closure.fingerprint(f.id());

        for (var response : List.of(closure.request(f.k(), f.s1().password()), closure.request(f.k(), WRONG),
                closure.request(f.s2().actor(), WRONG))) {
            assertError(response, 409, CLOSING_CODE);
            assertOmits(response, secrets);
        }
        // The body is checked before the account state.
        assertError(closure.send(f.k(), "[]"), 400, "INVALID_REQUEST");

        assertThat(closure.storedRequestTime(f.id())).isEqualTo(at);
        assertThat(closure.attempts(f.id())).as("nothing counted").isZero();
        assertThat(closure.auditTotal(f.id())).isZero();
        assertThat(closure.fingerprint(f.id())).isEqualTo(before);
        assertThat(requestedAt(view(closure.progress(f.k()), CLOSING, 2))).as("the first request's time").isEqualTo(at);
    }

    // IT-46-01 g; IT-46-05 the token's own user and hostile bodies; IT-47-06 hostile bodies
    @Test
    @Tag("contract")
    @DisplayName("IT-46-01 g bad bodies are 400 INVALID_REQUEST, write nothing and close nothing")
    void badBodiesAreInvalidRequestAndWriteNothing() throws Exception {
        var k = closure.customer();                        // nothing open: a body that got through would erase it
        var other = closure.customer();
        String correct = k.password();
        var rows = new LinkedHashMap<String, Object>();
        rows.put("broken JSON", "{\"currentPassword\":\"" + correct + "\"");
        rows.put("text after the object", "{\"currentPassword\":\"" + correct + "\"} trailing");
        rows.put("no object", "[]");
        rows.put("missing password", "{}");
        rows.put("password as number", AccountClosureTestApi.body(7));
        rows.put("empty password", AccountClosureTestApi.body(""));
        rows.put("129 characters", AccountClosureTestApi.body(password(129)));
        rows.put("an additional field", with(correct, "state", "x"));
        rows.put("another customer's userId", with(correct, "userId", other.id().toString()));
        rows.put("another customer's username", with(correct, "username", other.username()));
        var before = closure.fingerprint(k.id());
        var otherBefore = closure.fingerprint(other.id());
        var removed = closure.removedData(k.id());
        var reasons = closure.sessionReasons(k.id());
        var otherRemoved = closure.removedData(other.id());

        for (var row : rows.entrySet()) {
            var response = closure.send(k.actor(), row.getValue());
            assertThat(response.statusCode()).as(row.getKey()).isEqualTo(400);
            assertError(response, 400, "INVALID_REQUEST");
            assertThat(closure.fingerprint(k.id())).as("%s: nothing written", row.getKey()).isEqualTo(before);
            assertThat(closure.fingerprint(other.id())).as("%s: nothing written", row.getKey()).isEqualTo(otherBefore);
        }
        for (var account : List.of(k, other)) {
            assertThat(closure.closureState(account.id()))
                    .isEqualTo(new AccountClosureTestApi.ClosureState(ACTIVE, null));
            assertThat(closure.attempts(account.id())).as("a bad body is not counted").isZero();
        }
        closure.runClosurePass();
        assertThat(closure.removedData(k.id())).as("nothing removed after a pass").isEqualTo(removed);
        assertThat(closure.sessionReasons(k.id())).isEqualTo(reasons);
        assertThat(closure.completionAudits(k.id())).isZero();

        closure.closedView(closure.request(k.actor(), correct), k.id());
        closure.assertRemoved(k.id());
        assertThat(closure.completionAudits(k.id())).isOne();
        assertThat(closure.removedData(other.id())).as("the other account is not closed").isEqualTo(otherRemoved);
        assertThat(closure.completionAudits(other.id())).isZero();
        assertThat(closure.closureState(other.id()).accountState()).isEqualTo(ACTIVE);
    }

    private static Map<String, Object> with(String password, String key, Object value) {
        var body = AccountClosureTestApi.body(password);
        body.put(key, value);
        return body;
    }

    // IT-46-05 limit
    @Test
    @Tag("security")
    @DisplayName("IT-46-05 the shared limit of 5 gives 429 TOO_MANY_ATTEMPTS, counted with profile attempts; the right password is refused")
    void theAttemptLimitIsSharedWithProfileConfirmations() throws Exception {
        var k = closure.customer();
        assertError(closure.request(k.actor(), WRONG), 400, "CURRENT_PASSWORD_INVALID");
        assertError(closure.request(k.actor(), WRONG), 400, "CURRENT_PASSWORD_INVALID");
        assertError(closure.editMobileWith(k.actor(), WRONG), 400, "CURRENT_PASSWORD_INVALID");   // Ticket 11 route
        assertError(closure.editMobileWith(k.actor(), WRONG), 400, "CURRENT_PASSWORD_INVALID");
        assertError(closure.request(k.actor(), WRONG), 400, "CURRENT_PASSWORD_INVALID");
        assertThat(closure.attempts(k.id())).isEqualTo(5);

        assertError(closure.request(k.actor(), WRONG), 429, "TOO_MANY_ATTEMPTS");
        assertError(closure.request(k.actor(), k.password()), 429, "TOO_MANY_ATTEMPTS");
        assertError(closure.editMobileWith(k.actor(), k.password()), 429, "TOO_MANY_ATTEMPTS");
        assertThat(closure.closureState(k.id())).isEqualTo(new AccountClosureTestApi.ClosureState(ACTIVE, null));
        assertThat(closure.audits(k.id(), "CURRENT_PASSWORD_FAILED")).isEqualTo(5);
    }

    // IT-46-05 roles
    @Test
    @Tag("security")
    @DisplayName("IT-46-05 Admin, Moderator and DeliveryPerson with the right password get 403 on both routes with nothing written, counted or audited (@cross-08-46)")
    void staffAreRefusedWithoutAnyEffect() throws Exception {
        var control = closure.customer();
        closure.review.plain(control.actor());            // Ticket 47: one open Order, so the request still waits
        var controlBefore = closure.fingerprint(control.id());
        for (String role : List.of("ADMIN", "MODERATOR", "DELIVERY_PERSON")) {
            var staff = closure.staff(role);                                           // a known password, signed in
            var actor = staff.actor();
            var before = closure.fingerprint(staff.id());
            assertError(closure.request(actor, staff.password()), 403, "ACCESS_DENIED");   // the right password: 403 anyway
            assertError(closure.request(actor, WRONG), 403, "ACCESS_DENIED");              // and a wrong one is not counted
            assertError(closure.progress(actor), 403, "ACCESS_DENIED");
            // A body cannot say whose account to close: neither the own ID nor a Customer's is a field.
            for (UUID id : List.of(staff.id(), control.id())) {
                assertError(closure.send(actor, with(staff.password(), "userId", id.toString())), 400,
                        "INVALID_REQUEST");
            }
            assertThat(closure.closureState(staff.id())).as(role).isEqualTo(
                    new AccountClosureTestApi.ClosureState(ACTIVE, null));
            assertThat(closure.attempts(staff.id())).as("%s: not counted", role).isZero();
            assertThat(closure.auditTotal(staff.id())).as("%s: no audit row", role).isZero();
            assertThat(closure.fingerprint(staff.id())).as("%s: nothing written", role).isEqualTo(before);
            assertThat(closure.fingerprint(control.id())).as("%s: nothing written for the Customer", role)
                    .isEqualTo(controlBefore);
        }
        view(closure.progress(control.actor()), ACTIVE, 1);
        view(closure.request(control.actor(), control.password()), CLOSING, 1);
    }

    // IT-46-02 a to d; IT-46-04 a, b
    @Test
    @Tag("regression")
    @DisplayName("IT-46-02 a to d every change is 409 ACCOUNT_CLOSING from every session, with nothing written "
            + "(@cross-03-46 @cross-24-46 @cross-25-46)")
    void everyChangeIsRefusedFromEverySession() throws Exception {
        var f = closure.closingFixture();
        var asked = f.s1();
        // A second saved address, so delete and make-default have one that is not the default.
        assertThat(closure.addressCreate(f.k(), UUID.randomUUID(), false).statusCode()).isEqualTo(201);
        view(closure.request(f.k(), asked.password()), CLOSING, 2);
        var older = f.s2().actor();                                  // a second session from before the request
        var refreshed = closure.refreshed(f.s2()).actor();
        var again = closure.signIn(asked.account()).actor();
        var saved = closure.addresses(f.k());
        var current = saved.stream().filter(item -> Boolean.TRUE.equals(item.get("isDefault"))).findFirst().orElseThrow();
        var other = saved.stream().filter(item -> Boolean.FALSE.equals(item.get("isDefault"))).findFirst().orElseThrow();
        String cartProduct = f.cartProducts().getFirst();
        String newProduct = checkout.product("19.00");
        var lines = f.cartLines();

        var all = new LinkedHashMap<String, Callable<HttpResponse<String>>>();
        all.put("profile name", () -> closure.editName(f.k()));
        all.put("profile mobile with the right password", () -> closure.editMobile(asked));
        all.put("address create", () -> closure.addressCreate(f.k(), UUID.randomUUID(), false));
        all.put("address edit", () -> closure.addressEdit(f.k(), current, true));
        all.put("address delete", () -> closure.addressDelete(f.k(), other));
        all.put("address set default", () -> closure.addressEdit(f.k(), other, true));
        all.put("cart quantity", () -> closure.carts.put(f.k(), cartProduct, 3));
        all.put("cart removal", () -> closure.carts.delete(f.k(), cartProduct));
        all.put("cart merge", () -> closure.cartMerge(f.k(), newProduct));
        all.put("cart seen prices", () -> closure.carts.seen(f.k()));
        all.put("checkout with a typed address", () -> closure.checkoutTyped(f.k(), lines));
        all.put("checkout with a saved address",
                () -> closure.checkoutSaved(f.k(), lines, f.addressIds().getFirst()));

        var written = closure.fingerprint(f.id());
        var everywhere = checkout.fingerprint();
        for (var command : all.entrySet()) {
            var response = command.getValue().call();
            assertThat(response.statusCode()).as(command.getKey()).isEqualTo(409);
            assertError(response, 409, CLOSING_CODE);
            assertThat(closure.fingerprint(f.id())).as("%s: nothing written", command.getKey()).isEqualTo(written);
        }
        // One command of each service from every other session, and the merge a new sign-in would send.
        var others = new LinkedHashMap<String, CatalogTestApi.Actor>();
        others.put("the older session", older);
        others.put("the refreshed session", refreshed);
        others.put("a new sign-in", again);
        for (var session : others.entrySet()) {
            var actor = session.getValue();
            var commands = new LinkedHashMap<String, Callable<HttpResponse<String>>>();
            commands.put("profile name", () -> closure.editName(actor));
            commands.put("address create", () -> closure.addressCreate(actor, UUID.randomUUID(), false));
            commands.put("cart quantity", () -> closure.carts.put(actor, cartProduct, 4));
            commands.put("cart merge", () -> closure.cartMerge(actor, cartProduct));
            commands.put("checkout", () -> closure.checkoutTyped(actor, lines));
            for (var command : commands.entrySet()) {
                var response = command.getValue().call();
                String name = command.getKey() + " from " + session.getKey();
                assertThat(response.statusCode()).as(name).isEqualTo(409);
                assertError(response, 409, CLOSING_CODE);
            }
            assertThat(closure.fingerprint(f.id())).as("%s: nothing written", session.getKey()).isEqualTo(written);
        }
        assertError(closure.editMobileWith(f.k(), WRONG), 409, CLOSING_CODE);
        assertThat(closure.attempts(f.id())).as("a wrong password with the mobile edit is not counted").isZero();
        assertThat(closure.fingerprint(f.id())).isEqualTo(written);
        assertThat(checkout.fingerprint()).as("no Order placed").isEqualTo(everywhere);
        assertThat(AccountCartApi.lineIds(AccountCartApi.cart(closure.carts.get(again))))
                .containsExactlyInAnyOrderElementsOf(f.cartProducts());
    }

    // IT-46-02 e; IT-46-04 a, b
    @Test
    @Tag("regression")
    @DisplayName("IT-46-02 e the allowed reads answer 200 with the pre-request bodies, apart from accountState")
    void allowedReadsAreUnchangedApartFromTheState() throws Exception {
        var f = closure.closingFixture(true);
        var before = readsOf(f, f.k());
        view(closure.request(f.k(), f.s1().password()), CLOSING, 4);
        var sessions = new LinkedHashMap<String, CatalogTestApi.Actor>();
        sessions.put("the session that asked", f.k());
        sessions.put("the older session", f.s2().actor());
        sessions.put("the refreshed session", closure.refreshed(f.s2()).actor());
        sessions.put("a new sign-in", closure.signIn(f.s1().account()).actor());

        for (var session : sessions.entrySet()) {
            var after = readsOf(f, session.getValue());
            assertThat(after.keySet()).isEqualTo(before.keySet());
            for (var name : before.keySet()) {
                assertThat(strip(after.get(name))).as("body of %s from %s", name, session.getKey())
                        .isEqualTo(strip(before.get(name)));
            }
            for (String stated : List.of("profile", "addresses", "cart")) {
                assertThat(before.get(stated)).containsEntry("accountState", ACTIVE);
                assertThat(after.get(stated)).as("accountState of %s", stated).containsEntry("accountState", CLOSING);
            }
            view(closure.progress(session.getValue()), CLOSING, 4);
        }
        var cart = AccountCartApi.cart(closure.carts.get(sessions.get("a new sign-in")));
        assertThat(AccountCartApi.lineIds(cart)).containsExactlyInAnyOrderElementsOf(f.cartProducts());
    }

    /** Every allowed read of K with the given token, by name, as parsed bodies; each asserted {@code 200}. */
    private Map<String, Map<String, Object>> readsOf(AccountClosureTestApi.Fixture f, CatalogTestApi.Actor actor)
            throws Exception {
        var reads = new LinkedHashMap<String, Map<String, Object>>();
        var me = api.send("GET", "/api/user/me", actor, null);
        assertThat(me.statusCode()).isEqualTo(200);
        reads.put("me", json(me));
        reads.put("profile", closure.profile(actor));
        var addresses = api.send("GET", "/api/user/me/addresses", actor, null);
        assertThat(addresses.statusCode()).isEqualTo(200);
        reads.put("addresses", json(addresses));
        reads.put("cart", AccountCartApi.cart(closure.carts.get(actor)));
        var history = checkout.history(actor, "");
        assertThat(history.statusCode()).isEqualTo(200);
        reads.put("history", json(history));
        for (var order : f.orders()) {
            var detail = checkout.detail(actor, order.id());
            assertThat(detail.statusCode()).as("detail of %s", order.tracking()).isEqualTo(200);
            reads.put("detail " + order.id(), json(detail));
        }
        var progress = closure.progress(actor);
        assertThat(progress.statusCode()).isEqualTo(200);
        reads.put("progress keys", Map.<String, Object>of("keys", List.copyOf(json(progress).keySet().stream().sorted().toList())));
        return reads;
    }

    private static Map<String, Object> strip(Map<String, Object> body) {
        var copy = new LinkedHashMap<>(body);
        copy.remove("accountState");
        return copy;
    }

    // IT-46-02 f, g; IT-46-08 the count follows
    @Test
    @Tag("regression")
    @DisplayName("IT-46-02 f replay, cancel, refund request, refresh, sign-out and sign-in still work; the count follows")
    void existingWorkAndSessionsStillWork() throws Exception {
        var f = closure.closingFixture(true);
        var earlier = checkout.body(UUID.randomUUID(), f.cartLines());
        String tracking = CheckoutApi.trackingNumber(CheckoutApi.placed(checkout.placeAccount(f.k(), earlier), 201,
                false));
        // The ACTIVE control of the ordinary rules: the same kinds of Order as K's.
        var control = closure.customer();
        var controlOut = closure.outcomes.outOrder(DispatchTestApi.Kind.PLAIN, control.actor(), closure.moderator,
                closure.d1);
        var controlRefundable = closure.refunds.pendingRequest(control.actor(), closure.moderator, closure.d1).order();
        var controlCancelled = closure.review.plain(control.actor());
        assertThat(closure.cancels.customerCancel(control.actor(), controlCancelled.id()).statusCode()).isEqualTo(200);
        var otherOrder = closure.review.plain(closure.customer().actor());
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

        // Ordinary rules: closing gives no extra right. Each row: the ACTIVE control and K for the same kind of Order.
        var before = closure.fingerprint(f.id());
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
        assertThat(closure.fingerprint(f.id())).as("ordinary rules: nothing written; closure grants nothing")
                .isEqualTo(before);

        var refreshed = closure.refreshed(f.s2());
        view(closure.progress(refreshed.actor()), CLOSING, 5);
        assertThat(closure.logout(refreshed).statusCode()).isEqualTo(204);
        var again = closure.signIn(f.s1().account());
        view(closure.progress(again.actor()), CLOSING, 5);
        assertThat(closure.closureState(f.id()).accountState()).isEqualTo(CLOSING);
    }

    // IT-46-02 h; IT-46-08 the count follows
    @Test
    @Tag("regression")
    @DisplayName("IT-46-02 h staff fulfilment, collection, refund and cancellation-request work on K's Orders is unchanged")
    void staffWorkIsUnchanged() throws Exception {
        var f = closure.closingFixture(true);
        view(closure.request(f.k(), f.s1().password()), CLOSING, 4);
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
        view(closure.progress(f.k()), CLOSING, 4);                                    // delivered, money not settled
        closure.collections.recorded(staff, id2, null, null);
        stillClosing(f);
        view(closure.progress(f.k()), CLOSING, 3);                                    // collected at the exact total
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
        view(closure.progress(f.k()), CLOSING, 3);                                    // an approved request stays open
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
        assertThat(closure.completionAudits(f.id())).as("no step closes the account").isZero();
    }

    private void stillClosing(AccountClosureTestApi.Fixture f) throws Exception {
        assertThat(closure.closureState(f.id()).accountState()).isEqualTo(CLOSING);
        assertThat(closure.closureState(f.id()).closureRequestedAt()).isNotNull();
    }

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
