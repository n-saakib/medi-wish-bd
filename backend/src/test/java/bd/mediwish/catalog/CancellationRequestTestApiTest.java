package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * U-T1 (Ticket 43): the pure parts of {@link CancellationRequestTestApi} (routes, bodies, synthetic notes, the contract
 * key sets and the section 4.2 projection check). The builders' end states and the fingerprints need the database and
 * are asserted by {@code CancellationRequestIT} and {@code CancellationRequestRegressionIT}.
 */
class CancellationRequestTestApiTest {
    @Test
    void theRoutesAreTheStaffRequestAndNoteRoutes() {
        assertThat(CancellationRequestTestApi.requestPath("abc")).isEqualTo("/api/staff/orders/abc/cancellation-request");
        assertThat(CancellationRequestTestApi.notePath("abc"))
                .isEqualTo("/api/staff/orders/abc/cancellation-request/notes");
    }

    @Test
    void bodiesCarryExactlyTheContractKeysInOrder() {
        assertThat(CancellationRequestTestApi.requestBody(7L, "CUSTOMER_REQUEST", "Synthetic")).containsExactly(
                Map.entry("version", 7L), Map.entry("reason", "CUSTOMER_REQUEST"), Map.entry("note", "Synthetic"));
        assertThat(CancellationRequestTestApi.noteBody(7L, "Synthetic")).containsExactly(Map.entry("version", 7L),
                Map.entry("note", "Synthetic"));
        var nulls = CancellationRequestTestApi.requestBody(null, null, null);
        assertThat(nulls).containsOnlyKeys("version", "reason", "note");
        assertThat(nulls.values()).containsOnlyNulls();
        assertThat(CancellationRequestTestApi.noteBody(null, null)).containsOnlyKeys("version", "note");
    }

    @Test
    void syntheticNotesAreDistinctBoundedAndFreeOfControlCharacters() {
        for (String first : List.of(CancellationRequestTestApi.syntheticRequestNote(),
                CancellationRequestTestApi.syntheticCoordinationNote())) {
            assertThat(first).startsWith("Synthetic").isNotBlank().hasSizeLessThanOrEqualTo(500);
            assertThat(first).doesNotContainPattern("[\\p{Cntrl}&&[^\\n]]");
        }
        assertThat(CancellationRequestTestApi.syntheticRequestNote())
                .isNotEqualTo(CancellationRequestTestApi.syntheticRequestNote());
        assertThat(CancellationRequestTestApi.syntheticCoordinationNote())
                .isNotEqualTo(CancellationRequestTestApi.syntheticCoordinationNote());
    }

    @Test
    void theContractKeySetsMatchSectionFourOfTheImplementationPlan() {
        assertThat(CancellationRequestTestApi.REASONS).containsExactly("CUSTOMER_REQUEST", "STORE_CAUSED");
        assertThat(CancellationRequestTestApi.REQUEST_KEYS).containsExactly("reason", "note", "at", "actor", "outcome",
                "notes");
        assertThat(CancellationRequestTestApi.NOTE_KEYS).containsExactly("note", "at", "actor");
        assertThat(CancellationRequestTestApi.QUEUE_KEYS).containsSubsequence("status", "cancellationRequested",
                "review");
        assertThat(CancellationRequestTestApi.STAFF_KEYS).containsSubsequence("assignments", "cancellationRequest",
                "guestAccess");
        assertThat(CancellationRequestTestApi.MAX_NOTES).isEqualTo(20);
        assertThat(DispatchTestApi.ITEM_KEYS).endsWith("previousAttempt", "cancellationRequested");
    }

    @Test
    @SuppressWarnings("unchecked")
    void theProjectionCheckAcceptsEveryOutcomeAndRefusesAnInconsistentOne() {
        CancellationRequestTestApi.expectRequest(detail("OUT_FOR_DELIVERY", null));
        CancellationRequestTestApi.expectRequest(detail("FAILED_DELIVERY", null));
        CancellationRequestTestApi.expectRequest(detail("DELIVERED", "DELIVERED"));
        CancellationRequestTestApi.expectRequest(detail("RETURNED", "RETURNED"));
        CancellationRequestTestApi.expectRequest(withoutRequest());
        assertThatThrownBy(() -> CancellationRequestTestApi.expectRequest(detail("OUT_FOR_DELIVERY", "DELIVERED")))
                .isInstanceOf(AssertionError.class);
        assertThatThrownBy(() -> CancellationRequestTestApi.expectRequest(detail("DELIVERED", null)))
                .isInstanceOf(AssertionError.class);
        assertThatThrownBy(() -> CancellationRequestTestApi.expectRequest(detail("RETURNED", "DELIVERED")))
                .isInstanceOf(AssertionError.class);
        assertThatThrownBy(() -> CancellationRequestTestApi.expectRequest(detail("READY_FOR_DELIVERY", null)))
                .as("no request before dispatch").isInstanceOf(AssertionError.class);
        assertThatThrownBy(() -> CancellationRequestTestApi.expectRequest(detail("CANCELLED", null)))
                .as("no request on a cancelled Order").isInstanceOf(AssertionError.class);

        var unknownReason = detail("OUT_FOR_DELIVERY", null);
        ((Map<String, Object>) unknownReason.get("cancellationRequest")).put("reason", "customer_request");
        assertThatThrownBy(() -> CancellationRequestTestApi.expectRequest(unknownReason))
                .isInstanceOf(AssertionError.class);

        var extraKey = detail("OUT_FOR_DELIVERY", null);
        ((Map<String, Object>) extraKey.get("cancellationRequest")).put("requestId", "x");
        assertThatThrownBy(() -> CancellationRequestTestApi.expectRequest(extraKey)).isInstanceOf(AssertionError.class);

        var tooMany = detail("OUT_FOR_DELIVERY", null);
        var notes = new java.util.ArrayList<Map<String, Object>>();
        for (int i = 0; i < 21; i++) notes.add(note("2026-12-14T04:10:00.000001Z"));
        ((Map<String, Object>) tooMany.get("cancellationRequest")).put("notes", notes);
        assertThatThrownBy(() -> CancellationRequestTestApi.expectRequest(tooMany)).isInstanceOf(AssertionError.class);

        var disordered = detail("OUT_FOR_DELIVERY", null);
        ((Map<String, Object>) disordered.get("cancellationRequest")).put("notes",
                List.of(note("2026-12-14T04:20:00Z"), note("2026-12-14T04:10:00Z")));
        assertThatThrownBy(() -> CancellationRequestTestApi.expectRequest(disordered))
                .as("notes are oldest first").isInstanceOf(AssertionError.class);
    }

    private static Map<String, Object> withoutRequest() {
        var detail = new LinkedHashMap<String, Object>();
        detail.put("status", "CONFIRMED");
        detail.put("cancellationRequest", null);
        return detail;
    }

    private static Map<String, Object> detail(String status, String outcome) {
        var request = new LinkedHashMap<String, Object>();
        request.put("reason", "CUSTOMER_REQUEST");
        request.put("note", "Synthetic request note.");
        request.put("at", "2026-12-14T04:05:00.000001Z");
        request.put("actor", "mod1");
        request.put("outcome", outcome);
        request.put("notes", List.of(note("2026-12-14T04:10:00.000001Z")));
        var detail = new LinkedHashMap<String, Object>();
        detail.put("status", status);
        detail.put("cancellationRequest", request);
        return detail;
    }

    private static Map<String, Object> note(String at) {
        var note = new LinkedHashMap<String, Object>();
        note.put("note", "Synthetic coordination note.");
        note.put("at", at);
        note.put("actor", "mod1");
        return note;
    }
}
