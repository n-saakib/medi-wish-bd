package bd.mediwish.auth;

import bd.mediwish.auth.AuthApi.User;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.stream.IntStream;
import java.util.stream.Stream;

import static bd.mediwish.auth.AccountRecoveryIT.wrongCode;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 77: the sign-in, registration and recovery limits through HTTP and PostgreSQL. Every request comes from
 * 127.0.0.1 and windows live in process memory, so each case restarts this class's own application (empty counters)
 * with only the limit under test lowered. Users and recovery codes are seeded once, before any limit is lowered. A new
 * window is covered by the unit tests only.
 */
@Tag("integration")
@Tag("security")
@Tag("regression")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@ExtendWith(OutputCaptureExtension.class)
class PublicAuthLimitIT {
    private static final String LIMITS = "app.auth.attempt-limits.";

    private final AuthApi api = AuthApi.start();
    private User userA;
    private User userB;
    private User userC;
    private User taken;
    private User recoveringOne;
    private User recoveringTwo;
    private String codeOne;
    private String codeTwo;

    @BeforeAll
    void seed() throws Exception {
        userA = api.registered();
        userB = api.registered();
        userC = api.registered();
        taken = api.registered();
        recoveringOne = api.registered();
        recoveringTwo = api.registered();
        var admin = api.signedInAdmin();
        codeOne = api.issueRecoveryCode(admin, recoveringOne);
        codeTwo = api.issueRecoveryCode(admin, recoveringTwo);
    }

    @AfterAll
    void close() throws Exception {
        api.close();
    }

    @AfterEach
    void logsOmitSecrets(CapturedOutput output) {
        api.assertLogsOmitSecrets(output);
    }

    @Test
    @Tag("sanity")
    void oneIdentifierFromOneAddressIsRefusedAfterItsFailuresEvenWithTheRightPassword(CapturedOutput output)
            throws Exception {
        limits(3, 1000, 1000, 1000);
        for (int attempt = 0; attempt < 4; attempt++) api.signIn(userA);

        String upperCase = api.track(userA.username().toUpperCase(Locale.ROOT));
        assertWrong(api.login(userA.username(), api.newPassword()));
        // A success gives back only its own slot, so the three failures around it are all counted.
        api.signIn(userA);
        assertWrong(api.login(" " + upperCase + " ", api.newPassword()));
        assertWrong(api.login(userA.username(), api.newPassword()));

        // newUser() tracks the unknown identifier, as it does every value it creates.
        String unknown = api.newUser().username();
        var tables = api.tableHashes();
        int logged = output.getAll().length();
        assertLimited(api.login(userA.username(), userA.password()));
        assertLimited(api.login(" " + upperCase + " ", userA.password()));
        for (int attempt = 0; attempt < 3; attempt++) assertWrong(api.login(unknown, userA.password()));
        assertLimited(api.login(unknown, userA.password()));
        assertThat(api.tableHashes()).isEqualTo(tables);
        String since = output.getAll().substring(logged);
        assertThat(since).contains("HTTP response status=429");
        assertOmits("captured output", since, List.of(userA.username(), upperCase, unknown, "127.0.0.1"));

        api.signIn(userB);

        // Parallel guesses of one mobile number, half typed in Bengali digits: both spellings share one counter.
        String bengali = api.track(bengaliDigits(userC.mobile()));
        String guess = api.newPassword();
        var responses = atOnce(IntStream.range(0, 10).<Callable<HttpResponse<String>>>mapToObj(call ->
                () -> api.login(call % 2 == 0 ? userC.mobile() : bengali, guess)).toList());
        assertThat(responses).extracting(HttpResponse::statusCode)
                .containsExactlyInAnyOrder(401, 401, 401, 429, 429, 429, 429, 429, 429, 429);
        for (var response : responses) {
            if (response.statusCode() == 429) assertLimited(response);
            else assertWrong(response);
        }
    }

    @Test
    void oneAddressIsRefusedAfterItsFailuresOnAnyIdentifier() throws Exception {
        limits(1000, 3, 1000, 1000);
        for (int attempt = 0; attempt < 4; attempt++) api.signIn(userA);

        assertWrong(api.login(userA.username(), api.newPassword()));
        assertWrong(api.login(api.newUser().username(), userA.password()));
        assertWrong(api.login(api.newUser().username(), userA.password()));

        assertLimited(api.login(userB.username(), userB.password()));
        assertLimited(api.login(api.newUser().username(), userB.password()));
    }

    @Test
    void everyRegistrationFromOneAddressCountsAndARefusalDoesNotRevealATakenUsername() throws Exception {
        limits(1000, 1000, 4, 1000);
        User fresh = api.newUser();
        var duplicate = new User(taken.username(), fresh.mobile(), fresh.email(), fresh.password());
        assertError(register(duplicate), 409, "DUPLICATE_USER");
        long users = userCount();

        var responses = atOnce(Stream.generate(api::newUser).limit(6)
                .<Callable<HttpResponse<String>>>map(user -> () -> register(user)).toList());

        assertThat(responses).extracting(HttpResponse::statusCode)
                .containsExactlyInAnyOrder(201, 201, 201, 429, 429, 429);
        for (var response : responses) {
            if (response.statusCode() == 429) assertLimited(response);
        }
        assertThat(userCount()).isEqualTo(users + 3);
        assertLimited(register(duplicate));
    }

    @Test
    void everyRecoveryCompletionFromOneAddressCountsAndARefusalChangesNothing() throws Exception {
        limits(1000, 1000, 1000, 4);
        String unknown = api.newUser().username();
        String wrong = wrongCode(codeOne);
        assertCodeInvalid(api.completeAccountRecovery(recoveringOne.username(), wrong, api.newPassword()));
        assertCodeInvalid(api.completeAccountRecovery(unknown, wrong, api.newPassword()));
        // A success counts here too.
        assertThat(api.completeAccountRecovery(recoveringTwo.username(), codeTwo, api.newPassword()).statusCode())
                .isEqualTo(204);
        assertCodeInvalid(api.completeAccountRecovery(recoveringOne.username(), wrong, api.newPassword()));

        var tables = api.tableHashes();
        assertLimited(api.completeAccountRecovery(recoveringOne.username(), codeOne, api.newPassword()));
        assertLimited(api.completeAccountRecovery(unknown, codeOne, api.newPassword()));

        assertThat(api.tableHashes()).isEqualTo(tables);
        assertThat(api.database().single("SELECT wrong_codes FROM account_recovery_checks WHERE target_user_id = ? "
                + "AND code_hash IS NOT NULL", Integer.class, api.userId(recoveringOne))).isEqualTo(2);
        api.signIn(recoveringOne);
    }

    /**
     * A fresh application (empty counters) with these limits; the schema is kept. All four are always set, because a
     * restart keeps earlier changes.
     */
    private void limits(int signInPerIdentifierAndClient, int signInPerClient, int registration, int recovery) {
        api.app().restart(Map.of(
                LIMITS + "sign-in-per-identifier-and-client", String.valueOf(signInPerIdentifierAndClient),
                LIMITS + "sign-in-per-client", String.valueOf(signInPerClient),
                LIMITS + "registration-per-client", String.valueOf(registration),
                LIMITS + "recovery-per-client", String.valueOf(recovery)));
    }

    private HttpResponse<String> register(User user) throws Exception {
        return api.post("/api/auth/register", AuthApi.JSON_CONTENT, AuthApi.registration(user));
    }

    private long userCount() throws Exception {
        return api.database().single("SELECT count(*) FROM users", Long.class);
    }

    /** Releases every call at once and returns the responses in call order. */
    private static List<HttpResponse<String>> atOnce(List<Callable<HttpResponse<String>>> calls) throws Exception {
        var start = new CountDownLatch(1);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var futures = calls.stream().map(call -> executor.submit(() -> {
                start.await();
                return call.call();
            })).toList();
            start.countDown();
            var responses = new ArrayList<HttpResponse<String>>();
            for (var future : futures) responses.add(future.get(20, TimeUnit.SECONDS));
            return responses;
        }
    }

    private static String bengaliDigits(String digits) {
        return digits.chars().map(digit -> '\u09E6' + digit - '0')
                .collect(StringBuilder::new, StringBuilder::appendCodePoint, StringBuilder::append).toString();
    }

    private static void assertWrong(HttpResponse<String> response) {
        assertError(response, 401, "AUTHENTICATION_FAILED");
    }

    private static void assertCodeInvalid(HttpResponse<String> response) {
        assertError(response, 400, "RECOVERY_CODE_INVALID");
    }

    private static void assertLimited(HttpResponse<String> response) {
        assertError(response, 429, "TOO_MANY_ATTEMPTS");
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        assertThat(response.headers().allValues("Retry-After")).isEmpty();
    }
}
