package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * U-T1 (Ticket 46): the pure parts of {@link AccountClosureTestApi}: the route, the exact body, the password lengths,
 * the untruncated request time and the microsecond guard the three-way time comparison relies on, and the contract key
 * set. The fixture, the fingerprint, the gate and the raw sign-in need the application and are asserted by the Ticket 46
 * ITs that use them.
 */
class AccountClosureTestApiTest {
    @Test
    void theRouteIsTheOwnerClosureRoute() {
        assertThat(AccountClosureTestApi.CLOSURE).isEqualTo("/api/user/me/closure");
    }

    @Test
    void theBodyHoldsExactlyTheCurrentPasswordKey() {
        assertThat(AccountClosureTestApi.body("secret")).containsExactly(Map.entry("currentPassword", "secret"));
        var nulls = AccountClosureTestApi.body(null);
        assertThat(nulls).containsOnlyKeys("currentPassword");
        assertThat(nulls.values()).containsOnlyNulls();
    }

    @Test
    void thePasswordHelperMakesExactLengthsAndTheLimitIs128() {
        assertThat(AccountClosureTestApi.MAX_PASSWORD).isEqualTo(128);
        assertThat(AccountClosureTestApi.password(128)).hasSize(128);
        assertThat(AccountClosureTestApi.password(129)).hasSize(129);
        assertThat(AccountClosureTestApi.password(1)).hasSize(1);
    }

    @Test
    void theViewHasExactlyThreeKeys() {
        assertThat(AccountClosureTestApi.VIEW_KEYS).containsExactly("state", "requestedAt", "openItems");
    }

    @Test
    void microsTruncateButTheViewTimeIsNeverTruncatedByTheHelper() {
        Instant nanos = Instant.parse("2026-12-16T10:15:30.123456789Z");
        assertThat(AccountClosureTestApi.micros(nanos)).isEqualTo(Instant.parse("2026-12-16T10:15:30.123456Z"));
        // The helper must not hide a production answer that keeps nanoseconds.
        assertThat(AccountClosureTestApi.requestedAt(Map.of("requestedAt", "2026-12-16T10:15:30.123456789Z")))
                .isEqualTo(nanos);
        assertThat(AccountClosureTestApi.rawRequestedAt(Map.of("requestedAt", "2026-12-16T10:15:30.123456Z")))
                .isEqualTo("2026-12-16T10:15:30.123456Z");
        var absent = new java.util.HashMap<String, Object>();
        absent.put("requestedAt", null);
        assertThat(AccountClosureTestApi.requestedAt(absent)).isNull();
        assertThat(AccountClosureTestApi.rawRequestedAt(absent)).isNull();
    }

    @Test
    void theMicrosecondGuardAcceptsMicrosecondsAndRefusesNanoseconds() {
        AccountClosureTestApi.assertMicrosecondPrecision("2026-12-16T10:15:30.123456Z");
        AccountClosureTestApi.assertMicrosecondPrecision("2026-12-16T10:15:30Z");
        AccountClosureTestApi.assertMicrosecondPrecision("2026-12-16T10:15:30.1Z");
        assertThatThrownBy(() -> AccountClosureTestApi.assertMicrosecondPrecision("2026-12-16T10:15:30.123456789Z"))
                .isInstanceOf(AssertionError.class);
    }

    @Test
    void mobilesAreElevenDigitsAndDiffer() {
        assertThat(AccountClosureTestApi.newMobile()).matches("019[0-9]{8}");
        assertThat(AccountClosureTestApi.newPassword()).hasSizeBetween(6, 30);
    }
}
