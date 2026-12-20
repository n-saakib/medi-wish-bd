package bd.mediwish.admin;

import bd.mediwish.address.AddressFields;
import bd.mediwish.address.SavedAddress;
import bd.mediwish.auth.InvalidRequestException;
import bd.mediwish.user.AccountState;
import bd.mediwish.user.UserRole;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.json.JsonMapper;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class AdminProfileRulesTest {
    private final JsonMapper json = JsonMapper.builder().build();
    private static final Instant NOW = Instant.parse("2026-10-25T00:00:00Z");

    @Test
    void usernameWildcardsAreLiteralAndOnlyTheSuffixIsAWildcard() {
        assertThat(AdminProfileRules.usernamePattern("literal%_\\name")).isEqualTo("literal\\%\\_\\\\name%");
        var request = AdminProfileRules.searchRequest(json.readTree("{\"username\":\"  LITERAL%_  \",\"page\":2,\"size\":50}"));
        assertThat(request.filter()).isEqualTo(new ProfileFilter(AdminProfileAccess.FilterKind.USERNAME, "literal%_"));
        assertThat(request.page()).isEqualTo(2);
        assertThat(request.size()).isEqualTo(50);
        assertThat(AdminProfileRules.searchRequest(json.readTree("{\"username\":\"" + "a".repeat(50) + "\"}"))
                .filter().value()).hasSize(50);
    }

    @ParameterizedTest
    @ValueSource(strings = {"{}", "{\"page\":0,\"size\":1}", "{\"page\":2147483647,\"size\":50}"})
    void absentFiltersUseBoundedPaginationWithoutInventingAFilter(String body) {
        var request = AdminProfileRules.searchRequest(json.readTree(body));
        assertThat(request.filter()).isNull();
        assertThat(request.page()).isNotNegative();
        assertThat(request.size()).isBetween(1, 50);
        if (body.equals("{}")) assertThat(request.size()).isEqualTo(20);
    }

    @Test
    void mobileAndEmailNormalizeOnlyTheAcceptedFilter() {
        var mobile = AdminProfileRules.searchRequest(json.readTree("{\"mobile\":\" 01712345678 \"}"));
        assertThat(mobile.filter()).isEqualTo(new ProfileFilter(AdminProfileAccess.FilterKind.MOBILE, "01712345678"));
        var email = AdminProfileRules.searchRequest(json.readTree("{\"email\":\" Synthetic@Example.test \"}"));
        assertThat(email.filter()).isEqualTo(new ProfileFilter(AdminProfileAccess.FilterKind.EMAIL, "synthetic@example.test"));
        String longest = "a".repeat(247) + "@x.test";
        assertThat(AdminProfileRules.searchRequest(json.readTree("{\"email\":\"" + longest + "\"}"))
                .filter().value()).hasSize(254);
    }

    /**
     * Ticket 65 U-B8, negative site (owner batch 2): the admin profile search is search text, not a typed numeric
     * field, so a Bengali-digit mobile is not mapped (it is refused as not 11 ASCII digits) and a username filter is
     * passed through as typed.
     */
    @Test
    void bengaliDigitsInTheSearchFiltersAreNotMapped() {
        assertThatThrownBy(() -> AdminProfileRules.searchRequest(
                json.readTree("{\"mobile\":\"\u09E6\u09E7\u09ED\u09E7\u09E8\u09E9\u09EA\u09EB\u09EC\u09ED\u09EE\"}")))
                .isInstanceOf(InvalidRequestException.class);
        var username = AdminProfileRules.searchRequest(json.readTree("{\"username\":\" Napa\u09EB\u09E6\u09E6 \"}"));
        assertThat(username.filter()).isEqualTo(new ProfileFilter(AdminProfileAccess.FilterKind.USERNAME, "napa\u09EB\u09E6\u09E6"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"[]", "null", "7", "\"text\"", "{\"unknown\":true}",
            "{\"username\":\"a\",\"mobile\":\"01712345678\"}", "{\"username\":\"a\",\"email\":\"x@y.test\"}",
            "{\"mobile\":\"01712345678\",\"email\":\"x@y.test\"}",
            "{\"username\":\"a\",\"mobile\":\"01712345678\",\"email\":\"x@y.test\"}",
            "{\"username\":\"\"}", "{\"username\":\"   \"}", "{\"username\":null}", "{\"username\":1}",
            "{\"mobile\":\"0171234567\"}", "{\"mobile\":\"017123456789\"}", "{\"mobile\":\"letters\"}",
            "{\"mobile\":\"+8801712345678\"}", "{\"mobile\":123}", "{\"mobile\":null}",
            "{\"email\":\"\"}", "{\"email\":\"  \"}", "{\"email\":\"missing-at\"}", "{\"email\":[]}",
            "{\"page\":-1}", "{\"page\":1.5}", "{\"page\":\"0\"}", "{\"page\":null}",
            "{\"page\":2147483648}", "{\"page\":9223372036854775808}",
            "{\"size\":0}", "{\"size\":51}", "{\"size\":1.5}", "{\"size\":\"20\"}", "{\"size\":null}"})
    void malformedBodiesAndCoercedOrOutOfRangeFiltersAreRejected(String body) {
        assertThatThrownBy(() -> AdminProfileRules.searchRequest(json.readTree(body))).isInstanceOf(InvalidRequestException.class);
    }

    @Test
    void rawControlsAndLengthViolationsAreRejectedBeforeTrimming() {
        for (String filter : List.of("username", "mobile", "email")) {
            for (String value : List.of("\u0000", "\u0001", "\t", "\u001f", "\u007f", "\u0085", "\u2028", "\u2029")) {
                for (String text : List.of(value + "abc", "abc" + value, "a" + value + "b")) {
                    String body = json.writeValueAsString(java.util.Map.of(filter, text));
                    assertThatThrownBy(() -> AdminProfileRules.searchRequest(json.readTree(body)))
                            .isInstanceOf(InvalidRequestException.class);
                }
            }
        }
        for (String body : List.of("{\"username\":\"" + "a".repeat(51) + "\"}",
                "{\"username\":\" " + "a".repeat(49) + " \"}",
                "{\"email\":\"" + "a".repeat(248) + "@x.test\"}")) {
            assertThatThrownBy(() -> AdminProfileRules.searchRequest(json.readTree(body))).isInstanceOf(InvalidRequestException.class);
        }
        assertThatThrownBy(() -> AdminProfileRules.searchRequest(null)).isInstanceOf(InvalidRequestException.class);
    }

    @Test
    void offsetOverflowAndVisibleStatesAreExplicit() {
        assertThat(AdminProfileRules.overflows(Integer.MAX_VALUE, 50)).isTrue();
        assertThat(AdminProfileRules.overflows(Integer.MAX_VALUE, 1)).isFalse();
        assertThat(AdminProfileRules.overflows(2, 50)).isFalse();
        assertThat(AdminProfileRules.VISIBLE_STATES).containsExactly(AccountState.ACTIVE, AccountState.CLOSURE_REQUESTED);
    }

    @Test
    void aClosedAccountIsNeverVisibleAndEveryStateIsAnExplicitDecision() {
        // Ticket 47: CLOSED is hidden (its profile is gone); a state added later must be placed here on purpose.
        assertThat(AdminProfileRules.VISIBLE_STATES).doesNotContain(AccountState.CLOSED);
        assertThat(java.util.Arrays.stream(AccountState.values()).filter(AdminProfileRules.VISIBLE_STATES::contains))
                .containsExactly(AccountState.ACTIVE, AccountState.CLOSURE_REQUESTED);
        assertThat(java.util.Arrays.stream(AccountState.values()).filter(state -> !AdminProfileRules.VISIBLE_STATES.contains(state)))
                .containsExactly(AccountState.CLOSED);
    }

    @Test
    void detailProjectsOnlyAllowedFieldsAndPreservesAddressOrder() {
        UUID user = UUID.randomUUID();
        var row = new ProfileRow(user, "synthetic.user", UserRole.MODERATOR, NOW, "Synthetic Name",
                "01712345678", null, LocalDate.of(1985, 1, 2), AccountState.ACTIVE, 3);
        var first = new SavedAddress(user, UUID.randomUUID(),
                new AddressFields(null, "Synthetic Recipient", "01712345678", "Synthetic Road", "Synthetic City"), false, NOW);
        var second = new SavedAddress(user, UUID.randomUUID(),
                new AddressFields("Synthetic label", "Synthetic Recipient", "01812345678", "Synthetic Road", "Synthetic City"), true, NOW);
        var detail = AdminProfileRules.detail(row, List.of(first, second));
        assertThat(detail.mobile()).isEqualTo("01712345678");
        assertThat(detail.addresses()).extracting(ProfileAddress::id).containsExactly(first.id(), second.id());
        var body = json.readTree(json.writeValueAsString(detail));
        assertThat(body.propertyNames()).containsExactlyInAnyOrder("id", "username", "role", "createdAt",
                "fullName", "mobile", "email", "dateOfBirth",
                "accountState", "profileVersion", "addresses");
        for (var address : body.get("addresses")) {
            assertThat(address.propertyNames()).containsExactlyInAnyOrder("id", "label", "recipientName", "mobile",
                    "addressLine", "city", "isDefault");
        }
        assertThat(body.get("addresses").get(0).get("isDefault").booleanValue()).isFalse();
        assertThat(body.get("addresses").get(1).get("isDefault").booleanValue()).isTrue();
    }

    @Test
    void summariesNeverCarryContactOrBirthDateFields() {
        var row = new ProfileSummary(UUID.randomUUID(), "synthetic.user", null, UserRole.CUSTOMER, AccountState.CLOSURE_REQUESTED, NOW);
        var body = json.readTree(json.writeValueAsString(row));
        assertThat(body.propertyNames()).containsExactlyInAnyOrder("id", "username", "fullName", "role", "accountState", "createdAt");
        assertThat(body.get("fullName").isNull()).isTrue();
    }

    @Test
    void auditFactoriesContainOnlyTheAgreedMetadata() {
        UUID actor = UUID.randomUUID(), subject = UUID.randomUUID();
        var view = AdminProfileAccess.view(actor, subject, NOW, "t13-unit-request");
        assertThat(view.kind()).isEqualTo(AdminProfileAccess.Kind.PROFILE_VIEW);
        assertThat(view.actorUserId()).isEqualTo(actor);
        assertThat(view.subjectUserId()).isEqualTo(subject);
        assertThat(view.dataGroups()).isEqualTo("PROFILE,ADDRESSES");
        assertThat(view.filterKind()).isNull();
        assertThat(view.resultCount()).isNull();
        assertThat(view.requestId()).isEqualTo("t13-unit-request");
        var search = AdminProfileAccess.search(actor, AdminProfileAccess.FilterKind.EMAIL, 2, NOW, null);
        assertThat(search.kind()).isEqualTo(AdminProfileAccess.Kind.PROFILE_SEARCH);
        assertThat(search.actorUserId()).isEqualTo(actor);
        assertThat(search.subjectUserId()).isNull();
        assertThat(search.dataGroups()).isEqualTo("SUMMARY");
        assertThat(search.filterKind()).isEqualTo(AdminProfileAccess.FilterKind.EMAIL);
        assertThat(search.resultCount()).isEqualTo(2);
        assertThat(search.requestId()).isNull();
    }
}
