package bd.mediwish.auth;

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
import tools.jackson.databind.json.JsonMapper;

import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Stream;

import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.params.provider.Arguments.arguments;

/** Password sign-in by username, mobile or email, and what a signed-in User reads about themselves. */
@Tag("integration")
@Tag("security")
@ExtendWith({OutputCaptureExtension.class, AuthApi.Shared.class})
class SignInIT {
    private final AuthApi api;

    SignInIT(AuthApi api) {
        this.api = api;
    }

    @AfterEach
    void logsOmitSecrets(CapturedOutput output) {
        api.assertLogsOmitSecrets(output);
    }

    /** Every accepted sign-in is also checked against the full session contract by {@link AuthApi#session}. */
    @ParameterizedTest(name = "{0}")
    @MethodSource
    void aUserSignsInByUsernameMobileOrEmail(String identifier, Function<User, String> of) throws Exception {
        User user = api.registered();

        var session = api.session(api.login(of.apply(user), user.password()));

        assertThat(session.user()).isEqualTo(user.profile("CUSTOMER"));
        assertThat(api.sessions(user)).isOne();
        // Once is enough: the token and the profile do not depend on the identifier used.
        if (identifier.equals("username")) assertTheOwnProfileAndAClaimsOnlyToken(user, session);
    }

    static Stream<Arguments> aUserSignsInByUsernameMobileOrEmail() {
        return Stream.of(
                arguments("username", (Function<User, String>) User::username),
                arguments("username in upper case with spaces",
                        (Function<User, String>) user -> " " + user.username().toUpperCase(Locale.ROOT) + " "),
                arguments("mobile", (Function<User, String>) User::mobile),
                arguments("mobile with spaces", (Function<User, String>) user -> " " + user.mobile() + " "),
                arguments("email", (Function<User, String>) User::email),
                arguments("email in upper case", (Function<User, String>) user -> user.email().toUpperCase(Locale.ROOT)));
    }

    /** The access token names only the User and session; everything else is read from PostgreSQL per request. */
    private void assertTheOwnProfileAndAClaimsOnlyToken(User user, Session session) throws Exception {
        var profile = api.profile(session.accessToken());
        assertThat(profile.statusCode()).as("the User's own profile").isEqualTo(200);
        assertThat(json(profile)).isEqualTo(user.profile("CUSTOMER"));
        assertOmits(profile, List.of(session.accessToken(), session.refreshToken()));

        String payload = new String(Base64.getUrlDecoder().decode(session.accessToken().split("\\.")[1]),
                StandardCharsets.UTF_8);
        assertOmits("access token payload", payload, List.of(user.username(), user.mobile(), user.email(),
                user.password(), session.refreshToken(), "CUSTOMER"));
        assertThat(JsonMapper.builder().build().readValue(payload, Map.class).keySet())
                .as("identity and session claims only")
                .containsExactlyInAnyOrder("iss", "aud", "sub", "jti", "sid", "typ", "iat", "exp");
    }

    @Test
    void aWrongPasswordAndAnUnknownIdentifierFailIdenticallyWithoutASession() throws Exception {
        User user = api.registered();
        long sessions = sessionCount();

        assertRejected("a wrong password", api.login(user.username(), api.newUser().password()));
        assertRejected("an unknown username", api.login(api.newUser().username(), user.password()));
        assertRejected("a Tracking Number", api.login("MW-0000-0000", user.password()));
        assertThat(api.sessions(user)).isZero();
        assertThat(sessionCount()).as("no session row").isEqualTo(sessions);
    }

    @Test
    void anIdentifierThatIsOneUsersUsernameAndAnothersMobileSignsInNeither() throws Exception {
        User mobileOwner = api.registered();
        User usernameOwner = api.registered();
        legacyUsername(usernameOwner, mobileOwner.mobile());

        assertRejected("two Users fit: the username owner's password",
                api.login(mobileOwner.mobile(), usernameOwner.password()));
        assertRejected("two Users fit: the mobile owner's password",
                api.login(mobileOwner.mobile(), mobileOwner.password()));
        assertThat(api.sessions(usernameOwner) + api.sessions(mobileOwner)).isZero();
        api.session(api.login(usernameOwner.email(), usernameOwner.password()));
        api.session(api.login(mobileOwner.username(), mobileOwner.password()));

        User both = api.registered();
        legacyUsername(both, both.mobile());
        var session = api.session(api.login(both.mobile(), both.password()));
        assertThat(session.user()).as("one User who fits in two fields signs in").containsEntry("username", both.mobile());
    }

    /** The other refusals of the input are in {@code AuthControllerTest}. */
    @ParameterizedTest(name = "{0}")
    @MethodSource
    void anInvalidSignInRequestIsRejected(String problem, String path, String contentType, String body, int status)
            throws Exception {
        var headers = new HashMap<>(api.protectedHeaders());
        headers.put("Content-Type", contentType);

        assertError(api.post(path, headers, body), status, "INVALID_REQUEST");
    }

    static Stream<Arguments> anInvalidSignInRequestIsRejected() {
        String path = "/api/auth/login";
        String json = "application/json";
        String login = """
                {"identifier":"%s","password":"synthetic-password-value"}""";
        String valid = login.formatted("someone_1");
        return Stream.of(
                arguments("blank identifier", path, json, login.formatted(" "), 400),
                arguments("malformed JSON", path, json, "{\"identifier\":", 400),
                arguments("plain-text body", path, "text/plain", valid, 415),
                // A fixed defect: the body limit matches the route as Spring MVC does, so an encoded letter in the
                // login path cannot skip it.
                arguments("a body of 16,385 bytes on a percent-encoded login path", "/api/auth/%6Cogin", json,
                        valid + " ".repeat(16_385 - valid.length()), 400));
    }

    /** Writes a username that predates the rule that usernames contain a letter. */
    private void legacyUsername(User user, String username) throws Exception {
        assertThat(api.database().update("UPDATE users SET username = ? WHERE mobile = ?", username, user.mobile()))
                .isOne();
    }

    private long sessionCount() throws Exception {
        return api.database().single("SELECT count(*) FROM user_sessions", Long.class);
    }

    private static void assertRejected(String attempt, HttpResponse<String> response) {
        assertThat(response.statusCode()).as(attempt).isEqualTo(401);
        assertError(response, 401, "AUTHENTICATION_FAILED");
        assertThat(response.headers().allValues("Set-Cookie")).as(attempt).isEmpty();
    }
}
