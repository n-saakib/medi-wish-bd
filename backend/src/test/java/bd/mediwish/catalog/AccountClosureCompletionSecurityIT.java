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
import org.springframework.web.servlet.handler.HandlerMappingIntrospector;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

import static bd.mediwish.catalog.AccountClosureTestApi.ACTIVE;
import static bd.mediwish.catalog.AccountClosureTestApi.CLOSED;
import static bd.mediwish.catalog.AccountClosureTestApi.CLOSED_PASSWORD;
import static bd.mediwish.catalog.AccountClosureTestApi.CLOSING;
import static bd.mediwish.catalog.AccountClosureTestApi.VIEW_KEYS;
import static bd.mediwish.catalog.AccountClosureTestApi.view;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 47 IT-47-06 security and privacy (@cross-03-47 @cross-07-47 @cross-08-47 @cross-13-47): what a completed
 * account still answers and what no response, audit row or log line may say about it. Every row of the e2e plan section
 * 8.1 table: revoked credentials, one sign-in answer for closed, wrong and unknown identifiers, the recovery refusals
 * (an Admin on a closed target; the code ended by completion and the D10 filter on a former staff account that keeps its
 * username; the generic refusal for a Customer-only account), the Admin views, the route inventories, a second
 * Customer's untouched session, hostile E1 bodies on an active account, response privacy, and log privacy including the
 * fixed {@code closure.sweep.failed error=<class>} line from an injected failure.
 *
 * <p>The recovery rows run on a former staff account because only it keeps a username after completion (C14): for a
 * Customer-only account the call is refused as an unknown username before any code is read. Every refusal is paired with
 * an accepted control of the same route (an active account, completing in the same test). Fresh Users throughout.
 */
@Tag("integration")
@Tag("security")
@ExtendWith(OutputCaptureExtension.class)
@DisplayName("IT-47-06 account closure completion security (@cross-03-47 @cross-07-47 @cross-08-47 @cross-13-47)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AccountClosureCompletionSecurityIT {
    private static final String WRONG = "Wrong-password-1";
    private static final String JSON_TYPE = "application/json";
    private static final String CODE_FORMAT = "0123-4567-89AB";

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

    // ---- 1: revoked credentials ----

    // IT-47-06 credentials
    @Test
    @DisplayName("IT-47-06 old access tokens, refresh cookies, a guest cookie and no credential are 401 on E1, E2 and every /api/user/me route; nothing is written")
    void everyOldCredentialIsRefused() throws Exception {
        var k = closeCustomer();
        var f = k.f();
        var before = snapshot(k);
        var routes = userRoutes(f);

        for (var actor : List.of(f.k(), f.s2().actor())) {
            for (var route : routes) {
                assertError(api.send(route.method(), route.path(), actor, route.body()), 401,
                        "AUTHENTICATION_REQUIRED");
            }
        }
        for (var route : routes) {                                                      // no credential at all
            assertError(api.send(route.method(), route.path(), (CatalogTestApi.Actor) null, route.body()), 401,
                    "AUTHENTICATION_REQUIRED");
        }
        assertError(closure.raw(null, JSON_TYPE, "{\"currentPassword\":\"" + f.s1().password() + "\"}"), 401,
                "AUTHENTICATION_REQUIRED");
        assertError(closure.request(f.k(), f.s1().password()), 401, "AUTHENTICATION_REQUIRED");
        assertError(closure.progress(f.k()), 401, "AUTHENTICATION_REQUIRED");

        // The guest-tracking cookie is no user credential; its own Order still opens (positive control).
        String cookie = CheckoutApi.accessCookie(checkout.lookupGuest(f.guest().tracking(), f.guest().guestPassword()));
        var guestHeaders = Map.of("Cookie", "MW_GUEST_ORDER=" + cookie, "Content-Type", JSON_TYPE);
        assertError(api.application().send("GET", AccountClosureTestApi.CLOSURE, guestHeaders, null), 401,
                "AUTHENTICATION_REQUIRED");
        assertError(api.application().send("GET", "/api/user/me/profile", guestHeaders, null), 401,
                "AUTHENTICATION_REQUIRED");
        assertThat(checkout.trackedOrder(cookie).statusCode()).as("the guest cookie is valid for its own Order")
                .isEqualTo(200);

        assertThat(snapshot(k)).as("nothing was written").isEqualTo(before);
        var reasons = closure.sessionReasons(f.id());
        assertError(closure.refresh(f.s1()), 401, "AUTHENTICATION_REQUIRED");           // the refresh cookies
        assertError(closure.refresh(f.s2()), 401, "AUTHENTICATION_REQUIRED");
        assertThat(closure.sessionReasons(f.id())).as("no session was created or changed").isEqualTo(reasons);
        assertThat(closure.activeSessions(f.id())).isZero();
        // Positive control: an active account's token is accepted on the same routes.
        var control = closure.customer();
        assertThat(api.send("GET", "/api/user/me/profile", control.actor(), null).statusCode()).isEqualTo(200);
        view(closure.progress(control.actor()), ACTIVE, 0);
    }

    // ---- 2: one sign-in answer ----

    // IT-47-06 sign-in
    @Test
    @DisplayName("IT-47-06 sign-in by the closed account's username, mobile and email gives the same 401 as a wrong password or an unknown user, and no session")
    void signInDoesNotRevealClosedAccounts() throws Exception {
        var k = closeCustomer();
        var f = k.f();
        var other = closure.customer(AccountClosureTestApi.newMobile());
        var otherEmail = (String) closure.profile(other.actor()).get("email");
        var otherMobile = (String) closure.profile(other.actor()).get("mobile");
        var reasons = closure.sessionReasons(f.id());

        var attempts = List.of(
                login(f.s1().username(), f.s1().password()),                              // the closed username
                login(f.mobile(), f.s1().password()),                                     // the closed mobile
                login(k.email(), f.s1().password()),                                      // the closed email
                login(other.username(), WRONG),                                           // a live account, wrong password
                login("nobody_" + UUID.randomUUID().toString().substring(0, 8), WRONG));  // an unknown user
        for (var attempt : attempts) {
            assertError(attempt, 401, "AUTHENTICATION_FAILED");
            assertThat(attempt.headers().allValues("Set-Cookie")).isEmpty();
            assertThat(attempt.body()).doesNotContain("accessToken");
        }
        assertThat(attempts.stream().map(attempt -> json(attempt).keySet()).collect(Collectors.toSet()))
                .as("one body shape").hasSize(1);
        assertThat(attempts.stream().map(attempt -> attempt.headers().firstValue("Content-Type").orElse(""))
                .collect(Collectors.toSet())).as("one media type").hasSize(1);

        assertThat(closure.activeSessions(f.id())).isZero();
        assertThat(closure.sessionReasons(f.id())).as("no session was created").isEqualTo(reasons);
        // Positive control: the live account signs in by username, mobile and email with its own password.
        for (String identifier : List.of(other.username(), otherMobile, otherEmail)) {
            assertThat(login(identifier, other.password()).statusCode()).as("control sign-in").isEqualTo(200);
        }
    }

    // ---- 3: recovery, closed target, Admin ----

    // IT-47-06 recovery by an Admin
    @Test
    @DisplayName("IT-47-06 an Admin's recovery overview and check for a closed account are 404 with no check row and no code")
    void anAdminCannotRecoverAClosedAccount() throws Exception {
        var k = closeCustomer();
        var admin = closure.recoveryAdmin();
        String path = "/api/admin/users/" + k.f().id() + "/account-recovery";

        assertError(api.send("GET", path, admin.actor(), null), 404, "NOT_FOUND");
        var response = api.send("POST", path, admin.actor(), checkBody(admin));
        assertError(response, 404, "NOT_FOUND");
        assertThat(response.body()).doesNotContain("recoveryCode");
        assertThat(checkRows(k.f().id())).as("no check row").isZero();
        assertThat(closure.liveRecoveryCodes(k.f().id())).as("no code").isZero();

        // Positive control: the same two routes work for an active Customer.
        var control = closure.customer();
        assertThat(api.send("GET", "/api/admin/users/" + control.id() + "/account-recovery", admin.actor(), null)
                .statusCode()).isEqualTo(200);
        assertThat(closure.recoveryCode(admin, control.id())).isNotBlank();
        assertThat(checkRows(control.id())).isOne();
    }

    // ---- 4: recovery on a former staff account, code ended by completion ----

    // IT-47-06 recovery code ended
    @Test
    @DisplayName("IT-47-06 a code issued while closing is ended by completion: a former staff account keeps its username and gets the invalid-code answer, still !closed, no session")
    void aCodeIssuedWhileClosingIsEnded() throws Exception {
        var former = closedFormerStaff();
        var p = former.p();
        var reasons = closure.sessionReasons(p.id());
        assertThat(closure.liveRecoveryCodes(p.id())).as("the code was ended by completion (D6)").isZero();

        var answer = closure.completeRecovery(p.username(), former.code(), AccountClosureTestApi.newPassword());

        assertError(answer, 400, "RECOVERY_CODE_INVALID");
        assertThat(answer.headers().allValues("Set-Cookie")).isEmpty();
        assertThat(closure.liveRecoveryCodes(p.id())).isZero();
        closure.assertRemovedKeepingUsername(p.id(), p.username());                   // hash stays !closed, profile null
        assertThat(closure.removedData(p.id()).passwordHash()).isEqualTo(CLOSED_PASSWORD);
        assertThat(closure.sessionReasons(p.id())).as("no session was created").isEqualTo(reasons);
        assertThat(closure.activeSessions(p.id())).isZero();
        assertError(login(p.username(), p.password()), 401, "AUTHENTICATION_FAILED");
        assertRecoveryStillWorks();                                                     // positive control
    }

    // ---- 5: the D10 filter ----

    // IT-47-06 D10
    @Test
    @DisplayName("IT-47-06 D10: a live code row seeded by SQL on a closed former staff account is still the invalid-code answer, never a 500, a password or a session")
    void aSeededLiveCodeIsStillRefused() throws Exception {
        var former = closedFormerStaff();
        var p = former.p();
        var reasons = closure.sessionReasons(p.id());
        String normalized = former.code().replace("-", "");
        int updated = api.database().update("UPDATE account_recovery_checks SET code_hash = ?, "
                + "code_expires_at = now() + interval '30 minutes', completed_at = NULL "
                + "WHERE target_user_id = ? AND outcome = 'VERIFIED' AND code_hash IS NULL", sha256(normalized), p.id());
        assertThat(updated).as("exactly the ended check row was re-armed").isOne();
        assertThat(closure.liveRecoveryCodes(p.id())).as("the seeded code is live").isOne();

        var answer = closure.completeRecovery(p.username(), former.code(), AccountClosureTestApi.newPassword());

        assertError(answer, 400, "RECOVERY_CODE_INVALID");
        assertThat(closure.removedData(p.id()).passwordHash()).as("the marker is not replaced").isEqualTo(CLOSED_PASSWORD);
        assertThat(closure.sessionReasons(p.id())).as("no session was created").isEqualTo(reasons);
        assertThat(closure.activeSessions(p.id())).isZero();
        assertError(login(p.username(), p.password()), 401, "AUTHENTICATION_FAILED");
        assertRecoveryStillWorks();
    }

    // ---- 6: Customer-only account ----

    // IT-47-06 Customer-only recovery
    @Test
    @DisplayName("IT-47-06 a Customer-only closed account's old username gets only the generic invalid-code answer")
    void aCustomerOnlyAccountGetsTheGenericRefusal() throws Exception {
        var k = closeCustomer();
        var f = k.f();
        var reasons = closure.sessionReasons(f.id());

        var answer = closure.completeRecovery(f.s1().username(), CODE_FORMAT, AccountClosureTestApi.newPassword());

        assertError(answer, 400, "RECOVERY_CODE_INVALID");
        closure.assertRemoved(f.id());
        assertThat(closure.sessionReasons(f.id())).isEqualTo(reasons);
        assertError(login(f.s1().username(), f.s1().password()), 401, "AUTHENTICATION_FAILED");
        assertRecoveryStillWorks();
    }

    // ---- 7: Admin views ----

    // IT-47-06 Admin views
    @Test
    @DisplayName("IT-47-06 Admin profile search and role search omit a closed account; its profile, detail and role change are 404 and the role is unchanged")
    void adminViewsDoNotShowAClosedAccount() throws Exception {
        var admin = closure.admin();
        var k = closure.customer();
        var control = closure.customer();
        long rolesVersion = ((Number) json(api.send("GET", "/api/admin/users/" + k.id(), admin, null))
                .get("rolesVersion")).longValue();
        for (String path : List.of("/api/admin/users/profile-search", "/api/admin/users/search")) {
            assertThat(foundIds(path, k.username())).as("%s before: K is listed", path).containsExactly(k.id());
        }

        closure.closedView(closure.request(k.actor(), k.password()), k.id());

        for (String path : List.of("/api/admin/users/profile-search", "/api/admin/users/search")) {
            assertThat(foundIds(path, k.username())).as("%s: K by its old username", path).isEmpty();
            var pseudonym = api.send("POST", path, admin, Map.of("username", "closed"));
            assertThat(pseudonym.statusCode()).isEqualTo(200);
            assertThat(items(json(pseudonym), "items")).as("%s: no closed account is listed", path).isEmpty();
            assertThat(((Number) json(pseudonym).get("totalItems")).longValue()).isZero();
            assertThat(foundIds(path, control.username())).as("%s: the control is listed", path)
                    .containsExactly(control.id());
        }
        assertError(api.send("GET", "/api/admin/users/" + k.id() + "/profile", admin, null), 404, "NOT_FOUND");
        assertError(api.send("GET", "/api/admin/users/" + k.id(), admin, null), 404, "NOT_FOUND");
        var role = new LinkedHashMap<String, Object>();
        role.put("role", "MODERATOR");
        role.put("rolesVersion", rolesVersion);
        assertError(api.send("PUT", "/api/admin/users/" + k.id() + "/roles", admin, role), 404, "NOT_FOUND");
        assertThat(api.database().single("SELECT role FROM user_roles WHERE user_id = ?", String.class, k.id()))
                .as("the role is unchanged").isEqualTo("CUSTOMER");
        assertThat(api.send("GET", "/api/admin/users/" + control.id() + "/profile", admin, null).statusCode())
                .isEqualTo(200);
        var controlDetail = api.send("GET", "/api/admin/users/" + control.id(), admin, null);
        assertThat(controlDetail.statusCode()).isEqualTo(200);
        // Positive control: the same role change is accepted for an account that is not closed.
        var accepted = new LinkedHashMap<String, Object>();
        accepted.put("role", "DELIVERY_PERSON");
        accepted.put("rolesVersion", ((Number) json(controlDetail).get("rolesVersion")).longValue());
        assertThat(api.send("PUT", "/api/admin/users/" + control.id() + "/roles", admin, accepted).statusCode())
                .as("the role change route accepts an active account").isEqualTo(200);
    }

    // ---- 8: route inventories ----

    // IT-47-06 inventories
    @Test
    @DisplayName("IT-47-06 the route inventories hold no completion route and staff cannot complete someone else's closure")
    void noCompletionRouteExists() throws Exception {
        Set<String> routes = api.application().bean(HandlerMappingIntrospector.class).getHandlerMappings().stream()
                .filter(RequestMappingHandlerMapping.class::isInstance).map(RequestMappingHandlerMapping.class::cast)
                .flatMap(mapping -> mapping.getHandlerMethods().keySet().stream())
                .flatMap(info -> info.getPatternValues().stream()
                        .flatMap(path -> info.getMethodsCondition().getMethods().stream()
                                .map(method -> method.name() + " " + path)))
                .collect(Collectors.toSet());

        assertThat(routes.stream().filter(route -> route.matches("(?i).*(closure|closed|sweep).*")))
                .as("the only closure routes are Ticket 46's request and progress")
                .containsExactlyInAnyOrder("GET /api/user/me/closure", "POST /api/user/me/closure");
        assertThat(routes.stream().filter(route -> route.contains("/api/admin/users")))
                .containsExactlyInAnyOrder("POST /api/admin/users/search", "GET /api/admin/users/{userId}",
                        "PUT /api/admin/users/{userId}/roles", "POST /api/admin/users/profile-search",
                        "GET /api/admin/users/{userId}/profile", "GET /api/admin/users/{userId}/account-recovery",
                        "POST /api/admin/users/{userId}/account-recovery");

        // Staff can neither complete nor request closure for someone else: the routes do not exist or refuse them.
        var k = closure.customer();
        var order = closure.review.plain(k.actor());
        closure.requested(k);                                                           // count 1: closing, not complete
        var before = closure.fingerprint(k.id());
        for (var staff : List.of(closure.moderator, closure.admin())) {
            for (String path : List.of("/api/admin/users/" + k.id() + "/closure", "/api/staff/users/" + k.id()
                    + "/closure", "/api/user/" + k.id() + "/closure")) {
                for (String method : List.of("POST", "PUT")) {
                    assertThat(api.send(method, path, staff, AccountClosureTestApi.body(k.password())).statusCode())
                            .as("%s %s", method, path).isIn(401, 403, 404, 405);
                }
            }
            assertError(closure.request(staff, k.password()), 403, "ACCESS_DENIED");     // E1 is the Customer's own
        }
        assertThat(closure.closureState(k.id()).accountState()).isEqualTo(CLOSING);
        assertThat(closure.fingerprint(k.id())).isEqualTo(before);
        // Positive control: the account completes only when its own Order resolves and a pass runs.
        assertThat(closure.cancels.customerCancel(k.actor(), order.id()).statusCode()).isEqualTo(200);
        closure.runClosurePass();
        assertThat(closure.closureState(k.id()).accountState()).isEqualTo(CLOSED);
    }

    // ---- 9: another Customer ----

    // IT-47-06 another Customer
    @Test
    @DisplayName("IT-47-06 another Customer's token, refresh and state are unaffected when K completes")
    void anotherCustomerIsUnaffected() throws Exception {
        var control = closure.customer();                                               // K2 signs in before K completes
        var before = closure.fingerprint(control.id());
        var k = closeCustomer();

        assertError(closure.progress(k.f().k()), 401, "AUTHENTICATION_REQUIRED");
        assertThat(api.send("GET", "/api/user/me/profile", control.actor(), null).statusCode()).isEqualTo(200);
        assertThat(api.send("GET", "/api/user/me/addresses", control.actor(), null).statusCode()).isEqualTo(200);
        view(closure.progress(control.actor()), ACTIVE, 0);
        assertThat(closure.closureState(control.id())).isEqualTo(new AccountClosureTestApi.ClosureState(ACTIVE, null));
        assertThat(closure.fingerprint(control.id())).as("K's completion touched nothing of K2").isEqualTo(before);
        var refreshed = closure.refreshed(control);                                     // a 200 refresh, rotated cookie
        view(closure.progress(refreshed.actor()), ACTIVE, 0);
        assertThat(closure.closureState(control.id()).accountState()).isEqualTo(ACTIVE);
        assertThat(closure.activeSessions(control.id())).isPositive();
    }

    // ---- 10: hostile E1 bodies on an active account ----

    // IT-47-06 hostile bodies
    @Test
    @DisplayName("IT-47-06 broken JSON, text/plain and a body over 16 KiB on an active account with nothing open give the Ticket 46 answers and complete nothing")
    void hostileBodiesCompleteNothing() throws Exception {
        var k = closure.customer();                                                     // nothing open: a valid E1 would complete
        var before = closure.fingerprint(k.id());
        String marker = "closure-marker-" + UUID.randomUUID().toString().substring(0, 8);
        String body = "{\"currentPassword\":\"" + k.password() + "\"}";

        assertError(closure.send(k.actor(), "{\"currentPassword\":\"" + marker), 400, "INVALID_REQUEST");
        assertError(closure.send(k.actor(), "{\"currentPassword\":\"" + k.password() + "\"} trailing"), 400,
                "INVALID_REQUEST");
        assertError(closure.raw(k.actor(), "text/plain", body), 415, "INVALID_REQUEST");
        assertError(closure.raw(k.actor(), null, body), 415, "INVALID_REQUEST");
        String padding = marker.repeat(17 * 1024 / marker.length() + 1);
        assertThat(padding.length()).isGreaterThan(16 * 1024);
        String padded = "{\"currentPassword\":\"" + k.password() + "\",\"pad\":\"" + padding + "\"}";
        assertError(closure.raw(k.actor(), JSON_TYPE, padded), 400, "INVALID_REQUEST");
        assertError(closure.raw(null, JSON_TYPE, padded), 400, "INVALID_REQUEST");

        assertThat(closure.closedState(k.id()).accountState()).as("nothing completed").isEqualTo(ACTIVE);
        assertThat(closure.closedState(k.id()).closedAt()).isNull();
        assertThat(closure.completionAudits(k.id())).isZero();
        assertThat(closure.attempts(k.id())).isZero();
        assertThat(closure.fingerprint(k.id())).isEqualTo(before);
        // Positive control: the valid body on the same account completes it.
        closure.closedView(closure.request(k.actor(), k.password()), k.id());
        assertThat(closure.completionAudits(k.id())).isOne();
    }

    // ---- 11: response privacy ----

    // IT-47-06 responses
    @Test
    @DisplayName("IT-47-06 the E1 closed answer, every 401 and the staff detail of retained Orders hold no password, hash, token, name, email or saved address")
    void responsesHoldNoPersonalData() throws Exception {
        var k = closeCustomer();
        var f = k.f();
        var secrets = identity(k);
        var withMobile = new ArrayList<>(secrets);
        withMobile.add(f.mobile());
        var credentials = secrets.stream().filter(secret -> !secret.equals(k.fullName())
                && !secret.equals(k.email())).toList();

        assertThat(json(k.answer()).keySet()).containsExactlyInAnyOrderElementsOf(VIEW_KEYS);
        assertThat(k.answer().headers().allValues("Set-Cookie")).isEmpty();
        assertOmits(k.answer(), withMobile);
        var refused = new ArrayList<HttpResponse<String>>();
        for (var route : userRoutes(f)) refused.add(api.send(route.method(), route.path(), f.k(), route.body()));
        refused.add(closure.request(null, f.s1().password()));
        refused.add(closure.refresh(f.s1()));
        for (var response : refused) {
            assertError(response, 401, "AUTHENTICATION_REQUIRED");
            assertOmits(response, withMobile);
        }
        for (var order : f.orders()) {                                                  // the retained Orders, for staff
            var detail = checkout.staffDetail(closure.moderator, order.id());
            assertThat(detail.statusCode()).as("staff detail of a retained Order").isEqualTo(200);
            assertOmits(detail, credentials);                                         // the Order snapshot may hold contact data
            assertThat(detail.body()).doesNotContain(CLOSED_PASSWORD);
        }
        var admin = closure.admin();
        for (String path : List.of("/api/admin/users/" + f.id() + "/profile", "/api/admin/users/" + f.id())) {
            var hidden = api.send("GET", path, admin, null);
            assertError(hidden, 404, "NOT_FOUND");
            assertOmits(hidden, withMobile);
        }
        // The completion audit row names the subject by id only.
        var audit = api.database().query("SELECT r::text FROM security_audit_events r WHERE subject_user_id = ?",
                row -> row.getString(1), f.id());
        assertThat(audit).isNotEmpty();
        for (String row : audit) assertOmits("audit row", row, withMobile);
        assertThat(closure.completionAudits(f.id())).isOne();
    }

    // ---- 12: log privacy ----

    // IT-47-06 logs
    @Test
    @DisplayName("IT-47-06 the log holds no password, token, cookie, mobile, email, name, address, user id or Tracking Number, "
            + "including the fixed closure.sweep.failed line")
    void logsHoldNoPersonalData(CapturedOutput output) throws Exception {
        var k = closeCustomer();                                                        // E1 completion
        var f = k.f();
        var secrets = new ArrayList<>(identity(k));
        secrets.add(f.mobile());
        secrets.add(f.id().toString());
        secrets.addAll(k.addressLines());
        secrets.add(f.guest().tracking());
        secrets.add(f.guest().guestPassword());
        for (var order : f.orders()) secrets.add(order.tracking());

        // Everything a closed account's old credentials can do.
        for (var route : userRoutes(f)) api.send(route.method(), route.path(), f.k(), route.body());
        closure.refresh(f.s1());
        login(f.s1().username(), f.s1().password());
        login(f.mobile(), f.s1().password());
        login(k.email(), f.s1().password());
        closure.completeRecovery(f.s1().username(), CODE_FORMAT, AccountClosureTestApi.newPassword());
        var admin = closure.recoveryAdmin();
        api.send("GET", "/api/admin/users/" + f.id() + "/account-recovery", admin.actor(), null);
        api.send("POST", "/api/admin/users/" + f.id() + "/account-recovery", admin.actor(), checkBody(admin));
        api.send("GET", "/api/admin/users/" + f.id() + "/profile", closure.admin(), null);
        checkout.staffDetail(closure.moderator, f.settled().id());

        // An injected failure in one waiting account's completion: the fixed sweep line, no detail.
        var l = closure.customer();
        assertThat(closure.editName(l.actor()).statusCode()).isEqualTo(200);
        var lProfile = closure.profile(l.actor());
        var pending = closure.refunds.pendingRequest(l.actor(), closure.moderator, closure.d1);
        closure.requested(l);
        closure.resolveRefund(pending);
        secrets.addAll(List.of(l.password(), l.actor().token(), l.refreshToken(), (String) lProfile.get("mobile"),
                (String) lProfile.get("email"), (String) lProfile.get("fullName"), l.id().toString(),
                pending.order().tracking()));
        var removed = closure.removedData(l.id());
        try (var fault = notifications.withFailingUpdateTrigger("users", l.id())) {
            closure.runClosurePass();
        }
        assertThat(closure.closureState(l.id()).accountState()).as("the failed pass left it waiting").isEqualTo(CLOSING);
        assertThat(closure.removedData(l.id())).isEqualTo(removed);
        closure.runClosurePass();                                                       // trigger removed: completes
        assertThat(closure.closureState(l.id()).accountState()).isEqualTo(CLOSED);
        assertThat(closure.completionAudits(l.id())).isOne();

        assertThat(output.getAll()).as("positive control: the API log is captured")
                .contains("\"message\":\"HTTP response status=");
        assertThat(output.getAll()).as("the fixed sweep failure line, with the exception class and nothing else")
                .containsPattern("\"message\":\"closure\\.sweep\\.failed error=[A-Za-z0-9_.$]+\"");
        assertOmits("captured output", output.getAll(), secrets);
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

    /** A completed Customer: the history fixture (count 0) closed by E1, with what it held before closing. */
    private record Closed(AccountClosureTestApi.History f, String email, String fullName, String hash,
                          List<String> addressLines, HttpResponse<String> answer) {}

    private Closed closeCustomer() throws Exception {
        var f = closure.historyFixture();
        assertThat(closure.editName(f.k()).statusCode()).isEqualTo(200);
        var shown = closure.profile(f.k());
        var lines = new ArrayList<String>();
        for (var address : closure.addresses(f.k())) lines.add(String.valueOf(address.get("addressLine")));
        String hash = api.database().single("SELECT password_hash FROM users WHERE id = ?", String.class, f.id());
        assertThat(hash).startsWith("$argon2");
        var answer = closure.request(f.k(), f.s1().password());
        closure.closedView(answer, f.id());
        closure.assertRemoved(f.id());
        return new Closed(f, (String) shown.get("email"), (String) shown.get("fullName"), hash, lines, answer);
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

    /** What the completed account and its retained Orders hold, to prove that rejected calls changed nothing. */
    private List<String> snapshot(Closed k) throws Exception {
        var rows = new ArrayList<String>(closure.fingerprint(k.f().id()));
        rows.addAll(closure.retainedEvidence(k.f().id()));
        rows.add(String.valueOf(closure.removedData(k.f().id())));
        rows.add(String.valueOf(closure.closedState(k.f().id())));
        rows.add(String.valueOf(closure.sessionReasons(k.f().id())));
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

    /** The ids an Admin search finds for a username prefix. */
    private List<UUID> foundIds(String path, String username) throws Exception {
        var response = api.send("POST", path, closure.admin(), Map.of("username", username));
        assertThat(response.statusCode()).as(path).isEqualTo(200);
        return items(json(response), "items").stream().map(DiscountTestApi::id).toList();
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

    /** Positive control: an active Customer completes recovery through the same route (204). */
    private void assertRecoveryStillWorks() throws Exception {
        var control = closure.customer();
        String code = closure.recoveryCode(closure.recoveryAdmin(), control.id());
        assertThat(closure.completeRecovery(control.username(), code, AccountClosureTestApi.newPassword())
                .statusCode()).isEqualTo(204);
    }

    private static String sha256(String text) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(
                text.getBytes(StandardCharsets.US_ASCII)));
    }
}
