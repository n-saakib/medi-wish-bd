package bd.mediwish.order;

import bd.mediwish.auth.InvalidRequestException;
import org.junit.jupiter.api.Test;
import org.springframework.util.LinkedMultiValueMap;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 34 U-B1: the queue's query keys, the Order id path segment and the confirm body (contract 4.1, 4.4). Ticket 37
 * U-B2: the {@code review} key, the approve body and the reject body with its reason rule (D10). Ticket 41 U-B2: the
 * Failed filter, the returned body and the failed body with the reason rule applied to {@code note}. Ticket 42 U-B2: the
 * {@code collection} filter and the collection record and void bodies (C2, C3), whose text forms hold the version only.
 * Ticket 38 U-B2: the support cancellation body, a version and a reason under the same rule. Ticket 39 U-B4: the
 * revise body, a version, one to fifty changes of a line and a lower quantity, and the agreement note under that rule.
 * Ticket 35 U-B2: the {@code refund} filter (A5) and the refund review body (A3), whose text form holds no amount or
 * reason. Ticket 43 U-B3: the cancellation request body (version, an exact reason code, a note) and the coordination note
 * body (version, a note), whose text forms hold no note.
 */
class StaffOrderRequestsTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();

    // U-B1
    @Test
    void theQueueTakesOnlyAKnownStatusAndACanonicalPage() {
        assertThat(StaffOrderRequests.queue(query())).isEqualTo(new StaffOrderRequests.Queue(null, false, false, false, null, 0));
        assertThat(StaffOrderRequests.queue(query("status", "PLACED")))
                .isEqualTo(new StaffOrderRequests.Queue("PLACED", false, false, false, null, 0));
        assertThat(StaffOrderRequests.queue(query("status", "CONFIRMED", "page", "3")))
                .isEqualTo(new StaffOrderRequests.Queue("CONFIRMED", false, false, false, null, 3));
        assertThat(StaffOrderRequests.queue(query("page", "999999999")).page()).isEqualTo(999_999_999);

        for (String[] bad : new String[][] {{"status", "placed"}, {"status", ""}, {"status", "ALL"},
                {"status", "DELIVERED"}, {"status", "CANCELLED"}, {"page", "-1"}, {"page", "01"}, {"page", ""}, {"page", "1000000000"},
                {"page", "1.0"}, {"size", "50"}, {"sort", "placedAt"}, {"trackingNumber", "MW-7K3Q-92XD"}}) {
            assertThatThrownBy(() -> StaffOrderRequests.queue(query(bad))).as(Arrays.toString(bad))
                    .isInstanceOf(InvalidRequestException.class);
        }
        var repeated = new LinkedMultiValueMap<String, String>();
        repeated.put("status", List.of("PLACED", "PLACED"));
        assertThatThrownBy(() -> StaffOrderRequests.queue(repeated)).isInstanceOf(InvalidRequestException.class);
        var pages = new LinkedMultiValueMap<String, String>();
        pages.put("page", List.of("0", "1"));
        assertThatThrownBy(() -> StaffOrderRequests.queue(pages)).isInstanceOf(InvalidRequestException.class);
    }

    // U-B2
    @Test
    void theReviewKeyTakesOnlyPendingAndNeverWithAStatus() {
        assertThat(StaffOrderRequests.queue(query("review", "PENDING")))
                .isEqualTo(new StaffOrderRequests.Queue(null, true, false, false, null, 0));
        assertThat(StaffOrderRequests.queue(query("review", "PENDING", "page", "2")))
                .isEqualTo(new StaffOrderRequests.Queue(null, true, false, false, null, 2));

        for (String[] bad : new String[][] {{"review", "APPROVED"}, {"review", "REJECTED"}, {"review", "NOT_REQUIRED"},
                {"review", "pending"}, {"review", ""}, {"review", "PENDING", "status", "PLACED"},
                {"status", "CONFIRMED", "review", "PENDING"}}) {
            assertThatThrownBy(() -> StaffOrderRequests.queue(query(bad))).as(Arrays.toString(bad))
                    .isInstanceOf(InvalidRequestException.class);
        }
        var repeated = new LinkedMultiValueMap<String, String>();
        repeated.put("review", List.of("PENDING", "PENDING"));
        assertThatThrownBy(() -> StaffOrderRequests.queue(repeated)).isInstanceOf(InvalidRequestException.class);
    }

    // Ticket 52 U1
    @Test
    void theMessagesKeyTakesOnlyFailedAndNeverWithAStatusOrReview() {
        assertThat(StaffOrderRequests.queue(query("messages", "FAILED")))
                .isEqualTo(new StaffOrderRequests.Queue(null, false, false, true, null, 0));
        assertThat(StaffOrderRequests.queue(query("messages", "FAILED", "page", "2")))
                .isEqualTo(new StaffOrderRequests.Queue(null, false, false, true, null, 2));
        for (String[] bad : new String[][] {{"messages", "SENT"}, {"messages", "failed"}, {"messages", ""},
                {"messages", "FAILED", "status", "PLACED"}, {"messages", "FAILED", "review", "PENDING"},
                {"review", "PENDING", "messages", "FAILED"},
                {"messages", "FAILED", "collection", "DUE"}, {"collection", "DUE", "messages", "FAILED"}, {"messages", "FAILED", "include", "payload"}}) {
            assertThatThrownBy(() -> StaffOrderRequests.queue(query(bad))).as(Arrays.toString(bad))
                    .isInstanceOf(InvalidRequestException.class);
        }
        var repeated = new LinkedMultiValueMap<String, String>();
        repeated.put("messages", List.of("FAILED", "FAILED"));
        assertThatThrownBy(() -> StaffOrderRequests.queue(repeated)).isInstanceOf(InvalidRequestException.class);
    }

    // U-B1
    @Test
    void onlyALowerCaseCanonicalUuidNamesAnOrder() {
        UUID id = UUID.fromString("3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10");
        assertThat(StaffOrderRequests.orderId(id.toString())).isEqualTo(id);
        for (String bad : new String[] {id.toString().toUpperCase(), "not-a-uuid", "notification-status",
                "MW-7K3Q-92XD", "3f0e3c1a6b0e4a519c392f0b8d1f7a10", "{" + id + "}", id + " ", ""}) {
            assertThatThrownBy(() -> StaffOrderRequests.orderId(bad)).as(bad)
                    .isInstanceOf(OrderNotFoundException.class);
        }
    }

    // U-B1
    @Test
    void theConfirmBodyIsExactlyOneNonNegativeIntegerVersion() {
        assertThat(StaffOrderRequests.confirmVersion(JSON.readTree("{\"version\":0}"))).isZero();
        assertThat(StaffOrderRequests.confirmVersion(JSON.readTree("{\"version\":7}"))).isEqualTo(7);
        assertThat(StaffOrderRequests.confirmVersion(JSON.readTree("{\"version\":9007199254740991}")))
                .isEqualTo(9_007_199_254_740_991L);

        for (String bad : new String[] {"{}", "[]", "null", "0", "\"0\"", "{\"version\":\"0\"}",
                "{\"version\":-1}", "{\"version\":1.5}", "{\"version\":1.0}", "{\"version\":null}",
                "{\"version\":true}", "{\"version\":9007199254740992}", "{\"version\":1e3}",
                "{\"version\":123456789012345678901234567890}", "{\"version\":0,\"status\":\"CONFIRMED\"}",
                "{\"Version\":0}", "{\"version\":{}}"}) {
            assertThatThrownBy(() -> StaffOrderRequests.confirmVersion(JSON.readTree(bad))).as(bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
        assertThatThrownBy(() -> StaffOrderRequests.confirmVersion(null)).isInstanceOf(InvalidRequestException.class);
    }

    // U-B2
    @Test
    void theApproveBodyFollowsTheConfirmRuleAndTakesNoNote() {
        assertThat(StaffOrderRequests.approveVersion(JSON.readTree("{\"version\":3}"))).isEqualTo(3);
        for (String bad : new String[] {"{}", "{\"version\":-1}", "{\"version\":\"3\"}",
                "{\"version\":3,\"note\":\"checked\"}", "{\"version\":3,\"reason\":\"x\"}",
                "{\"version\":3,\"lines\":[]}", "{\"version\":3,\"actor\":\"x\"}"}) {
            assertThatThrownBy(() -> StaffOrderRequests.approveVersion(JSON.readTree(bad))).as(bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
    }

    // U-B2
    @Test
    void theRejectBodyIsAVersionAndAStrippedReasonOfOneTo500CodeUnits() {
        assertThat(reject(3, "  Synthetic: needs a prescriber's check {0}\n  ")).isEqualTo(
                new StaffOrderRequests.Reject(3, "Synthetic: needs a prescriber's check {0}"));
        assertThat(reject(0, "x").reason()).isEqualTo("x");
        assertThat(reject(0, "a\nb").reason()).isEqualTo("a\nb");
        assertThat(reject(0, "r".repeat(500)).reason()).hasSize(500);
        assertThat(reject(0, " ".repeat(10) + "r".repeat(500) + "\t").reason()).hasSize(500);
        assertThat(reject(0, "\u09B0".repeat(500)).reason()).hasSize(500);
        // A non-BMP character counts as two UTF-16 code units: 498 + 2 = 500 accepted.
        assertThat(reject(0, "r".repeat(498) + "\uD83D\uDE00").reason()).hasSize(500);
        // Java's strip() keeps U+00A0, U+202F and U+FEFF, so they are stored and counted.
        assertThat(reject(0, "\u00A0r\u202F").reason()).isEqualTo("\u00A0r\u202F");
        assertThat(reject(0, "\uFEFFr").reason()).isEqualTo("\uFEFFr");
        assertThatThrownBy(() -> reject(0, "\u00A0" + "r".repeat(499) + "\u202F"))
                .isInstanceOf(InvalidRequestException.class);

        for (String reason : new String[] {"", " ", "   \n\t ", "r".repeat(501), "r".repeat(499) + "\uD83D\uDE00",
                "a\u0000b", "a\rb", "a\tb", "a\u001Bb", "a\u007Fb", "a\u0085b",
                // An unpaired surrogate, high or low, inside or at either end: PgJDBC would store it as '?'.
                "a\uD83Db", "a\uDE00b", "\uD83D", "r\uDE00", "\uDE00\uD83D"}) {
            assertThatThrownBy(() -> reject(0, reason)).as("length " + reason.length())
                    .isInstanceOf(InvalidRequestException.class);
        }
        for (String bad : new String[] {"{}", "{\"version\":0}", "{\"reason\":\"x\"}",
                "{\"version\":0,\"reason\":null}", "{\"version\":0,\"reason\":5}",
                "{\"version\":0,\"reason\":[\"x\"]}", "{\"version\":-1,\"reason\":\"x\"}",
                "{\"version\":\"0\",\"reason\":\"x\"}", "{\"version\":0,\"reason\":\"x\",\"note\":\"y\"}",
                "{\"version\":0,\"reason\":\"x\",\"lineIds\":[]}", "[]", "null"}) {
            assertThatThrownBy(() -> StaffOrderRequests.reject(JSON.readTree(bad))).as(bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
        assertThatThrownBy(() -> StaffOrderRequests.reject(null)).isInstanceOf(InvalidRequestException.class);
    }

    // U-B2
    @Test
    void theRejectTextFormHasNoReason() {
        assertThat(new StaffOrderRequests.Reject(3, "secret-reason").toString())
                .isEqualTo("Reject[version=3]").doesNotContain("secret-reason");
    }

    // Ticket 40
    @Test
    void theQueueTakesTheReadyFilter() {
        assertThat(StaffOrderRequests.queue(query("status", "READY_FOR_DELIVERY")))
                .isEqualTo(new StaffOrderRequests.Queue("READY_FOR_DELIVERY", false, false, false, null, 0));
        for (String bad : new String[] {"ready_for_delivery", "OUT_FOR_DELIVERY"}) {
            assertThatThrownBy(() -> StaffOrderRequests.queue(query("status", bad))).as(bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
    }

    // Ticket 40
    @Test
    void theDispatchBodyIsExactlyTheVersionAndALowerCaseCanonicalUserId() {
        String person = "3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10";
        assertThat(StaffOrderRequests.dispatch(JSON.readTree(
                "{\"version\":4,\"deliveryPersonId\":\"" + person + "\"}")))
                .isEqualTo(new StaffOrderRequests.Dispatch(4, UUID.fromString(person)));
        for (String bad : new String[] {"{}", "{\"version\":4}", "{\"deliveryPersonId\":\"" + person + "\"}",
                "{\"version\":4,\"deliveryPersonId\":\"" + person.toUpperCase() + "\"}",
                "{\"version\":4,\"deliveryPersonId\":\"" + person.replace("-", "") + "\"}",
                "{\"version\":4,\"deliveryPersonId\":\"{" + person + "}\"}",
                "{\"version\":4,\"deliveryPersonId\":\" " + person + "\"}",
                "{\"version\":4,\"deliveryPersonId\":\"not-a-uuid\"}", "{\"version\":4,\"deliveryPersonId\":null}",
                "{\"version\":4,\"deliveryPersonId\":5}", "{\"version\":4,\"deliveryPersonId\":[\"" + person + "\"]}",
                "{\"version\":-1,\"deliveryPersonId\":\"" + person + "\"}",
                "{\"version\":\"4\",\"deliveryPersonId\":\"" + person + "\"}",
                "{\"version\":4,\"deliveryPersonId\":\"" + person + "\",\"note\":\"x\"}", "[]", "null"}) {
            assertThatThrownBy(() -> StaffOrderRequests.dispatch(JSON.readTree(bad))).as(bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
        assertThatThrownBy(() -> StaffOrderRequests.dispatch(null)).isInstanceOf(InvalidRequestException.class);
    }

    // Ticket 41 U-B2
    @Test
    void theQueueTakesTheFailedFilterButNoOtherOutcomeStatus() {
        assertThat(StaffOrderRequests.queue(query("status", "FAILED_DELIVERY")))
                .isEqualTo(new StaffOrderRequests.Queue("FAILED_DELIVERY", false, false, false, null, 0));
        for (String bad : new String[] {"failed_delivery", "DELIVERED", "RETURNED"}) {
            assertThatThrownBy(() -> StaffOrderRequests.queue(query("status", bad))).as(bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
        assertThatThrownBy(() -> StaffOrderRequests.queue(query("status", "FAILED_DELIVERY", "review", "PENDING")))
                .isInstanceOf(InvalidRequestException.class);
    }

    // Ticket 41 U-B2 (D8)
    @Test
    void theReturnedBodyIsExactlyTheVersion() {
        assertThat(StaffOrderRequests.returnedVersion(JSON.readTree("{\"version\":9}"))).isEqualTo(9);
        for (String bad : new String[] {"{}", "{\"version\":-1}", "{\"version\":\"9\"}",
                "{\"version\":9,\"note\":\"x\"}", "[]", "null"}) {
            assertThatThrownBy(() -> StaffOrderRequests.returnedVersion(JSON.readTree(bad))).as(bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
    }

    // Ticket 41 U-B2 (D5, T37-REASON)
    @Test
    void theFailedBodyIsAVersionAndAStrippedNoteOfOneTo500CodeUnits() {
        assertThat(failed(3, "  Nobody home, phone off.\n  "))
                .isEqualTo(new StaffOrderRequests.Failed(3, "Nobody home, phone off."));
        assertThat(failed(0, "a\nb").note()).isEqualTo("a\nb");
        assertThat(failed(0, " ".repeat(10) + "n".repeat(500) + "\t").note()).hasSize(500);
        assertThat(failed(0, "n".repeat(498) + "\uD83D\uDE00").note()).hasSize(500);
        // The shared T37-REASON rule: String.strip() keeps no-break spaces and U+FEFF, as the reject reason does.
        assertThat(failed(0, "\u00A0").note()).isEqualTo("\u00A0");
        assertThat(failed(0, "\uFEFF").note()).isEqualTo("\uFEFF");
        for (String note : new String[] {"", " ", "   \n\t ", "n".repeat(501), "n".repeat(499) + "\uD83D\uDE00",
                "a\u0000b", "a\rb", "a\tb", "a\u001Bb", "a\u007Fb", "a\uD83Db", "r\uDE00"}) {
            assertThatThrownBy(() -> failed(0, note)).as("length " + note.length())
                    .isInstanceOf(InvalidRequestException.class);
        }
        for (String bad : new String[] {"{}", "{\"version\":0}", "{\"note\":\"x\"}",
                "{\"version\":0,\"note\":null}", "{\"version\":0,\"note\":5}", "{\"version\":0,\"note\":[\"x\"]}",
                "{\"version\":-1,\"note\":\"x\"}", "{\"version\":\"0\",\"note\":\"x\"}",
                "{\"version\":0,\"reason\":\"x\"}", "{\"version\":0,\"note\":\"x\",\"reason\":\"y\"}",
                "{\"version\":0,\"note\":\"x\",\"deliveryPersonId\":\"y\"}", "[]", "null"}) {
            assertThatThrownBy(() -> StaffOrderRequests.failed(JSON.readTree(bad))).as(bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
        assertThatThrownBy(() -> StaffOrderRequests.failed(null)).isInstanceOf(InvalidRequestException.class);
        assertThat(new StaffOrderRequests.Failed(3, "secret-note").toString())
                .isEqualTo("Failed[version=3]").doesNotContain("secret-note");
    }

    // Ticket 38 U-B2 (D10)
    @Test
    void theCancelBodyIsAVersionAndAStrippedReasonOfOneTo500CodeUnits() {
        assertThat(cancel(3, "  Customer called; duplicate order\n  "))
                .isEqualTo(new StaffOrderRequests.Reject(3, "Customer called; duplicate order"));
        assertThat(cancel(0, "r".repeat(500)).reason()).hasSize(500);
        for (String reason : new String[] {"", "   ", "\n", "r".repeat(501), "a\u0007b", "a\tb", "a\rb",
                "\uD800 lone"}) {
            assertThatThrownBy(() -> cancel(0, reason)).as("length " + reason.length())
                    .isInstanceOf(InvalidRequestException.class);
        }
        for (String bad : new String[] {"{}", "{\"version\":0}", "{\"reason\":\"x\"}",
                "{\"version\":0,\"reason\":null}", "{\"version\":0,\"reason\":7}",
                "{\"version\":0,\"reason\":[\"x\"]}", "{\"version\":-1,\"reason\":\"x\"}",
                "{\"version\":\"1\",\"reason\":\"x\"}", "{\"version\":0,\"reason\":\"x\",\"byCustomer\":true}",
                "{\"version\":0,\"note\":\"x\"}", "[]", "null"}) {
            assertThatThrownBy(() -> StaffOrderRequests.cancel(JSON.readTree(bad))).as(bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
        assertThatThrownBy(() -> StaffOrderRequests.cancel(null)).isInstanceOf(InvalidRequestException.class);
    }

    private static StaffOrderRequests.Reject cancel(long version, String reason) {
        return StaffOrderRequests.cancel(JSON.createObjectNode().put("version", version).put("reason", reason));
    }

    // Ticket 43 U-B3 (D3): exactly version, reason (one of two exact upper-case codes) and a stripped note.
    @Test
    void theCancellationRequestBodyIsExactlyVersionReasonAndANote() {
        assertThat(StaffOrderRequests.requestCancellation(JSON.readTree(
                "{\"version\":8,\"reason\":\"CUSTOMER_REQUEST\",\"note\":\"  Customer called 10:05\\n \"}")))
                .isEqualTo(new StaffOrderRequests.RequestCancellation(8, CancellationRules.Reason.CUSTOMER_REQUEST,
                        "Customer called 10:05"));
        assertThat(requestBody(0, "STORE_CAUSED", "n".repeat(500)).note()).hasSize(500);
        assertThat(requestBody(9007199254740991L, "STORE_CAUSED", "x").version()).isEqualTo(9007199254740991L);
        for (String bad : new String[] {"{}", "[]", "null", "{\"version\":0,\"reason\":\"STORE_CAUSED\"}",
                "{\"version\":0,\"note\":\"x\"}", "{\"reason\":\"STORE_CAUSED\",\"note\":\"x\"}",
                "{\"version\":0,\"reason\":\"STORE_CAUSED\",\"note\":\"x\",\"status\":\"CANCELLED\"}",
                "{\"version\":0,\"reason\":\"STORE_CAUSED\",\"note\":\"x\",\"amount\":\"1\"}",
                "{\"version\":0,\"reason\":\"customer_request\",\"note\":\"x\"}",
                "{\"version\":0,\"reason\":\" STORE_CAUSED\",\"note\":\"x\"}",
                "{\"version\":0,\"reason\":\"\",\"note\":\"x\"}",
                "{\"version\":0,\"reason\":null,\"note\":\"x\"}",
                "{\"version\":0,\"reason\":1,\"note\":\"x\"}",
                "{\"version\":0,\"reason\":[\"STORE_CAUSED\"],\"note\":\"x\"}",
                "{\"version\":0,\"reason\":\"OTHER\",\"note\":\"x\"}",
                "{\"version\":0,\"reason\":\"STORE_CAUSED\",\"note\":\"\"}",
                "{\"version\":0,\"reason\":\"STORE_CAUSED\",\"note\":\"   \"}",
                "{\"version\":0,\"reason\":\"STORE_CAUSED\",\"note\":null}",
                "{\"version\":0,\"reason\":\"STORE_CAUSED\",\"note\":7}",
                "{\"version\":0,\"reason\":\"STORE_CAUSED\",\"note\":\"a\\tb\"}",
                "{\"version\":0,\"reason\":\"STORE_CAUSED\",\"note\":\"\\ud800 lone\"}",
                "{\"version\":-1,\"reason\":\"STORE_CAUSED\",\"note\":\"x\"}",
                "{\"version\":\"1\",\"reason\":\"STORE_CAUSED\",\"note\":\"x\"}",
                "{\"version\":1.5,\"reason\":\"STORE_CAUSED\",\"note\":\"x\"}",
                "{\"version\":9007199254740992,\"reason\":\"STORE_CAUSED\",\"note\":\"x\"}"}) {
            assertThatThrownBy(() -> StaffOrderRequests.requestCancellation(JSON.readTree(bad))).as(bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
        assertThatThrownBy(() -> requestBody(0, "STORE_CAUSED", "n".repeat(501)))
                .isInstanceOf(InvalidRequestException.class);
        assertThatThrownBy(() -> StaffOrderRequests.requestCancellation(null))
                .isInstanceOf(InvalidRequestException.class);
        assertThat(new StaffOrderRequests.RequestCancellation(3, CancellationRules.Reason.STORE_CAUSED, "secret-note")
                .toString()).isEqualTo("RequestCancellation[version=3, reason=STORE_CAUSED]")
                .doesNotContain("secret-note");
    }

    // Ticket 43 U-B3 (D19): exactly version and a stripped note.
    @Test
    void theCoordinationNoteBodyIsExactlyVersionAndANote() {
        assertThat(StaffOrderRequests.coordinationNote(JSON.readTree("{\"version\":10,\"note\":\" Called dp \"}")))
                .isEqualTo(new StaffOrderRequests.CoordinationNote(10, "Called dp"));
        assertThat(StaffOrderRequests.coordinationNote(
                JSON.createObjectNode().put("version", 0).put("note", "n".repeat(500))).note()).hasSize(500);
        for (String bad : new String[] {"{}", "[]", "null", "{\"version\":0}", "{\"note\":\"x\"}",
                "{\"version\":0,\"note\":\"x\",\"reason\":\"STORE_CAUSED\"}",
                "{\"version\":0,\"note\":\"\"}", "{\"version\":0,\"note\":\" \\n \"}",
                "{\"version\":0,\"note\":null}", "{\"version\":0,\"note\":7}",
                "{\"version\":0,\"note\":\"a\\u0007b\"}", "{\"version\":-1,\"note\":\"x\"}",
                "{\"version\":\"1\",\"note\":\"x\"}", "{\"version\":1.5,\"note\":\"x\"}"}) {
            assertThatThrownBy(() -> StaffOrderRequests.coordinationNote(JSON.readTree(bad))).as(bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
        assertThatThrownBy(() -> StaffOrderRequests.coordinationNote(
                JSON.createObjectNode().put("version", 0).put("note", "n".repeat(501))))
                .isInstanceOf(InvalidRequestException.class);
        assertThatThrownBy(() -> StaffOrderRequests.coordinationNote(null)).isInstanceOf(InvalidRequestException.class);
        assertThat(new StaffOrderRequests.CoordinationNote(3, "secret-note").toString())
                .isEqualTo("CoordinationNote[version=3]").doesNotContain("secret-note");
    }

    private static StaffOrderRequests.RequestCancellation requestBody(long version, String reason, String note) {
        return StaffOrderRequests.requestCancellation(
                JSON.createObjectNode().put("version", version).put("reason", reason).put("note", note));
    }

    // Ticket 39 U-B4 (D2)
    @Test
    void theReviseBodyIsExactlyVersionChangesAndANote() {
        var body = StaffOrderRequests.revise(JSON.readTree(
                "{\"version\":4,\"changes\":[{\"line\":1,\"quantity\":0},{\"line\":50,\"quantity\":98}],"
                        + "\"note\":\"  Agreed by phone  \"}"));
        assertThat(body.version()).isEqualTo(4);
        assertThat(body.changes()).containsExactly(new RevisionRules.Change(1, 0), new RevisionRules.Change(50, 98));
        assertThat(body.note()).isEqualTo("Agreed by phone");
        assertThat(revise("{\"note\":\"n\",\"changes\":[{\"quantity\":2,\"line\":7}],\"version\":0}").changes())
                .containsExactly(new RevisionRules.Change(7, 2));
        assertThat(revise(reviseBody("[" + changeList(50) + "]", "\"" + "n".repeat(500) + "\"")).note()).hasSize(500);
        assertThat(revise(reviseBody("[" + changeList(50) + "]", "\"n\"")).changes()).hasSize(50);
    }

    // Ticket 39 U-B4 (D2)
    @Test
    void theReviseBodyRefusesEveryBadShape() {
        String change = "{\"line\":1,\"quantity\":0}";
        String ok = "[" + change + "]";
        for (String bad : new String[] {
                "null", "[]", "{}", "{\"version\":0}", "{\"version\":0,\"changes\":" + ok + "}",
                "{\"changes\":" + ok + ",\"note\":\"n\"}",
                "{\"version\":0,\"changes\":" + ok + ",\"note\":\"n\",\"reason\":\"x\"}",
                "{\"version\":0,\"changes\":" + ok + ",\"note\":\"n\",\"total\":\"1.00\"}",
                "{\"version\":0,\"changes\":" + ok + ",\"note\":\"n\",\"deliveryFee\":\"0.00\"}",
                "{\"version\":0,\"changes\":" + ok + ",\"note\":\"n\",\"lines\":[]}",
                "{\"version\":0,\"changes\":" + ok + ",\"note\":\"n\",\"status\":\"CANCELLED\"}",
                "{\"version\":-1,\"changes\":" + ok + ",\"note\":\"n\"}",
                "{\"version\":\"1\",\"changes\":" + ok + ",\"note\":\"n\"}",
                "{\"version\":1.5,\"changes\":" + ok + ",\"note\":\"n\"}",
                reviseBody("[]", "\"n\""), reviseBody("[" + changeList(51) + "]", "\"n\""),
                reviseBody("{}", "\"n\""), reviseBody("null", "\"n\""), reviseBody("\"x\"", "\"n\""),
                reviseBody("[{\"line\":1}]", "\"n\""), reviseBody("[{\"quantity\":0}]", "\"n\""),
                reviseBody("[{\"line\":1,\"quantity\":0,\"extra\":1}]", "\"n\""),
                reviseBody("[{\"line\":1,\"quantity\":0,\"price\":\"1.00\"}]", "\"n\""),
                reviseBody("[{\"line\":0,\"quantity\":0}]", "\"n\""),
                reviseBody("[{\"line\":51,\"quantity\":0}]", "\"n\""),
                reviseBody("[{\"line\":1.5,\"quantity\":0}]", "\"n\""),
                reviseBody("[{\"line\":\"1\",\"quantity\":0}]", "\"n\""),
                reviseBody("[{\"line\":null,\"quantity\":0}]", "\"n\""),
                reviseBody("[{\"line\":1,\"quantity\":-1}]", "\"n\""),
                reviseBody("[{\"line\":1,\"quantity\":99}]", "\"n\""),
                reviseBody("[{\"line\":1,\"quantity\":2.5}]", "\"n\""),
                reviseBody("[{\"line\":1,\"quantity\":\"2\"}]", "\"n\""),
                reviseBody("[{\"line\":1,\"quantity\":null}]", "\"n\""),
                reviseBody("[" + change + "," + change + "]", "\"n\""),
                reviseBody("[{\"line\":1,\"quantity\":0},{\"line\":1,\"quantity\":0}]", "\"n\""),
                reviseBody(ok, "\"\""), reviseBody(ok, "\"   \""), reviseBody(ok, "null"), reviseBody(ok, "7"),
                reviseBody(ok, "[\"n\"]"), reviseBody(ok, "\"" + "n".repeat(501) + "\""),
                reviseBody(ok, "\"a\\tb\""), reviseBody(ok, "\"\\ud800 lone\"")}) {
            assertThatThrownBy(() -> StaffOrderRequests.revise(JSON.readTree(bad))).as(bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
        assertThatThrownBy(() -> StaffOrderRequests.revise(null)).isInstanceOf(InvalidRequestException.class);
    }

    // Ticket 39 U-B4 (D2): the text forms hold no note, line or quantity
    @Test
    void theReviseTextFormHoldsTheVersionOnly() {
        var body = revise("{\"version\":4,\"changes\":[{\"line\":12,\"quantity\":3}],\"note\":\"Secret agreement\"}");
        assertThat(body.toString()).isEqualTo("Revise[version=4]");
        assertThat(body.changes().get(0).toString()).doesNotContain("12", "3");
    }

    private static StaffOrderRequests.Revise revise(String body) {
        return StaffOrderRequests.revise(JSON.readTree(body));
    }

    private static String reviseBody(String changes, String note) {
        return "{\"version\":0,\"changes\":" + changes + ",\"note\":" + note + "}";
    }

    private static String changeList(int count) {
        var changes = new ArrayList<String>();
        for (int line = 1; line <= count; line++) {
            changes.add("{\"line\":" + line + ",\"quantity\":0}");
        }
        return String.join(",", changes);
    }

    // Ticket 42 U-B2 (C5)
    @Test
    void theCollectionKeyTakesOnlyDueAndNeverWithAnotherFilter() {
        assertThat(StaffOrderRequests.queue(query("collection", "DUE")))
                .isEqualTo(new StaffOrderRequests.Queue(null, false, true, false, null, 0));
        assertThat(StaffOrderRequests.queue(query("collection", "DUE", "page", "4")))
                .isEqualTo(new StaffOrderRequests.Queue(null, false, true, false, null, 4));
        for (String[] bad : new String[][] {{"collection", "due"}, {"collection", ""}, {"collection", "PAID"},
                {"collection", "COLLECTED"}, {"collection", "NOT_COLLECTED"}, {"collection", "DUE", "status", "PLACED"},
                {"status", "FAILED_DELIVERY", "collection", "DUE"}, {"collection", "DUE", "review", "PENDING"},
                {"review", "PENDING", "collection", "DUE"}, {"collection", "DUE", "page", "01"},
                {"collection", "DUE", "payment", "NOT_COLLECTED"}}) {
            assertThatThrownBy(() -> StaffOrderRequests.queue(query(bad))).as(Arrays.toString(bad))
                    .isInstanceOf(InvalidRequestException.class);
        }
        var repeated = new LinkedMultiValueMap<String, String>();
        repeated.put("collection", List.of("DUE", "DUE"));
        assertThatThrownBy(() -> StaffOrderRequests.queue(repeated)).isInstanceOf(InvalidRequestException.class);
    }

    // Ticket 42 U-B2 (C2, D5)
    @Test
    void theAmountIsACanonicalPositiveStringOfAtMostElevenDigitsAndTwoDecimals() {
        for (String[] good : new String[][] {{"316", "316.00"}, {"316.5", "316.50"}, {"316.00", "316.00"},
                {"0.01", "0.01"}, {"0.5", "0.50"}, {"99999999999.99", "99999999999.99"}, {"10", "10.00"}}) {
            var amount = collection(recordBody(1, good[0], "2026-12-10T08:15:00Z", null)).amount();
            assertThat(amount).as(good[0]).isEqualTo(new BigDecimal(good[1]));
            assertThat(amount.scale()).isEqualTo(2);
        }
        for (String bad : new String[] {"\"0\"", "\"0.00\"", "\"0.0\"", "\"-1\"", "\"1.234\"", "\"0316\"",
                "\"1e3\"", "\" 316\"", "\"316 \"", "\"+5\"", "\".5\"", "\"5.\"", "\"1,000\"", "\"\"",
                "\"NaN\"", "\"123456789012\"", "\"123456789012.00\"", "316", "316.5", "null", "[\"1\"]",
                "true"}) {
            assertThatThrownBy(() -> collection("{\"version\":1,\"amount\":" + bad
                    + ",\"collectedAt\":\"2026-12-10T08:15:00Z\",\"note\":null}")).as(bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
    }

    /**
     * Ticket 65 U-B8: the amount of the collection, refund-review and refund-record bodies is a typed numeric field.
     * Bengali digits map to 0-9 before the canonical pattern, so each body gives the Latin result; 12 digits, a
     * Bengali letter, another script and a stray separator are refused as with Latin.
     */
    @Test
    void bengaliDigitAmountsGiveTheLatinResultInTheCollectionAndBothRefundBodies() {
        String bengali = "\u09E9\u09E7\u09EC.\u09EB\u09E6";   // 316.50
        assertThat(collection(recordBody(1, bengali, "2026-12-10T08:15:00Z", null)).amount())
                .isEqualTo(new BigDecimal("316.50"));
        assertThat(StaffOrderRequests.refundReview(JSON.readTree("{\"version\":12,\"outcome\":\"APPROVE\","
                + "\"amount\":\"\u09E7\u09E6\u09EA\u09E6\",\"reason\":\"x\"}")).amount())
                .isEqualTo(new BigDecimal("1040.00"));
        assertThat(StaffOrderRequests.refundRecord(JSON.readTree(refundRecordBody("9", "\"" + bengali + "\"",
                "\"2026-12-13\"", "\"r\"", "null"))).amount()).isEqualTo(new BigDecimal("316.50"));
        for (String bad : new String[] {"\u09E6", "\u09E6.\u09E6\u09E6", "\u09E7\u09E8\u09E9\u09EA\u09EB\u09EC\u09ED\u09EE"
                + "\u09EF\u09E6\u09E7\u09E8", "\u09E7\u09E6\u09E6\u09E6\u09E6\u09E6\u09E6\u09E6\u09E6\u09E6\u09E6\u09E6", "\u09E7,\u09E6\u09E6\u09E6",
                "\u09E7.\u09E8\u09E9\u09EA", "\u09E7\u0985", "\u09E7\u0663", "\u09E6\u09E7"}) {
            assertThatThrownBy(() -> collection(recordBody(1, bad, "2026-12-10T08:15:00Z", null))).as(bad)
                    .isInstanceOf(InvalidRequestException.class);
            assertThatThrownBy(() -> StaffOrderRequests.refundRecord(JSON.readTree(refundRecordBody("9",
                    "\"" + bad + "\"", "\"2026-12-13\"", "\"r\"", "null")))).as(bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
    }

    // Ticket 42 U-B2 (C2, D6)
    @Test
    void theCollectionTimeIsAUtcInstantWithSecondsAndAtMostSixFractionDigits() {
        assertThat(collection(recordBody(1, "1", "2026-12-10T08:15:00Z", null)).collectedAt())
                .isEqualTo(Instant.parse("2026-12-10T08:15:00Z"));
        assertThat(collection(recordBody(1, "1", "2026-12-10T08:15:07.123456Z", null)).collectedAt())
                .isEqualTo(Instant.parse("2026-12-10T08:15:07.123456Z"));
        assertThat(collection(recordBody(1, "1", "2024-02-29T23:59:59.9Z", null)).collectedAt())
                .isEqualTo(Instant.parse("2024-02-29T23:59:59.900Z"));
        for (String bad : new String[] {"2026-12-10T08:15:00", "2026-12-10T08:15:00+06:00", "2026-12-10T08:15Z",
                "2026-12-10T08:15:00.1234567Z", "2026-12-10T08:15:00.Z", "2026-02-30T08:15:00Z", "2025-02-29T08:15:00Z",
                "2026-13-01T08:15:00Z", "2026-12-32T08:15:00Z", "2026-12-10T24:00:00Z", "2026-12-10T23:59:60Z",
                "2026-12-10T08:60:00Z", "2026-12-10", "2026-12-10t08:15:00z", " 2026-12-10T08:15:00Z", ""}) {
            assertThatThrownBy(() -> collection(recordBody(1, "1", bad, null))).as(bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
        for (String bad : new String[] {"1765000000", "null", "[\"2026-12-10T08:15:00Z\"]"}) {
            assertThatThrownBy(() -> collection("{\"version\":1,\"amount\":\"1\",\"collectedAt\":" + bad
                    + ",\"note\":null}")).as(bad).isInstanceOf(InvalidRequestException.class);
        }
    }

    // Ticket 42 U-B2 (C2, D7, T37-REASON)
    @Test
    void theRecordBodyIsExactAndItsNoteIsNullOrStrippedFreeText() {
        var parsed = collection(recordBody(7, "316.00", "2026-12-10T08:15:00Z", "  Cash counted.\n "));
        assertThat(parsed).isEqualTo(new StaffOrderRequests.Collection(7, new BigDecimal("316.00"),
                Instant.parse("2026-12-10T08:15:00Z"), "Cash counted."));
        assertThat(collection(recordBody(0, "316", "2026-12-10T08:15:00Z", null)).note()).isNull();
        // OD5 needs the payable total, so a differing amount without a note still parses; the service refuses it.
        assertThat(collection(recordBody(0, "3160", "2026-12-10T08:15:00Z", null)).amount())
                .isEqualTo(new BigDecimal("3160.00"));
        assertThat(collection(recordBody(0, "1", "2026-12-10T08:15:00Z", "n".repeat(498) + "\uD83D\uDE00")).note())
                .hasSize(500);
        for (String note : new String[] {"", "   ", "\n", "n".repeat(501), "a\u0007b", "a\tb", "a\rb", "a\uD800b"}) {
            assertThatThrownBy(() -> collection(recordBody(0, "1", "2026-12-10T08:15:00Z", note)))
                    .as("length " + note.length()).isInstanceOf(InvalidRequestException.class);
        }
        String time = "\"collectedAt\":\"2026-12-10T08:15:00Z\"";
        for (String bad : new String[] {"{}", "[]", "null", "0",
                "{\"version\":1,\"amount\":\"1\"," + time + "}",
                "{\"amount\":\"1\"," + time + ",\"note\":null}",
                "{\"version\":1," + time + ",\"note\":null}",
                "{\"version\":1,\"amount\":\"1\",\"note\":null}",
                "{\"version\":1,\"amount\":\"1\"," + time + ",\"note\":null,\"state\":\"x\"}",
                "{\"version\":-1,\"amount\":\"1\"," + time + ",\"note\":null}",
                "{\"version\":\"1\",\"amount\":\"1\"," + time + ",\"note\":null}",
                "{\"version\":1.5,\"amount\":\"1\"," + time + ",\"note\":null}",
                "{\"version\":9007199254740992,\"amount\":\"1\"," + time + ",\"note\":null}",
                "{\"version\":1,\"amount\":\"1\"," + time + ",\"note\":7}",
                "{\"version\":1,\"amount\":\"1\"," + time + ",\"note\":[\"x\"]}"}) {
            assertThatThrownBy(() -> collection(bad)).as(bad).isInstanceOf(InvalidRequestException.class);
        }
        assertThatThrownBy(() -> StaffOrderRequests.collection(null)).isInstanceOf(InvalidRequestException.class);
        assertThat(parsed.toString()).isEqualTo("Collection[version=7]").doesNotContain("316", "Cash", "08:15");
    }

    // Ticket 42 U-B2 (C3, T37-REASON)
    @Test
    void theVoidBodyIsAVersionAndARequiredStrippedReason() {
        var parsed = StaffOrderRequests.voidCollection(
                JSON.createObjectNode().put("version", 8).put("reason", "  Typed 3160 instead of 316.\n"));
        assertThat(parsed).isEqualTo(new StaffOrderRequests.VoidCollection(8, "Typed 3160 instead of 316."));
        for (String bad : new String[] {"{}", "[]", "null", "{\"version\":8}", "{\"reason\":\"x\"}",
                "{\"version\":8,\"reason\":null}", "{\"version\":8,\"reason\":\"\"}",
                "{\"version\":8,\"reason\":\"  \"}", "{\"version\":8,\"reason\":7}",
                "{\"version\":8,\"reason\":\"a\\u0007b\"}", "{\"version\":-1,\"reason\":\"x\"}",
                "{\"version\":8,\"reason\":\"x\",\"amount\":\"1.00\"}",
                "{\"version\":8,\"reason\":\"" + "r".repeat(501) + "\"}"}) {
            assertThatThrownBy(() -> StaffOrderRequests.voidCollection(JSON.readTree(bad))).as(bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
        assertThat(parsed.toString()).isEqualTo("VoidCollection[version=8]").doesNotContain("Typed");
    }

    // Ticket 35 U-B2 (A5); Ticket 36 A3 adds APPROVED
    @Test
    void theRefundKeyTakesOnlyPendingOrApprovedAndNeverWithAnotherFilter() {
        assertThat(StaffOrderRequests.queue(query("refund", "PENDING")))
                .isEqualTo(new StaffOrderRequests.Queue(null, false, false, false, "PENDING", 0));
        assertThat(StaffOrderRequests.queue(query("refund", "PENDING", "page", "3")))
                .isEqualTo(new StaffOrderRequests.Queue(null, false, false, false, "PENDING", 3));
        assertThat(StaffOrderRequests.queue(query("refund", "APPROVED")))
                .isEqualTo(new StaffOrderRequests.Queue(null, false, false, false, "APPROVED", 0));
        assertThat(StaffOrderRequests.queue(query("page", "2", "refund", "APPROVED")))
                .isEqualTo(new StaffOrderRequests.Queue(null, false, false, false, "APPROVED", 2));
        for (String[] bad : new String[][] {{"refund", "pending"}, {"refund", "approved"}, {"refund", "COMPLETED"},
                {"refund", ""}, {"refund", "APPROVED", "status", "DELIVERED"},
                {"status", "DELIVERED", "refund", "APPROVED"}, {"refund", "APPROVED", "review", "PENDING"},
                {"refund", "APPROVED", "collection", "DUE"}, {"refund", "APPROVED", "messages", "FAILED"},
                {"refund", "APPROVED", "page", "-1"},
                {"refund", "PENDING", "status", "DELIVERED"}, {"status", "DELIVERED", "refund", "PENDING"},
                {"refund", "PENDING", "review", "PENDING"}, {"refund", "PENDING", "collection", "DUE"},
                {"refund", "PENDING", "messages", "FAILED"}, {"messages", "FAILED", "refund", "PENDING"},
                {"refund", "PENDING", "page", "-1"}, {"refunds", "PENDING"}}) {
            assertThatThrownBy(() -> StaffOrderRequests.queue(query(bad))).as(Arrays.toString(bad))
                    .isInstanceOf(InvalidRequestException.class);
        }
        var repeated = new LinkedMultiValueMap<String, String>();
        repeated.put("refund", List.of("PENDING", "PENDING"));
        assertThatThrownBy(() -> StaffOrderRequests.queue(repeated)).isInstanceOf(InvalidRequestException.class);
        var both = new LinkedMultiValueMap<String, String>();
        both.put("refund", List.of("PENDING", "APPROVED"));
        assertThatThrownBy(() -> StaffOrderRequests.queue(both)).isInstanceOf(InvalidRequestException.class);
    }

    private static String refundRecordBody(String version, String amount, String refundedOn, String reference,
                                           String note) {
        return "{\"version\":" + version + ",\"amount\":" + amount + ",\"refundedOn\":" + refundedOn
                + ",\"reference\":" + reference + ",\"note\":" + note + "}";
    }

    // Ticket 36 U-B2 (A2)
    @Test
    void theRefundRecordBodyIsExactWithAStrictDateAndAStrippedSingleLineReference() {
        var parsed = StaffOrderRequests.refundRecord(JSON.readTree(refundRecordBody("9", "\"200\"", "\"2026-12-13\"",
                "\"  Cash receipt 0142  \"", "null")));
        assertThat(parsed).isEqualTo(new StaffOrderRequests.RefundRecordBody(9, new BigDecimal("200.00"),
                java.time.LocalDate.of(2026, 12, 13), "Cash receipt 0142", null));
        assertThat(parsed.amount().scale()).isEqualTo(2);
        var noted = StaffOrderRequests.refundRecord(JSON.readTree("{\"note\":\" Counter \\n deal \",\"reference\":\"R\","
                + "\"refundedOn\":\"2026-02-28\",\"amount\":\"0.01\",\"version\":0}"));
        assertThat(noted.note()).isEqualTo("Counter \n deal");
        assertThat(noted.version()).isZero();
        assertThat(StaffOrderRequests.refundRecord(JSON.readTree(refundRecordBody("1", "\"1.00\"",
                "\"2024-02-29\"", "\"" + "r".repeat(100) + "\"", "\"" + "n".repeat(500) + "\""))).note())
                .hasSize(500);
        for (String bad : new String[] {"{}", "[]", "null", "\"x\"",
                // keys: missing, extra, wrong case
                "{\"version\":1,\"amount\":\"1.00\",\"refundedOn\":\"2026-12-13\",\"reference\":\"r\"}",
                "{\"version\":1,\"amount\":\"1.00\",\"refundedOn\":\"2026-12-13\",\"note\":null}",
                "{\"version\":1,\"amount\":\"1.00\",\"reference\":\"r\",\"note\":null}",
                refundRecordBody("1", "\"1.00\"", "\"2026-12-13\"", "\"r\"", "null").replace("}",
                        ",\"state\":\"COMPLETED\"}"),
                refundRecordBody("1", "\"1.00\"", "\"2026-12-13\"", "\"r\"", "null").replace("refundedOn",
                        "refundedon"),
                // version
                refundRecordBody("-1", "\"1.00\"", "\"2026-12-13\"", "\"r\"", "null"),
                refundRecordBody("\"1\"", "\"1.00\"", "\"2026-12-13\"", "\"r\"", "null"),
                refundRecordBody("1.5", "\"1.00\"", "\"2026-12-13\"", "\"r\"", "null"),
                refundRecordBody("9007199254740992", "\"1.00\"", "\"2026-12-13\"", "\"r\"", "null"),
                // amount
                refundRecordBody("1", "\"0\"", "\"2026-12-13\"", "\"r\"", "null"),
                refundRecordBody("1", "\"0.00\"", "\"2026-12-13\"", "\"r\"", "null"),
                refundRecordBody("1", "\"1.001\"", "\"2026-12-13\"", "\"r\"", "null"),
                refundRecordBody("1", "\"-1\"", "\"2026-12-13\"", "\"r\"", "null"),
                refundRecordBody("1", "\"1e3\"", "\"2026-12-13\"", "\"r\"", "null"),
                refundRecordBody("1", "1", "\"2026-12-13\"", "\"r\"", "null"),
                refundRecordBody("1", "null", "\"2026-12-13\"", "\"r\"", "null"),
                // date: not real, a timestamp, padded, other shapes, not a string
                refundRecordBody("1", "\"1.00\"", "\"2026-02-30\"", "\"r\"", "null"),
                refundRecordBody("1", "\"1.00\"", "\"2026-13-01\"", "\"r\"", "null"),
                refundRecordBody("1", "\"1.00\"", "\"2025-02-29\"", "\"r\"", "null"),
                refundRecordBody("1", "\"1.00\"", "\"2026-12-14T00:00\"", "\"r\"", "null"),
                refundRecordBody("1", "\"1.00\"", "\" 2026-12-14\"", "\"r\"", "null"),
                refundRecordBody("1", "\"1.00\"", "\"2026-12-14 \"", "\"r\"", "null"),
                refundRecordBody("1", "\"1.00\"", "\"14-12-2026\"", "\"r\"", "null"),
                refundRecordBody("1", "\"1.00\"", "\"2026/12/14\"", "\"r\"", "null"),
                refundRecordBody("1", "\"1.00\"", "\"2026-1-4\"", "\"r\"", "null"),
                refundRecordBody("1", "\"1.00\"", "20261214", "\"r\"", "null"),
                refundRecordBody("1", "\"1.00\"", "true", "\"r\"", "null"),
                refundRecordBody("1", "\"1.00\"", "null", "\"r\"", "null"),
                // reference: blank, 101, control characters (a line feed too), not a string, null
                refundRecordBody("1", "\"1.00\"", "\"2026-12-13\"", "\"\"", "null"),
                refundRecordBody("1", "\"1.00\"", "\"2026-12-13\"", "\"   \"", "null"),
                refundRecordBody("1", "\"1.00\"", "\"2026-12-13\"", "\"" + "r".repeat(101) + "\"", "null"),
                refundRecordBody("1", "\"1.00\"", "\"2026-12-13\"", "\"a\\nb\"", "null"),
                refundRecordBody("1", "\"1.00\"", "\"2026-12-13\"", "\"a\\rb\"", "null"),
                refundRecordBody("1", "\"1.00\"", "\"2026-12-13\"", "\"a\\tb\"", "null"),
                refundRecordBody("1", "\"1.00\"", "\"2026-12-13\"", "\"a\\u0000b\"", "null"),
                refundRecordBody("1", "\"1.00\"", "\"2026-12-13\"", "\"a\\ud800b\"", "null"),
                // reference: the Unicode line and paragraph separators (a single line, D8)
                refundRecordBody("1", "\"1.00\"", "\"2026-12-13\"", "\"a\\u2028b\"", "null"),
                refundRecordBody("1", "\"1.00\"", "\"2026-12-13\"", "\"a\\u2029b\"", "null"),
                refundRecordBody("1", "\"1.00\"", "\"2026-12-13\"", "7", "null"),
                refundRecordBody("1", "\"1.00\"", "\"2026-12-13\"", "null", "null"),
                // note: blank, 501, a carriage return, a lone surrogate, not a string
                refundRecordBody("1", "\"1.00\"", "\"2026-12-13\"", "\"r\"", "\"   \""),
                refundRecordBody("1", "\"1.00\"", "\"2026-12-13\"", "\"r\"", "\"" + "n".repeat(501) + "\""),
                refundRecordBody("1", "\"1.00\"", "\"2026-12-13\"", "\"r\"", "\"a\\rb\""),
                refundRecordBody("1", "\"1.00\"", "\"2026-12-13\"", "\"r\"", "\"a\\ud800b\""),
                refundRecordBody("1", "\"1.00\"", "\"2026-12-13\"", "\"r\"", "7")}) {
            assertThatThrownBy(() -> StaffOrderRequests.refundRecord(JSON.readTree(bad))).as(bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
        assertThat(StaffOrderRequests.refundRecord(JSON.readTree(refundRecordBody("1", "\"1.00\"", "\"2026-12-13\"",
                "\"r\"", "\"a\\u2028b\""))).note()).as("a note may hold a line separator").isEqualTo("a\u2028b");
        assertThat(parsed.toString()).isEqualTo("RefundRecordBody[version=9]").doesNotContain("200", "Cash", "2026");
    }

    // Ticket 35 U-B2 (A3, OD4)
    @Test
    void theRefundReviewBodyIsExactPerOutcomeWithARequiredStrippedReason() {
        var approve = StaffOrderRequests.refundReview(JSON.readTree(
                "{\"version\":12,\"outcome\":\"APPROVE\",\"amount\":\"1040\",\"reason\":\"  Cash counted.\\n\"}"));
        assertThat(approve).isEqualTo(new StaffOrderRequests.Review(12, StaffOrderRequests.Outcome.APPROVE,
                new BigDecimal("1040.00"), "Cash counted."));
        assertThat(approve.amount().scale()).isEqualTo(2);
        var reject = StaffOrderRequests.refundReview(JSON.readTree(
                "{\"reason\":\"Not eligible\",\"outcome\":\"REJECT\",\"version\":0}"));
        assertThat(reject).isEqualTo(new StaffOrderRequests.Review(0, StaffOrderRequests.Outcome.REJECT, null,
                "Not eligible"));
        for (String bad : new String[] {"{}", "[]", "null", "\"x\"",
                "{\"version\":1,\"outcome\":\"APPROVE\",\"reason\":\"x\"}",
                "{\"version\":1,\"outcome\":\"REJECT\",\"amount\":\"1.00\",\"reason\":\"x\"}",
                "{\"version\":1,\"outcome\":\"approve\",\"amount\":\"1.00\",\"reason\":\"x\"}",
                "{\"version\":1,\"outcome\":\"WITHDRAW\",\"reason\":\"x\"}",
                "{\"version\":1,\"outcome\":null,\"reason\":\"x\"}",
                "{\"version\":1,\"outcome\":1,\"reason\":\"x\"}",
                "{\"version\":1,\"outcome\":\"REJECT\"}",
                "{\"version\":1,\"outcome\":\"REJECT\",\"reason\":\"  \"}",
                "{\"version\":1,\"outcome\":\"REJECT\",\"reason\":null}",
                "{\"version\":1,\"outcome\":\"REJECT\",\"reason\":\"" + "r".repeat(501) + "\"}",
                "{\"version\":-1,\"outcome\":\"REJECT\",\"reason\":\"x\"}",
                "{\"version\":\"1\",\"outcome\":\"REJECT\",\"reason\":\"x\"}",
                "{\"version\":1,\"outcome\":\"APPROVE\",\"amount\":\"0\",\"reason\":\"x\"}",
                "{\"version\":1,\"outcome\":\"APPROVE\",\"amount\":\"0.00\",\"reason\":\"x\"}",
                "{\"version\":1,\"outcome\":\"APPROVE\",\"amount\":\"1.001\",\"reason\":\"x\"}",
                "{\"version\":1,\"outcome\":\"APPROVE\",\"amount\":\"01\",\"reason\":\"x\"}",
                "{\"version\":1,\"outcome\":\"APPROVE\",\"amount\":1,\"reason\":\"x\"}",
                "{\"version\":1,\"outcome\":\"APPROVE\",\"amount\":\"-1\",\"reason\":\"x\"}",
                "{\"version\":1,\"outcome\":\"REJECT\",\"reason\":\"x\",\"requestId\":\"r\"}"}) {
            assertThatThrownBy(() -> StaffOrderRequests.refundReview(JSON.readTree(bad))).as(bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
        assertThat(approve.toString()).isEqualTo("Review[version=12, outcome=APPROVE]")
                .doesNotContain("1040", "Cash");
    }

    private static StaffOrderRequests.Collection collection(String body) {
        return StaffOrderRequests.collection(JSON.readTree(body));
    }

    private static String recordBody(long version, String amount, String collectedAt, String note) {
        var body = JSON.createObjectNode().put("version", version).put("amount", amount).put("collectedAt", collectedAt);
        if (note == null) body.putNull("note");
        else body.put("note", note);
        return body.toString();
    }

    private static StaffOrderRequests.Failed failed(long version, String note) {
        return StaffOrderRequests.failed(JSON.createObjectNode().put("version", version).put("note", note));
    }

    private static StaffOrderRequests.Reject reject(long version, String reason) {
        var body = JSON.createObjectNode().put("version", version).put("reason", reason);
        return StaffOrderRequests.reject(body);
    }

    private static LinkedMultiValueMap<String, String> query(String... pairs) {
        var query = new LinkedMultiValueMap<String, String>();
        for (int i = 0; i < pairs.length; i += 2) query.add(pairs[i], pairs[i + 1]);
        return query;
    }
}
