package bd.mediwish.catalog;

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
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.AccountClosureTestApi.ACTIVE;
import static bd.mediwish.catalog.AccountClosureTestApi.CLOSED;
import static bd.mediwish.catalog.AccountClosureTestApi.CLOSED_PASSWORD;
import static bd.mediwish.catalog.AccountClosureTestApi.CLOSING;
import static bd.mediwish.catalog.AccountClosureTestApi.view;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 47 IT-47-06 security and privacy (@cross-03-47 @cross-07-47 @cross-08-47 @cross-13-47): what a completed
 * account still answers and what no response or log line may say about it. One closed Customer answers every old
 * credential, sign-in identifier and recovery with the general refusals; a former staff account, which keeps its
 * username, cannot be recovered by a code issued while it was closing or by a live code row seeded by SQL (D10); the
 * Admin views show a closing account and leave out a closed one; and one captured run of the closure routes, a failing
 * pass and every refused credential logs no personal data. The completion itself is in
 * {@link AccountClosureCompletionIT}; the route inventory is {@code RouteAccessIT}.
 *
 * <p>The recovery rows run on a former staff account because only it keeps a username after completion (C14): for a
 * Customer-only account the call is refused as an unknown username before any code is read. Every refusal is paired with
 * an accepted control of the same route. Fresh Users throughout.
 */
@Tag("integration")
@ExtendWith(OutputCaptureExtension.class)
@DisplayName("IT-47-06 account closure completion security (@cross-03-47 @cross-07-47 @cross-08-47 @cross-13-47)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AccountClosureCompletionSecurityIT {
    private static final String X02 = " (@cross-35-47 @cross-36-47 @cross-41-47 @cross-42-47 @cross-26-47 @cross-03-47)";
    private static final String X09 = " (@cross-13-47 @cross-30-47 @cross-34-47 @cross-40-47 @cross-44-47 @cross-45-47"
            + " @cross-50-47 @cross-52-47)";
    private static final String WRONG = "Wrong-password-1";
    private static final String JSON_TYPE = "application/json";
    private static final String USER_NOT_FOUND = "NOT_FOUND";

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

    // ---- every old credential ----

    // IT-47-01 d; IT-47-02 f; IT-47-06 credentials, sign-in, Customer-only recovery, responses
    @Test
    @Tag("contract")
    @Tag("security")
    @Tag("regression")
    @DisplayName("IT-47-06 every old token, cookie, sign-in identifier and the recovery of a closed account get the "
            + "general refusals, write nothing and reveal nothing" + X02)
    void everyOldCredentialIsRefusedAndRevealsNothing() throws Exception {
        var k = closeCustomer(closure.recoveryAdmin());
        var f = k.f();
        var control = closure.customer();
        var personal = new ArrayList<>(identity(k));
        personal.add(f.mobile());
        var before = snapshot(k);
        var reasons = closure.sessionReasons(f.id());

        // Old access tokens of both sessions and no credential at all, on every route of the own account.
        var refused = new ArrayList<HttpResponse<String>>();
        for (var actor : new CatalogTestApi.Actor[] {f.k(), f.s2().actor(), null}) {
            for (var route : userRoutes(f)) refused.add(api.send(route.method(), route.path(), actor, route.body()));
        }
        refused.add(closure.refresh(f.s1()));                                           // the refresh cookies
        refused.add(closure.refresh(f.s2()));
        // The guest-tracking cookie is no user credential; its own Order still opens (positive control).
        String cookie = CheckoutApi.accessCookie(checkout.lookupGuest(f.guest().tracking(), f.guest().guestPassword()));
        var guestHeaders = Map.of("Cookie", "MW_GUEST_ORDER=" + cookie, "Content-Type", JSON_TYPE);
        refused.add(api.application().send("GET", AccountClosureTestApi.CLOSURE, guestHeaders, null));
        refused.add(api.application().send("GET", "/api/user/me/profile", guestHeaders, null));
        assertThat(checkout.trackedOrder(cookie).statusCode()).as("the guest cookie is valid for its own Order")
                .isEqualTo(200);
        for (var response : refused) {
            assertError(response, 401, "AUTHENTICATION_REQUIRED");
            assertOmits(response, personal);
        }

        // Sign-in: every identifier the account had, and its pseudonym, answers as an unknown user does.
        var unknown = login("nobody_" + UUID.randomUUID().toString().substring(0, 8), f.s1().password());
        var attempts = new ArrayList<HttpResponse<String>>();
        for (String identifier : List.of(f.s1().username(), f.mobile(), k.email(),
                AccountClosureTestApi.closedUsername(f.id()))) {
            attempts.add(login(identifier, f.s1().password()));
            attempts.add(login(identifier, CLOSED_PASSWORD));
        }
        attempts.add(login(control.username(), WRONG));                                 // a live account
        attempts.add(unknown);
        for (var attempt : attempts) {
            assertError(attempt, 401, "AUTHENTICATION_FAILED");
            assertThat(attempt.headers().allValues("Set-Cookie")).isEmpty();
            assertThat(attempt.body()).doesNotContain("accessToken");
            assertThat(withoutRequestId(attempt)).as("one body").isEqualTo(withoutRequestId(unknown));
            assertThat(attempt.headers().firstValue("Content-Type"))
                    .isEqualTo(unknown.headers().firstValue("Content-Type"));
            assertOmits(attempt, personal);
        }

        // Recovery by the old username, with the code issued while the account was active.
        var recovery = closure.completeRecovery(f.s1().username(), k.code(), AccountClosureTestApi.newPassword());
        assertError(recovery, 400, "RECOVERY_CODE_INVALID");
        assertThat(recovery.headers().allValues("Set-Cookie")).isEmpty();
        assertOmits(recovery, personal);

        assertThat(snapshot(k)).as("nothing was written").isEqualTo(before);
        assertThat(closure.sessionReasons(f.id())).as("no session was created or changed").isEqualTo(reasons);
        assertThat(closure.activeSessions(f.id())).isZero();
        closure.assertRemoved(f.id());
        assertThat(closure.removedData(f.id()).passwordHash()).isEqualTo(CLOSED_PASSWORD);
        // Positive control: an active account signs in by username, mobile and email and reads.
        var shown = closure.profile(control.actor());
        for (String identifier : List.of(control.username(), (String) shown.get("mobile"),
                (String) shown.get("email"))) {
            assertThat(login(identifier, control.password()).statusCode()).as("control sign-in").isEqualTo(200);
        }
        view(closure.progress(control.actor()), ACTIVE, 0);
    }

    // ---- recovery of a former staff account, which keeps its username ----

    // IT-47-06 recovery code ended, D10
    @Test
    @Tag("security")
    @DisplayName("IT-47-06 D10: a code issued while closing is ended by completion, and even a live code row seeded by "
            + "SQL gets the invalid-code answer, never a password or a session")
    void aRecoveryCodeNeverReopensAClosedAccount() throws Exception {
        var former = closedFormerStaff();
        var p = former.p();
        var reasons = closure.sessionReasons(p.id());
        closure.assertRemovedKeepingUsername(p.id(), p.username());                    // the profile is already null

        // as("issued while closing")
        assertThat(closure.liveRecoveryCodes(p.id())).as("the code was ended by completion (D6)").isZero();
        assertRefusedRecovery(former, "issued while closing", reasons);

        // as("live row by SQL")
        int updated = api.database().update("UPDATE account_recovery_checks SET code_hash = ?, "
                + "code_expires_at = now() + interval '30 minutes', completed_at = NULL "
                + "WHERE target_user_id = ? AND outcome = 'VERIFIED' AND code_hash IS NULL",
                sha256(former.code().replace("-", "")), p.id());
        assertThat(updated).as("exactly the ended check row was re-armed").isOne();
        assertThat(closure.liveRecoveryCodes(p.id())).as("the seeded code is live").isOne();
        assertRefusedRecovery(former, "live row by SQL", reasons);

        // Positive control: an active Customer completes recovery through the same route with its own code.
        var control = closure.customer();
        String code = closure.recoveryCode(closure.recoveryAdmin(), control.id());
        assertThat(closure.completeRecovery(control.username(), code, AccountClosureTestApi.newPassword())
                .statusCode()).isEqualTo(204);
    }

    private void assertRefusedRecovery(Former former, String row, List<String> reasons) throws Exception {
        var p = former.p();
        var before = closure.removedData(p.id());
        var answer = closure.completeRecovery(p.username(), former.code(), AccountClosureTestApi.newPassword());

        assertError(answer, 400, "RECOVERY_CODE_INVALID");
        assertThat(answer.headers().allValues("Set-Cookie")).as(row).isEmpty();
        assertThat(closure.removedData(p.id())).as("%s: the profile stays null and nothing changes", row)
                .isEqualTo(before);
        assertThat(closure.removedData(p.id()).passwordHash()).as("%s: the mark stays", row).isEqualTo(CLOSED_PASSWORD);
        assertThat(closure.sessionReasons(p.id())).as("%s: no session was created", row).isEqualTo(reasons);
        assertThat(closure.activeSessions(p.id())).isZero();
        assertError(login(p.username(), p.password()), 401, "AUTHENTICATION_FAILED");
    }

    // ---- Admin views ----

    // IT-46-02 j; IT-47-09 c; IT-47-06 Admin views and recovery by an Admin
    @Test
    @Tag("contract")
    @Tag("security")
    @Tag("regression")
    @DisplayName("IT-46-02 j, IT-47-09 c the Admin views show a closing account with no closure key and leave out a "
            + "closed one: searches find nothing and its pages are 404, as for an unknown id" + X09)
    void adminViewsOmitTheClosedAccount() throws Exception {
        var admin = closure.admin();
        var recovery = closure.recoveryAdmin();
        var k = closure.customer();
        var control = closure.customer();
        var shown = closure.profile(k.actor());
        String mobile = (String) shown.get("mobile");
        var personal = List.of(k.username(), mobile, (String) shown.get("email"), k.password());
        var order = closure.review.plain(k.actor());
        long rolesVersion = ((Number) json(api.send("GET", "/api/admin/users/" + k.id(), admin, null))
                .get("rolesVersion")).longValue();
        var activeView = api.send("GET", "/api/admin/users/" + k.id() + "/profile", admin, null);
        assertThat(activeView.statusCode()).isEqualTo(200);
        assertListed(k, mobile);

        // as("closing")
        view(closure.request(k.actor(), k.password()), CLOSING, 1);
        assertListed(k, mobile);
        var closing = api.send("GET", "/api/admin/users/" + k.id() + "/profile", admin, null);
        assertThat(closing.statusCode()).as("closing: profile").isEqualTo(200);
        assertThat(json(closing)).containsEntry("accountState", CLOSING);
        assertThat(json(closing).keySet()).as("the same keys as for an ACTIVE Customer")
                .isEqualTo(json(activeView).keySet());
        assertOmits(closing, List.of("closure", "requestedAt", "openItems"));

        // as("closed")
        assertThat(closure.cancels.customerCancel(k.actor(), order.id()).statusCode()).isEqualTo(200);
        assertThat(closure.closedState(k.id()).accountState()).as("a resolving command never completes the account")
                .isEqualTo(CLOSING);
        closure.runClosurePass();
        assertThat(closure.closedState(k.id()).accountState()).isEqualTo(CLOSED);
        String pseudonym = AccountClosureTestApi.closedUsername(k.id());
        assertThat(profileSearch(Map.of("mobile", mobile))).isEmpty();
        for (String username : List.of(k.username(), pseudonym, "closed", "closed:")) {
            assertThat(profileSearch(Map.of("username", username))).as("profile search %s", username).isEmpty();
            assertThat(roleSearch(Map.of("username", username))).as("role search %s", username).isEmpty();
        }
        var role = Map.<String, Object>of("role", "MODERATOR", "rolesVersion", rolesVersion);
        var check = checkBody(recovery);
        for (var route : List.of(new Route("GET", "/profile", null), new Route("GET", "", null),
                new Route("PUT", "/roles", role), new Route("GET", "/account-recovery", null),
                new Route("POST", "/account-recovery", check))) {
            var actor = route.path().equals("/account-recovery") ? recovery.actor() : admin;
            var closed = api.send(route.method(), "/api/admin/users/" + k.id() + route.path(), actor, route.body());
            var unknown = api.send(route.method(), "/api/admin/users/" + UUID.randomUUID() + route.path(), actor,
                    route.body());
            assertError(closed, 404, USER_NOT_FOUND);
            assertError(unknown, 404, USER_NOT_FOUND);
            assertThat(withoutRequestId(closed)).as("%s %s", route.method(), route.path())
                    .isEqualTo(withoutRequestId(unknown));
            assertThat(closed.body()).doesNotContain("recoveryCode");
            assertOmits(closed, personal);
        }
        assertThat(checkRows(k.id())).as("no check row").isZero();
        assertThat(closure.liveRecoveryCodes(k.id())).as("no code").isZero();
        assertThat(api.database().single("SELECT role FROM user_roles WHERE user_id = ?", String.class, k.id()))
                .as("the role is unchanged").isEqualTo("CUSTOMER");
        assertThat(closure.closedState(k.id()).accountState()).isEqualTo(CLOSED);

        // Positive control: the ACTIVE account is listed, readable, can get a code and can change role.
        assertThat(profileSearch(Map.of("username", control.username()))).containsExactly(control.id());
        assertThat(roleSearch(Map.of("username", control.username()))).containsExactly(control.id());
        String base = "/api/admin/users/" + control.id();
        assertThat(api.send("GET", base + "/profile", admin, null).statusCode()).isEqualTo(200);
        var detail = api.send("GET", base, admin, null);
        assertThat(detail.statusCode()).isEqualTo(200);
        assertThat(api.send("GET", base + "/account-recovery", recovery.actor(), null).statusCode()).isEqualTo(200);
        assertThat(closure.recoveryCode(recovery, control.id())).isNotBlank();
        assertThat(checkRows(control.id())).isOne();
        var accepted = Map.<String, Object>of("role", "DELIVERY_PERSON", "rolesVersion",
                ((Number) json(detail).get("rolesVersion")).longValue());
        assertThat(api.send("PUT", base + "/roles", admin, accepted).statusCode())
                .as("the role change route accepts an active account").isEqualTo(200);
    }

    private void assertListed(AccountClosureTestApi.Session k, String mobile) throws Exception {
        assertThat(profileSearch(Map.of("mobile", mobile))).containsExactly(k.id());
        assertThat(profileSearch(Map.of("username", k.username()))).containsExactly(k.id());
        assertThat(roleSearch(Map.of("username", k.username()))).containsExactly(k.id());
    }

    // ---- logs ----

    // IT-46-05; IT-47-06 logs and hostile bodies
    @Test
    @Tag("security")
    @DisplayName("IT-46-05, IT-47-06 the log of closure requests, refused credentials and a failing pass holds no "
            + "password, token, code, contact, address, marker or account id")
    void logsHoldNoPersonalData(CapturedOutput output) throws Exception {
        var admin = closure.recoveryAdmin();
        var k = closeCustomer(admin);                                                   // completed by the request
        var f = k.f();
        String marker = "closure-marker-" + UUID.randomUUID().toString().substring(0, 8);
        String newPassword = AccountClosureTestApi.newPassword();

        // A second account with one open item: wrong, hostile, right and repeated requests.
        var l = closure.customer();
        var other = closure.signIn(l.account());
        assertThat(closure.editName(l.actor()).statusCode()).isEqualTo(200);
        UUID addressId = UUID.randomUUID();
        assertThat(closure.addressCreate(l.actor(), addressId, true).statusCode()).isEqualTo(201);
        var shown = closure.profile(l.actor());
        var saved = closure.addresses(l.actor()).getFirst();
        var pending = closure.refunds.pendingRequest(l.actor(), closure.moderator, closure.d1);
        assertError(closure.request(l.actor(), WRONG), 400, "CURRENT_PASSWORD_INVALID");
        assertError(closure.send(l.actor(), "{\"currentPassword\":\"" + marker), 400, "INVALID_REQUEST");
        assertError(closure.send(l.actor(), "{\"currentPassword\":\"\\u0001" + marker + "\"}"), 400,
                "CURRENT_PASSWORD_INVALID");
        String padding = marker.repeat(17 * 1024 / marker.length() + 1);
        assertThat(padding.length()).isGreaterThan(16 * 1024);
        String padded = "{\"currentPassword\":\"" + l.password() + "\",\"pad\":\"" + padding + "\"}";
        assertError(closure.raw(l.actor(), JSON_TYPE, padded), 400, "INVALID_REQUEST");
        assertError(closure.raw(null, JSON_TYPE, padded), 400, "INVALID_REQUEST");
        view(closure.request(l.actor(), l.password()), CLOSING, 1);
        assertError(closure.request(l.actor(), l.password()), 409, "ACCOUNT_CLOSING");
        assertError(closure.request(other.actor(), WRONG), 409, "ACCOUNT_CLOSING");
        view(closure.progress(l.actor()), CLOSING, 1);

        // Everything a closed account's old credentials can do, and the staff reads about it.
        for (var route : userRoutes(f)) api.send(route.method(), route.path(), f.k(), route.body());
        closure.refresh(f.s1());
        login(f.s1().username(), f.s1().password());
        login(f.mobile(), f.s1().password());
        login(k.email(), f.s1().password());
        closure.completeRecovery(f.s1().username(), k.code(), newPassword);
        api.send("GET", "/api/admin/users/" + f.id() + "/account-recovery", admin.actor(), null);
        api.send("POST", "/api/admin/users/" + f.id() + "/account-recovery", admin.actor(), checkBody(admin));
        api.send("GET", "/api/admin/users/" + f.id() + "/profile", closure.admin(), null);
        checkout.staffDetail(closure.moderator, f.settled().id());

        // A pass that fails at commit writes the fixed line; the next pass completes the account.
        closure.resolveRefund(pending);
        var removed = closure.removedData(l.id());
        try (var fault = notifications.withFailingUpdateTrigger("users", l.id())) {
            closure.runClosurePass();
        }
        assertThat(closure.closureState(l.id()).accountState()).as("the failed pass left it waiting").isEqualTo(CLOSING);
        assertThat(closure.removedData(l.id())).isEqualTo(removed);
        closure.runClosurePass();
        assertThat(closure.closureState(l.id()).accountState()).isEqualTo(CLOSED);
        assertThat(closure.completionAudits(l.id())).isOne();

        var secrets = new ArrayList<>(identity(k));
        secrets.addAll(k.addressLines());
        secrets.addAll(List.of(f.mobile(), f.id().toString(), k.code(), newPassword, marker,
                f.guest().tracking(), f.guest().guestPassword(), pending.order().tracking()));
        for (var order : f.orders()) secrets.add(order.tracking());
        secrets.addAll(List.of(l.password(), l.actor().token(), other.actor().token(), l.refreshToken(),
                other.refreshToken(), l.username(), (String) shown.get("mobile"), (String) shown.get("email"),
                (String) shown.get("fullName"), l.id().toString(), (String) saved.get("recipientName"),
                (String) saved.get("mobile"), (String) saved.get("addressLine"), (String) saved.get("city")));
        String log = output.getAll();
        assertThat(log).as("positive control: the API log is captured").contains("\"message\":\"HTTP response status=");
        assertThat(log.lines().filter(line -> line.contains("closure.sweep")))
                .as("one fixed sweep failure line, with the exception class and nothing else").singleElement()
                .satisfies(line -> assertThat(line)
                        .containsPattern("\"message\":\"closure\\.sweep\\.failed error=[A-Za-z0-9_.$]+\""));
        assertOmits("captured output", log, secrets);
        // The completion audit rows name their subject by id column only: nothing else of the account is in them.
        var notIds = secrets.stream().filter(secret -> !secret.equals(f.id().toString())
                && !secret.equals(l.id().toString())).toList();
        for (var id : List.of(f.id(), l.id())) {
            var audit = api.database().query("SELECT r::text FROM security_audit_events r "
                    + "WHERE subject_user_id = ? AND event_type = 'ACCOUNT_CLOSED'", row -> row.getString(1), id);
            assertThat(audit).singleElement().satisfies(row -> assertOmits("completion audit row", row, notIds));
        }
    }

    // ---- fixtures and helpers ----

    /**
     * A completed Customer: the history fixture (count 0) with a recovery code issued while it was active, closed by the
     * request, with what it held before closing.
     */
    private record Closed(AccountClosureTestApi.History f, String email, String fullName, String hash,
                          List<String> addressLines, String code) {}

    private Closed closeCustomer(AccountClosureTestApi.Admin admin) throws Exception {
        var f = closure.historyFixture();
        assertThat(closure.editName(f.k()).statusCode()).isEqualTo(200);
        var shown = closure.profile(f.k());
        var lines = new ArrayList<String>();
        for (var address : closure.addresses(f.k())) lines.add(String.valueOf(address.get("addressLine")));
        String hash = api.database().single("SELECT password_hash FROM users WHERE id = ?", String.class, f.id());
        assertThat(hash).startsWith("$argon2");
        String code = closure.recoveryCode(admin, f.id());
        closure.closedView(closure.request(f.k(), f.s1().password()), f.id());
        closure.assertRemoved(f.id());
        return new Closed(f, (String) shown.get("email"), (String) shown.get("fullName"), hash, lines, code);
    }

    /** Texts that no answer about a completed account may hold (the mobile is added where it is not in the Order). */
    private static List<String> identity(Closed k) {
        var secrets = new ArrayList<String>();
        secrets.add(k.f().s1().password());
        secrets.add(WRONG);
        secrets.add(k.hash());
        secrets.add("$argon2");
        secrets.add(k.f().k().token());
        secrets.add(k.f().s2().actor().token());
        secrets.add(k.f().s1().refreshToken());
        secrets.add(k.f().s2().refreshToken());
        secrets.add(k.fullName());
        secrets.add(k.email());
        for (UUID id : k.f().addressIds()) secrets.add(id.toString());
        return secrets;
    }

    /** What the completed account and its retained Orders hold, to prove that refused calls changed nothing. */
    private List<String> snapshot(Closed k) throws Exception {
        var rows = new ArrayList<String>(closure.fingerprint(k.f().id()));
        rows.addAll(closure.retainedEvidence(k.f().id()));
        rows.add(String.valueOf(closure.removedData(k.f().id())));
        rows.add(String.valueOf(closure.closedState(k.f().id())));
        return rows;
    }

    private record Route(String method, String path, Object body) {}

    /** Every {@code /api/user/me} route (the inventory of {@code UserProfileIT}) with a body that would be valid. */
    private List<Route> userRoutes(AccountClosureTestApi.History f) {
        String product = f.cartProducts().getFirst();
        String order = f.settled().id();
        var merge = Map.<String, Object>of("mergeId", UUID.randomUUID().toString(),
                "lines", List.of(PublicCartQuoteIT.line(product, 1)));
        return List.of(new Route("GET", "/api/user/me", null), new Route("GET", "/api/user/me/profile", null),
                new Route("PUT", "/api/user/me/profile", Map.of("fullName", "Synthetic Name", "version", 0)),
                new Route("GET", "/api/user/me/addresses", null),
                new Route("POST", "/api/user/me/addresses", closure.addressFields("Label", true)),
                new Route("PUT", "/api/user/me/addresses/" + f.addressIds().getFirst(), closure.addressFields("L", true)),
                new Route("DELETE", "/api/user/me/addresses/" + f.addressIds().getFirst() + "?version=0", null),
                new Route("GET", "/api/user/me/cart", null),
                new Route("PUT", "/api/user/me/cart/lines/" + product, Map.of("quantity", 1)),
                new Route("DELETE", "/api/user/me/cart/lines/" + product, null),
                new Route("POST", "/api/user/me/cart/merges", merge),
                new Route("PUT", "/api/user/me/cart/seen-prices", Map.of("prices", List.of())),
                new Route("POST", "/api/user/me/orders", Map.of("placementId", UUID.randomUUID().toString())),
                new Route("GET", "/api/user/me/orders", null), new Route("GET", "/api/user/me/orders/" + order, null),
                new Route("POST", "/api/user/me/orders/" + order + "/cancel", Map.of()),
                new Route("POST", "/api/user/me/orders/" + order + "/refund-request", Map.of("reason", "Synthetic")),
                new Route("GET", AccountClosureTestApi.CLOSURE, null),
                new Route("POST", AccountClosureTestApi.CLOSURE, AccountClosureTestApi.body(f.s1().password())));
    }

    /** Raw sign-in: the answer as sent, whatever the identifier. */
    private HttpResponse<String> login(String identifier, String password) throws Exception {
        return api.application().send("POST", "/api/auth/login", Map.of("Content-Type", JSON_TYPE),
                PublicCartQuoteIT.encode(Map.of("identifier", identifier, "password", password)));
    }

    /** The error body without its request ID, so that two answers can be compared. */
    private static Map<String, Object> withoutRequestId(HttpResponse<String> response) {
        var body = new LinkedHashMap<>(json(response));
        body.remove("requestId");
        return body;
    }

    private Map<String, Object> checkBody(AccountClosureTestApi.Admin admin) {
        var fields = new LinkedHashMap<String, Object>();
        fields.put("commandId", UUID.randomUUID().toString());
        fields.put("method", "VIDEO_CALL");
        fields.put("outcome", "VERIFIED");
        fields.put("password", admin.account().password());
        return fields;
    }

    private long checkRows(UUID userId) throws SQLException {
        return api.database().single("SELECT count(*) FROM account_recovery_checks WHERE target_user_id = ?",
                Long.class, userId);
    }

    /** The ids the Admin profile search returns for the filter. */
    private List<UUID> profileSearch(Map<String, Object> filter) throws Exception {
        return search("/api/admin/users/profile-search", filter);
    }

    /** The ids the Admin role search returns for the filter. */
    private List<UUID> roleSearch(Map<String, Object> filter) throws Exception {
        return search("/api/admin/users/search", filter);
    }

    private List<UUID> search(String path, Map<String, Object> filter) throws Exception {
        var response = api.send("POST", path, closure.admin(), filter);
        assertThat(response.statusCode()).as(path).isEqualTo(200);
        var found = items(json(response), "items").stream().map(DiscountTestApi::id).toList();
        assertThat(((Number) json(response).get("totalItems")).longValue()).isEqualTo(found.size());
        return found;
    }

    /** A former staff Customer (a Moderator demoted by the Admin) closed with a code issued while it was closing. */
    private record Former(AccountClosureTestApi.Session p, String code) {}

    private Former closedFormerStaff() throws Exception {
        var p = closure.demotedCustomer("MODERATOR");
        var order = closure.review.plain(p.actor());
        view(closure.request(p.actor(), p.password()), CLOSING, 1);                      // one open Order: waits
        String code = closure.recoveryCode(closure.recoveryAdmin(), p.id());
        assertThat(closure.liveRecoveryCodes(p.id())).as("the code is live while closing").isOne();
        assertThat(closure.cancels.customerCancel(p.actor(), order.id()).statusCode()).isEqualTo(200);
        closure.runClosurePass();
        assertThat(closure.closureState(p.id()).accountState()).isEqualTo(CLOSED);
        closure.assertRemovedKeepingUsername(p.id(), p.username());                    // C14: the username is kept
        assertThat(closure.completionAudits(p.id())).isOne();
        return new Former(p, code);
    }

    private static String sha256(String text) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(
                text.getBytes(StandardCharsets.US_ASCII)));
    }
}
