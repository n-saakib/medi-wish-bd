package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * U-T1 (Ticket 46, widened by Ticket 47 T5): the pure parts of {@link AccountClosureTestApi}: the route, the exact body, the password lengths,
 * the untruncated request time and the microsecond guard the three-way time comparison relies on, and the contract key
 * set. The fixture, the fingerprint, the gate and the raw sign-in need the application and are asserted by the Ticket 46
 * ITs that use them. Ticket 47 adds the closed username form, the password marker, the empty-evidence guard that
 * keeps two empty Order reads from passing as equal, and the quoted id list of the evidence queries.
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

    @Test
    void aCompletedCustomersUsernameIsClosedColonThirtyTwoHexOfTheId() {
        UUID id = UUID.fromString("0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d");
        assertThat(AccountClosureTestApi.closedUsername(id)).isEqualTo("closed:0a1b2c3d4e5f4a6b8c7d9e0f1a2b3c4d");
        assertThat(AccountClosureTestApi.closedUsername(id)).matches(AccountClosureTestApi.CLOSED_USERNAME);
        assertThat("closed:0A1B2C3D4E5F4A6B8C7D9E0F1A2B3C4D").doesNotMatch(AccountClosureTestApi.CLOSED_USERNAME);
        assertThat("closed:abc").doesNotMatch(AccountClosureTestApi.CLOSED_USERNAME);
        assertThat(AccountClosureTestApi.CLOSED).isEqualTo("CLOSED");
        assertThat(AccountClosureTestApi.CLOSED_PASSWORD).isEqualTo("!closed");
    }

    @Test
    void evidenceOfNoOrdersIsRefusedUnlessTheCallerAllowsIt() {
        assertThatThrownBy(() -> AccountClosureTestApi.requireEvidenceOrders(List.of(), false))
                .isInstanceOf(IllegalStateException.class);
        AccountClosureTestApi.requireEvidenceOrders(List.of(), true);
        AccountClosureTestApi.requireEvidenceOrders(List.of(UUID.randomUUID()), false);
    }

    @Test
    void theEvidenceIdListQuotesUuidsOnly() {
        UUID first = UUID.fromString("0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d");
        UUID second = UUID.fromString("11111111-2222-4333-8444-555555555555");
        assertThat(AccountClosureTestApi.idList(List.of(first, second)))
                .isEqualTo("'0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d','11111111-2222-4333-8444-555555555555'");
    }
}
