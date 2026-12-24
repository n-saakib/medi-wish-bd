package bd.mediwish.auth;

import bd.mediwish.auth.AuthApi.Generation;
import bd.mediwish.auth.AuthApi.Session;
import bd.mediwish.auth.AuthApi.User;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.net.http.HttpResponse;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.function.Function;
import java.util.stream.Stream;

import static bd.mediwish.auth.AuthApi.ALLOWED_ORIGIN;
import static bd.mediwish.auth.AuthApi.assertRefreshCookieCleared;
import static bd.mediwish.auth.AuthApi.race;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.params.provider.Arguments.arguments;

/**
 * Sessions through the production filter chain, including its CSRF and CORS checks: refresh, rotation, replay, logout,
 * Bearer placement, and racing requests on one session that only PostgreSQL row locks serialize.
 */
@Tag("integration")
@Tag("security")
@ExtendWith({OutputCaptureExtension.class, AuthApi.Shared.class})
class SessionIT {
    private static final String REFRESH = "/api/auth/refresh";
    private static final String LOGOUT = "/api/auth/logout";
    private static final String PROFILE = "/api/user/me";
    private static final String DISALLOWED_ORIGIN = "https://evil.example.test";

    private final AuthApi api;

    SessionIT(AuthApi api) {
        this.api = api;
    }

    @AfterEach
    void logsOmitSecrets(CapturedOutput output) {
        api.assertLogsOmitSecrets(output);
    }

    @Test
    void refreshRotatesBothTokensAndConsumesThePresentedGeneration() throws Exception {
        User user = api.registered();
        Session initial = api.signIn(user);

        Session rotated = api.session(api.refresh(initial.refreshToken()));

        assertThat(rotated.accessToken()).isNotEqualTo(initial.accessToken());
        assertThat(rotated.refreshToken()).isNotEqualTo(initial.refreshToken());
        assertThat(rotated.user()).isEqualTo(user.profile("CUSTOMER"));
        assertThat(api.generations(user)).containsExactly(new Generation(0, true), new Generation(1, false));
        assertThat(api.profile(rotated.accessToken()).statusCode()).isEqualTo(200);

        var withoutOrigin = new HashMap<>(api.protectedHeaders(rotated.refreshToken()));
        withoutOrigin.remove("Origin");
        api.session(api.post(REFRESH, withoutOrigin, null));
    }

    /**
     * A1: every refresh cookie that is sent but unusable gets the one generic 401 and is cleared; with no cookie at all
     * the answer is a quiet 204 that sets nothing.
     */
    @ParameterizedTest(name = "{0}")
    @MethodSource
    void aRejectedRefreshCookieIsClearedWithoutConsumingTheSession(String cookie, Function<String, String[]> sent)
            throws Exception {
        User user = api.registered();
        Session session = api.signIn(user);
        String[] cookies = sent.apply(session.refreshToken());

        var response = api.refresh(cookies);

        if (cookies.length == 0) {
            assertThat(response.statusCode()).isEqualTo(204);
            assertThat(response.body()).isEmpty();
            assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        } else {
            assertError(response, 401, "AUTHENTICATION_REQUIRED");
            assertRefreshCookieCleared(response);
        }
        assertThat(api.generations(user)).containsExactly(new Generation(0, false));
        api.session(api.refresh(session.refreshToken()));
    }

    static Stream<Arguments> aRejectedRefreshCookieIsClearedWithoutConsumingTheSession() {
        return Stream.of(
                arguments("empty", (Function<String, String[]>) valid -> new String[]{""}),
                arguments("longer than 4096 characters",
                        (Function<String, String[]>) valid -> new String[]{"a".repeat(4097)}),
                arguments("well-formed but never issued",
                        (Function<String, String[]>) valid -> new String[]{"A".repeat(43)}),
                arguments("one character altered", (Function<String, String[]>) valid -> new String[]{altered(valid)}),
                arguments("truncated",
                        (Function<String, String[]>) valid -> new String[]{valid.substring(0, valid.length() / 2)}),
                arguments("the valid value sent twice", (Function<String, String[]>) valid -> new String[]{valid, valid}),
                arguments("the valid value and another",
                        (Function<String, String[]>) valid -> new String[]{valid, altered(valid)}),
                arguments("no cookie at all", (Function<String, String[]>) valid -> new String[0]));
    }

    /** Also covers a retry after a lost refresh response, which the server cannot tell from a replay. */
    @Test
    void replayingAConsumedRefreshCookieRevokesTheWholeSession() throws Exception {
        User user = api.registered();
        Session initial = api.signIn(user);
        Session rotated = api.session(api.refresh(initial.refreshToken()));

        var replay = api.refresh(initial.refreshToken());

        assertError(replay, 401, "AUTHENTICATION_REQUIRED");
        assertRefreshCookieCleared(replay);
        assertThat(api.generations(user)).containsExactly(new Generation(0, true), new Generation(1, false));
        assertThat(api.revoked(user, RevocationReason.REFRESH_REPLAY)).isOne();
        assertError(api.profile(rotated.accessToken()), 401, "AUTHENTICATION_REQUIRED");
        assertError(api.refresh(rotated.refreshToken()), 401, "AUTHENTICATION_REQUIRED");
    }

    @Test
    void anExpiredSessionRejectsItsAccessAndRefreshTokens() throws Exception {
        User user = api.registered();
        Session session = api.signIn(user);
        assertThat(api.database().update("UPDATE user_sessions SET expires_at = now() - interval '1 day' WHERE id = ?",
                api.sessionId(user))).isOne();

        assertError(api.profile(session.accessToken()), 401, "AUTHENTICATION_REQUIRED");
        var refresh = api.refresh(session.refreshToken());
        assertError(refresh, 401, "AUTHENTICATION_REQUIRED");
        assertRefreshCookieCleared(refresh);
    }

    @Test
    void anExpiredAccessTokenIsRejectedWhileItsSessionStillRefreshes() throws Exception {
        User user = api.registered();
        Session session = api.signIn(user);
        var properties = api.app().bean(AuthProperties.class);
        var userId = api.userId(user);
        var sessionId = api.sessionId(user);
        Function<Duration, String> issuedBefore = age -> new JwtAccessTokenCodec(properties,
                Clock.offset(Clock.systemUTC(), age.negated())).issue(userId, sessionId).token();
        String live = api.track(issuedBefore.apply(properties.accessTokenLifetime().minusMinutes(1)));
        String expired = api.track(issuedBefore.apply(properties.accessTokenLifetime().plusSeconds(1)));

        // The control differs from the expired token only in its age.
        assertThat(api.profile(live).statusCode()).isEqualTo(200);
        var refused = api.profile(expired);
        assertError(refused, 401, "AUTHENTICATION_REQUIRED");
        assertThat(refused.headers().allValues("WWW-Authenticate")).containsExactly("Bearer");

        assertThat(api.profile(api.session(api.refresh(session.refreshToken())).accessToken()).statusCode()).isEqualTo(200);
    }

    @Test
    void refreshForAUserWhoCanNoLongerSignInIsRejectedAndRevokesTheSession() throws Exception {
        User user = api.registered();
        Session session = api.signIn(user);
        api.database().update("UPDATE users SET password_hash = 'not-an-argon2-verifier' WHERE mobile = ?",
                user.mobile());

        var refresh = api.refresh(session.refreshToken());

        assertError(refresh, 401, "AUTHENTICATION_REQUIRED");
        assertRefreshCookieCleared(refresh);
        assertThat(api.revoked(user, RevocationReason.USER_UNAVAILABLE)).isOne();
    }

    @Test
    void aRotationThatFailsAtCommitLeavesThePresentedCookieUsable() throws Exception {
        User user = api.registered();
        Session initial = api.signIn(user);

        HttpResponse<String> failed;
        try (var failure = api.failCommitsWhere("user_session_refresh_tokens", "INSERT",
                "NEW.session_id = '" + api.sessionId(user) + "'::uuid")) {
            failed = api.refresh(initial.refreshToken());
        }

        assertError(failed, 500, "INTERNAL_ERROR");
        assertThat(failed.headers().allValues("Set-Cookie")).isEmpty();
        assertThat(api.generations(user)).containsExactly(new Generation(0, false));
        api.session(api.refresh(initial.refreshToken()));
        assertThat(api.generations(user)).containsExactly(new Generation(0, true), new Generation(1, false));
    }

    @Test
    void logoutRevokesEverySessionThatDuplicatedCookiesName() throws Exception {
        User user = api.registered();
        Session first = api.signIn(user);
        Session second = api.signIn(user);

        assertLoggedOut("both cookies", api.logout(first.refreshToken(), second.refreshToken()));
        assertThat(api.revoked(user, RevocationReason.LOGOUT)).isEqualTo(2);
        List<Timestamp> revoked = revocationTimes(user);
        assertLoggedOut("the same cookies again", api.logout(first.refreshToken(), second.refreshToken()));
        assertLoggedOut("no cookie", api.logout());

        assertThat(api.revoked(user, RevocationReason.LOGOUT)).isEqualTo(2);
        assertThat(revocationTimes(user)).as("each session is revoked once").isEqualTo(revoked);
        assertThat(api.sessions(user)).isEqualTo(2);
        assertThat(api.generations(user)).containsExactly(new Generation(0, false), new Generation(0, false));
        for (Session session : List.of(first, second)) {
            assertError(api.profile(session.accessToken()), 401, "AUTHENTICATION_REQUIRED");
            assertError(api.refresh(session.refreshToken()), 401, "AUTHENTICATION_REQUIRED");
        }
    }

    /** The commit fails only once both revocations are visible; committing each one alone would revoke the first. */
    @Test
    void aLogoutThatFailsAtCommitKeepsEverySessionActiveAndCanBeRetried() throws Exception {
        User user = api.registered();
        Session first = api.signIn(user);
        Session second = api.signIn(user);

        HttpResponse<String> failed;
        try (var failure = api.failCommitsWhere("user_sessions", "UPDATE",
                "NEW.revoked_at IS NOT NULL AND (SELECT count(*) FROM user_sessions WHERE user_id = NEW.user_id "
                        + "AND revoked_at IS NOT NULL) > 1")) {
            failed = api.logout(first.refreshToken(), second.refreshToken());
        }

        assertError(failed, 500, "INTERNAL_ERROR");
        assertThat(api.revoked(user, RevocationReason.LOGOUT)).isZero();
        assertThat(api.profile(first.accessToken()).statusCode()).isEqualTo(200);
        assertThat(api.profile(second.accessToken()).statusCode()).isEqualTo(200);
        assertThat(api.logout(first.refreshToken(), second.refreshToken()).statusCode()).isEqualTo(204);
        assertThat(api.revoked(user, RevocationReason.LOGOUT)).isEqualTo(2);
    }

    @ParameterizedTest(name = "{0} {1}")
    @MethodSource
    void aMissingOrMismatchedCsrfTokenIsDeniedAndChangesNothing(String route, String problem,
                                                                 Function<Map<String, String>, Map<String, String>> tamper)
            throws Exception {
        User user = api.registered();
        Session session = api.signIn(user);

        var response = api.post(route, tamper.apply(new HashMap<>(api.protectedHeaders(session.refreshToken()))), null);

        assertError(response, 403, "ACCESS_DENIED");
        assertUnchanged(user, session, response);
    }

    static Stream<Arguments> aMissingOrMismatchedCsrfTokenIsDeniedAndChangesNothing() {
        Function<Map<String, String>, Map<String, String>> noHeader = headers -> {
            headers.remove("X-XSRF-TOKEN");
            return headers;
        };
        Function<Map<String, String>, Map<String, String>> wrongHeader = headers -> {
            headers.put("X-XSRF-TOKEN", "a-different-csrf-value");
            return headers;
        };
        Function<Map<String, String>, Map<String, String>> noCookie = headers -> {
            headers.put("Cookie", headers.get("Cookie").replaceAll("; XSRF-TOKEN=[^;]*", ""));
            return headers;
        };
        Function<Map<String, String>, Map<String, String>> neitherCookieNorToken = headers -> {
            headers.remove("Cookie");
            headers.remove("X-XSRF-TOKEN");
            return headers;
        };
        return Stream.of(REFRESH, LOGOUT).flatMap(route -> Stream.of(
                arguments(route, "without the CSRF header", noHeader),
                arguments(route, "with a CSRF header that differs from the cookie", wrongHeader),
                arguments(route, "without the CSRF cookie", noCookie),
                arguments(route, "without any cookie or CSRF token", neitherCookieNorToken)));
    }

    @Test
    void onlyTheConfiguredOriginMaySendCredentials() throws Exception {
        var preflight = api.send("OPTIONS", REFRESH, Map.of("Origin", ALLOWED_ORIGIN,
                "Access-Control-Request-Method", "POST",
                "Access-Control-Request-Headers", "content-type,x-xsrf-token"), null);
        assertThat(preflight.statusCode()).isEqualTo(200);
        assertThat(preflight.headers().firstValue("Access-Control-Allow-Origin")).hasValue(ALLOWED_ORIGIN);
        assertThat(preflight.headers().firstValue("Access-Control-Allow-Credentials")).hasValue("true");
        assertThat(preflight.headers().firstValue("Access-Control-Allow-Methods").orElseThrow()).contains("POST");
        assertThat(preflight.headers().firstValue("Access-Control-Allow-Headers").orElseThrow()
                .toLowerCase(Locale.ROOT)).contains("content-type", "x-xsrf-token");

        User user = api.registered();
        Session session = api.signIn(user);
        for (String route : List.of(REFRESH, LOGOUT)) {
            var headers = new HashMap<>(api.protectedHeaders(session.refreshToken()));
            headers.put("Origin", DISALLOWED_ORIGIN);

            var response = api.post(route, headers, null);

            assertThat(response.statusCode()).as("another origin on " + route).isEqualTo(403);
            assertError(response, 403, "ACCESS_DENIED");
            assertThat(response.headers().firstValue("Access-Control-Allow-Origin")).as(route).isEmpty();
            assertUnchanged(user, session, response);
        }
    }

    /** A token is read from the Authorization header only, so one placed elsewhere leaves the request anonymous. */
    @ParameterizedTest(name = "{0}")
    @MethodSource
    void aRequestWithoutAUsableBearerTokenIsChallengedForOne(String problem, Function<String, String> path,
                                                             Function<String, Map<String, String>> headers)
            throws Exception {
        String token = api.signIn(api.registered()).accessToken();

        assertChallenged(api.send("GET", path.apply(token), headers.apply(token), null));
    }

    static Stream<Arguments> aRequestWithoutAUsableBearerTokenIsChallengedForOne() {
        Function<String, String> profile = token -> PROFILE;
        return Stream.of(
                arguments("no Authorization header", profile, headers(Map.of())),
                arguments("Basic credentials", profile,
                        headers(Map.of("Authorization", "Basic c3ludGhldGljOnN5bnRoZXRpYw=="))),
                arguments("a Bearer value that is not a token", profile,
                        headers(Map.of("Authorization", "Bearer guest-order-password-91c"))),
                arguments("an empty Bearer value", profile, headers(Map.of("Authorization", "Bearer "))),
                arguments("an oversized Bearer value", profile,
                        headers(Map.of("Authorization", "Bearer " + "a".repeat(8192)))),
                arguments("a refresh cookie instead of a Bearer token", profile,
                        headers(Map.of("Cookie", "MW_REFRESH=" + "A".repeat(43)))),
                arguments("a valid token in the query string",
                        (Function<String, String>) token -> PROFILE + "?access_token=" + token, headers(Map.of())),
                arguments("a valid token in a cookie", profile,
                        (Function<String, Map<String, String>>) token -> Map.of("Cookie", "access_token=" + token)));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource
    void anAccessTokenIsRejectedOnceItsUserOrItsOwnSessionNoLongerAllowsIt(String change, TokenChange apply)
            throws Exception {
        User user = api.registered();
        Session session = api.signIn(user);

        String token = apply.to(api, user, session);

        assertChallenged(api.profile(token));
    }

    static Stream<Arguments> anAccessTokenIsRejectedOnceItsUserOrItsOwnSessionNoLongerAllowsIt() {
        return Stream.of(
                arguments("the User is deleted", (TokenChange) (api, user, session) -> {
                    assertThat(api.database().update("DELETE FROM users WHERE mobile = ?", user.mobile())).isOne();
                    return session.accessToken();
                }),
                arguments("the User can no longer sign in", (TokenChange) (api, user, session) -> {
                    api.database().update("UPDATE users SET password_hash = 'not-an-argon2-verifier' WHERE mobile = ?",
                            user.mobile());
                    return session.accessToken();
                }),
                arguments("a signed token names one User and another User's session",
                        (TokenChange) (api, user, session) -> {
                            User other = api.registered();
                            api.signIn(other);
                            return api.track(api.app().bean(AccessTokenCodec.class)
                                    .issue(api.userId(user), api.sessionId(other)).token());
                        }));
    }

    /** Changes something behind a signed-in User and returns the token to present. */
    private interface TokenChange {
        String to(AuthApi api, User user, Session session) throws Exception;
    }

    /**
     * A separate transaction holds the refresh-token row, so both requests provably wait on its lock before either
     * can read it; once it is released exactly one rotates and the other sees a consumed cookie, a replay.
     */
    @Test
    void twoRefreshesOfOneCookieWaitOnItsRowLockAndOnlyOneRotates() throws Exception {
        User user = api.registered();
        Session initial = api.signIn(user);
        api.csrf();

        List<HttpResponse<String>> responses;
        try (var executor = Executors.newVirtualThreadPerTaskExecutor();
             var holder = api.database().connect()) {
            holder.setAutoCommit(false);
            try (var lock = holder.prepareStatement("SELECT t.id FROM user_session_refresh_tokens t "
                    + "JOIN user_sessions s ON s.id = t.session_id WHERE s.id = ? FOR UPDATE OF t")) {
                lock.setObject(1, api.sessionId(user));
                lock.executeQuery().close();
            }
            List<Future<HttpResponse<String>>> refreshes = List.of(
                    executor.submit(() -> api.refresh(initial.refreshToken())),
                    executor.submit(() -> api.refresh(initial.refreshToken())));
            awaitBackendsWaitingOnTheRefreshTokenLock(2);
            holder.commit();
            responses = List.of(refreshes.get(0).get(20, TimeUnit.SECONDS), refreshes.get(1).get(20, TimeUnit.SECONDS));
        }

        assertThat(responses).extracting(HttpResponse::statusCode).containsExactlyInAnyOrder(200, 401);
        HttpResponse<String> replay = responses.stream().filter(response -> response.statusCode() == 401)
                .findFirst().orElseThrow();
        assertError(replay, 401, "AUTHENTICATION_REQUIRED");
        assertRefreshCookieCleared(replay);
        Session winner = api.session(responses.stream().filter(response -> response.statusCode() == 200)
                .findFirst().orElseThrow());
        assertThat(api.generations(user)).containsExactly(new Generation(0, true), new Generation(1, false));
        assertThat(api.revoked(user, RevocationReason.REFRESH_REPLAY)).isOne();
        assertError(api.profile(winner.accessToken()), 401, "AUTHENTICATION_REQUIRED");
        assertError(api.refresh(winner.refreshToken()), 401, "AUTHENTICATION_REQUIRED");
    }

    /** Whichever wins, the family ends revoked by logout with no extra session and at most one new generation. */
    @Test
    void logoutRacingARefreshLeavesTheSessionRevoked() throws Exception {
        User user = api.registered();
        Session initial = api.signIn(user);

        var responses = race(() -> api.refresh(initial.refreshToken()), () -> api.logout(initial.refreshToken()));

        HttpResponse<String> refresh = responses.get(0);
        assertThat(responses.get(1).statusCode()).isEqualTo(204);
        assertRefreshCookieCleared(responses.get(1));
        assertThat(api.revoked(user, RevocationReason.LOGOUT)).isOne();
        assertThat(api.sessions(user)).isOne();
        assertError(api.profile(initial.accessToken()), 401, "AUTHENTICATION_REQUIRED");
        if (refresh.statusCode() == 200) {
            Session rotated = api.session(refresh);
            assertThat(api.generations(user)).containsExactly(new Generation(0, true), new Generation(1, false));
            assertError(api.profile(rotated.accessToken()), 401, "AUTHENTICATION_REQUIRED");
            assertError(api.refresh(rotated.refreshToken()), 401, "AUTHENTICATION_REQUIRED");
        } else {
            assertError(refresh, 401, "AUTHENTICATION_REQUIRED");
            assertThat(api.generations(user)).containsExactly(new Generation(0, false));
        }
    }

    /** Logout revokes duplicated cookies in a fixed order, so opposite cookie orders cannot deadlock. */
    @Test
    void logoutsNamingTwoSessionsInOppositeOrdersBothSucceed() throws Exception {
        User user = api.registered();
        Session first = api.signIn(user);
        Session second = api.signIn(user);

        var responses = race(() -> api.logout(first.refreshToken(), second.refreshToken()),
                () -> api.logout(second.refreshToken(), first.refreshToken()));

        assertThat(responses).extracting(HttpResponse::statusCode).containsExactly(204, 204);
        assertThat(api.revoked(user, RevocationReason.LOGOUT)).isEqualTo(2);
        assertError(api.profile(first.accessToken()), 401, "AUTHENTICATION_REQUIRED");
        assertError(api.profile(second.accessToken()), 401, "AUTHENTICATION_REQUIRED");
    }

    /**
     * A refresh locks its token before the session, so a logout presenting that token plus an older generation of
     * the same family must not wait on the token: it locks only the session and ends while the refresh holds the token.
     */
    @Test
    void logoutOfTwoGenerationsOfOneFamilyDoesNotWaitOnARefreshHoldingTheNewerToken() throws Exception {
        User user = api.registered();
        Session initial = api.signIn(user);
        Session rotated = api.session(api.refresh(initial.refreshToken()));

        HttpResponse<String> logout;
        try (var executor = Executors.newVirtualThreadPerTaskExecutor();
             var refreshInFlight = api.database().connect()) {
            refreshInFlight.setAutoCommit(false);
            try (var lock = refreshInFlight.prepareStatement(
                    "SELECT id FROM user_session_refresh_tokens WHERE session_id = ? AND generation = 1 FOR UPDATE")) {
                lock.setObject(1, api.sessionId(user));
                lock.executeQuery().close();
            }
            logout = executor.submit(() -> api.logout(initial.refreshToken(), rotated.refreshToken()))
                    .get(20, TimeUnit.SECONDS);
            refreshInFlight.rollback();
        }

        assertThat(logout.statusCode()).isEqualTo(204);
        assertThat(api.revoked(user, RevocationReason.LOGOUT)).isOne();
        assertError(api.refresh(rotated.refreshToken()), 401, "AUTHENTICATION_REQUIRED");
    }

    /** Polls pg_locks until the given number of this role's backends wait, ungranted, on a refresh-token query. */
    private void awaitBackendsWaitingOnTheRefreshTokenLock(int expected) throws SQLException, InterruptedException {
        long deadline = System.nanoTime() + Duration.ofSeconds(2).toNanos();
        long waiting;
        do {
            waiting = api.database().single("SELECT count(DISTINCT l.pid) FROM pg_locks l "
                    + "JOIN pg_stat_activity a ON a.pid = l.pid WHERE NOT l.granted "
                    + "AND a.datname = current_database() AND a.usename = current_user "
                    + "AND a.query LIKE '%user_session_refresh_tokens%'", Long.class);
            if (waiting == expected) return;
            Thread.sleep(10);
        } while (System.nanoTime() < deadline);
        throw new AssertionError("expected " + expected + " refreshes waiting on the row lock but saw " + waiting);
    }

    private List<Timestamp> revocationTimes(User user) throws Exception {
        return api.database().query("SELECT revoked_at FROM user_sessions WHERE user_id = ? ORDER BY created_at",
                row -> row.getTimestamp(1), api.userId(user));
    }

    /** The denied request neither rotated, revoked nor cleared anything: the session still works. */
    private void assertUnchanged(User user, Session session, HttpResponse<String> response) throws Exception {
        assertThat(response.headers().allValues("Set-Cookie")).noneMatch(cookie -> cookie.startsWith("MW_REFRESH="));
        assertThat(api.generations(user)).containsExactly(new Generation(0, false));
        assertThat(api.profile(session.accessToken()).statusCode()).isEqualTo(200);
    }

    private static void assertLoggedOut(String sent, HttpResponse<String> response) {
        assertThat(response.statusCode()).as(sent).isEqualTo(204);
        assertRefreshCookieCleared(response);
    }

    private static void assertChallenged(HttpResponse<String> response) {
        assertError(response, 401, "AUTHENTICATION_REQUIRED");
        assertThat(response.headers().allValues("WWW-Authenticate")).containsExactly("Bearer");
    }

    private static Function<String, Map<String, String>> headers(Map<String, String> fixed) {
        return token -> fixed;
    }

    private static String altered(String value) {
        return (value.charAt(0) == 'A' ? "B" : "A") + value.substring(1);
    }
}
