package bd.mediwish.auth;

import bd.mediwish.auth.AuthApi.User;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.net.http.HttpResponse;
import java.sql.SQLException;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.stream.Stream;

import static bd.mediwish.auth.AuthApi.JSON_CONTENT;
import static bd.mediwish.auth.AuthApi.registration;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.params.provider.Arguments.arguments;

@Tag("integration")
@Tag("contract")
@Tag("security")
@Tag("regression")
@ExtendWith({OutputCaptureExtension.class, AuthApi.Shared.class})
class RegistrationIT {
    private static final String REGISTER = "/api/auth/register";

    private final AuthApi api;

    RegistrationIT(AuthApi api) {
        this.api = api;
    }

    @AfterEach
    void logsOmitSecrets(CapturedOutput output) {
        api.assertLogsOmitSecrets(output);
    }

    /** The extra role fields are ignored, and Users without an email register, sign in and read no email. */
    @Test
    void registrationStoresTheNormalizedUserWithAnArgon2idVerifierAndOnlyTheCustomerRole() throws Exception {
        User user = api.newUser();
        String body = """
                {"username":" %s ","mobile":" %s ","email":" %s ","password":"%s",\
                "role":"ADMIN","roles":["ADMIN","DELIVERY_PERSON"]}
                """.formatted(user.username().toUpperCase(Locale.ROOT), user.mobile(),
                user.email().toUpperCase(Locale.ROOT), user.password());

        var response = api.post(REGISTER, JSON_CONTENT, body);

        assertThat(response.statusCode()).as("registration").isEqualTo(201);
        assertThat(json(response)).as("the normalized identifiers only").isEqualTo(Map.of("username", user.username(),
                "mobile", user.mobile(), "email", user.email()));
        String verifier = api.track(api.database().single(
                "SELECT password_hash FROM users WHERE mobile = ?", String.class, user.mobile()));
        assertThat(verifier.startsWith("$argon2id$v=19$m=19456,t=2,p=1$")).as("the stored verifier format").isTrue();
        assertThat(verifier.contains(user.password())).as("the verifier contains the password").isFalse();
        assertThat(roles(user)).as("caller-supplied roles are ignored").containsExactly("CUSTOMER");

        User first = api.register(api.newUserWithoutEmail());
        User second = api.register(api.newUserWithoutEmail());
        for (User without : List.of(first, second)) {
            var session = api.signIn(without);
            assertThat(session.user()).as("signing in without an email").isEqualTo(without.profile("CUSTOMER"));
            assertThat(json(api.profileOf(session.accessToken()))).as("the empty email")
                    .containsEntry("email", null).containsEntry("mobile", without.mobile());
        }
    }

    /** The input rules themselves are in {@code UserServiceTest}; these two rows prove the wiring. */
    @ParameterizedTest(name = "{0}")
    @MethodSource
    void invalidRegistrationIsRejectedWithoutCreatingAUser(String rule, String body) throws Exception {
        long users = userCount();

        assertError(api.post(REGISTER, JSON_CONTENT, body), 400, "INVALID_REQUEST");
        assertThat(userCount()).isEqualTo(users);
    }

    static Stream<Arguments> invalidRegistrationIsRejectedWithoutCreatingAUser() {
        return Stream.of(
                arguments("mobile shorter than 11 digits", """
                        {"username":"valid_name","mobile":"0170000000","email":"a@example.test",\
                        "password":"synthetic-registration"}"""),
                arguments("malformed JSON", "{\"username\":"));
    }

    /**
     * A second registration that shares only this identifier is refused, in another letter case too, and of two racing
     * registrations of a new value one wins. The database index refuses the email by itself.
     */
    @ParameterizedTest
    @ValueSource(strings = {"username", "mobile", "email"})
    void aTakenUsernameMobileOrEmailIsRejectedAsADuplicate(String taken) throws Exception {
        User owner = api.registered();
        User clash = sharing(taken, owner, api.newUser());
        long users = userCount();

        assertError(api.post(REGISTER, JSON_CONTENT, registration(clash)), 409, "DUPLICATE_USER");
        assertThat(userCount()).as("no User is created").isEqualTo(users);
        assertThat(api.session(api.login(owner.email(), owner.password())).user()).isEqualTo(owner.profile("CUSTOMER"));

        User first = api.newUser();
        User second = sharing(taken, first, api.newUser());
        var responses = AuthApi.race(() -> api.post(REGISTER, JSON_CONTENT, registration(first)),
                () -> api.post(REGISTER, JSON_CONTENT, registration(second)));

        assertThat(responses).as("racing registrations").extracting(HttpResponse::statusCode)
                .containsExactlyInAnyOrder(201, 409);
        assertError(responses.stream().filter(response -> response.statusCode() == 409).findFirst().orElseThrow(),
                409, "DUPLICATE_USER");
        String value = taken.equals("username") ? first.username()
                : taken.equals("mobile") ? first.mobile() : first.email();
        assertThat(api.database().single("SELECT count(*) FROM users WHERE " + taken + " = ?", Long.class, value))
                .as("one User holds the raced " + taken).isOne();

        if (taken.equals("email")) {
            User other = api.registered();
            assertThatThrownBy(() -> api.database().update("UPDATE users SET email = upper(?) WHERE mobile = ?",
                    owner.email(), other.mobile()))
                    .as("the database refuses an email that differs only in case")
                    .isInstanceOfSatisfying(SQLException.class,
                            error -> assertThat(error.getSQLState()).isEqualTo("23505"));
        }
    }

    /** {@code other} with one identifier of {@code owner}, written differently where the server ignores the case. */
    private static User sharing(String field, User owner, User other) {
        return switch (field) {
            case "username" -> new User(" " + owner.username().toUpperCase(Locale.ROOT) + " ", other.mobile(),
                    other.email(), other.password());
            case "mobile" -> new User(other.username(), owner.mobile(), other.email(), other.password());
            default -> new User(other.username(), other.mobile(), owner.email().toUpperCase(Locale.ROOT),
                    other.password());
        };
    }

    private List<String> roles(User user) throws Exception {
        return api.database().query("SELECT role FROM user_roles WHERE user_id = ?", row -> row.getString(1),
                api.userId(user));
    }

    private long userCount() throws Exception {
        return api.database().single("SELECT count(*) FROM users", Long.class);
    }
}
