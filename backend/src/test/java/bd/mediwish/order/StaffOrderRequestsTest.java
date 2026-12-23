package bd.mediwish.order;

import bd.mediwish.auth.InvalidRequestException;
import org.junit.jupiter.api.Test;
import org.springframework.util.LinkedMultiValueMap;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import java.util.function.Function;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 34 U-B1: the queue's query keys and the confirm body (contract 4.1, 4.4). Ticket 37 U-B2: the {@code review}
 * key, the approve body and the reject body with its reason rule (D10). Ticket 41 U-B2: the Failed filter, the returned
 * body and the failed body with the reason rule applied to {@code note}. Ticket 42 U-B2: the {@code collection} filter
 * and the collection record and void bodies (C2, C3). Ticket 38 U-B2: the support cancellation body. Ticket 39 U-B4: the
 * revise body. Ticket 35 U-B2: the {@code refund} filter (A5) and the refund review body (A3). Ticket 36 U-B2: the
 * Refund record body (A2). Ticket 43 U-B3: the cancellation request and coordination note bodies. Ticket 52 U1: the
 * {@code messages} filter. No text form holds an entered value. The Order id is parsed by {@code OrderHistoryRequests}.
 */
class StaffOrderRequestsTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final String PERSON = "3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10";
    private static final String TIME = "2026-12-10T08:15:00Z";

    // Ticket 34 U-B1, 35, 36, 37, 40, 41, 42 and 52
    @Test
    void theQueueTakesOneKnownFilterAndACanonicalPageAndRefusesAnyOtherQuery() {
        accepted(new StaffOrderRequests.Queue(null, false, false, false, null, 0));
        accepted(new StaffOrderRequests.Queue("PLACED", false, false, false, null, 0), "status", "PLACED");
        accepted(new StaffOrderRequests.Queue("CONFIRMED", false, false, false, null, 3),
                "status", "CONFIRMED", "page", "3");
        accepted(new StaffOrderRequests.Queue("READY_FOR_DELIVERY", false, false, false, null, 0),
                "status", "READY_FOR_DELIVERY");
        accepted(new StaffOrderRequests.Queue("FAILED_DELIVERY", false, false, false, null, 0),
                "status", "FAILED_DELIVERY");
        accepted(new StaffOrderRequests.Queue(null, true, false, false, null, 0), "review", "PENDING");
        accepted(new StaffOrderRequests.Queue(null, false, true, false, null, 0), "collection", "DUE");
        accepted(new StaffOrderRequests.Queue(null, false, false, true, null, 0), "messages", "FAILED");
        accepted(new StaffOrderRequests.Queue(null, false, false, false, "PENDING", 0), "refund", "PENDING");
        accepted(new StaffOrderRequests.Queue(null, false, false, false, "APPROVED", 2),
                "page", "2", "refund", "APPROVED");
        accepted(new StaffOrderRequests.Queue(null, false, false, false, null, 999_999_999), "page", "999999999");

        for (String[] bad : new String[][] {
                {"status", "placed"}, {"status", ""}, {"status", "ALL"}, {"status", "DELIVERED"},
                {"status", "OUT_FOR_DELIVERY"}, {"status", "CANCELLED"}, {"status", "RETURNED"},
                {"status", "ready_for_delivery"}, {"status", "failed_delivery"},
                {"page", "-1"}, {"page", "01"}, {"page", ""}, {"page", "1000000000"}, {"page", "1.0"},
                {"collection", "DUE", "page", "01"}, {"refund", "APPROVED", "page", "-1"},
                {"review", "pending"}, {"review", ""}, {"review", "APPROVED"}, {"review", "REJECTED"},
                {"review", "NOT_REQUIRED"},
                {"collection", "due"}, {"collection", ""}, {"collection", "PAID"}, {"collection", "COLLECTED"},
                {"collection", "NOT_COLLECTED"},
                {"messages", "failed"}, {"messages", ""}, {"messages", "SENT"},
                {"refund", "pending"}, {"refund", "approved"}, {"refund", ""}, {"refund", "COMPLETED"},
                {"size", "50"}, {"sort", "placedAt"}, {"trackingNumber", "MW-7K3Q-92XD"}, {"refunds", "PENDING"},
                {"messages", "FAILED", "include", "payload"}, {"collection", "DUE", "payment", "NOT_COLLECTED"}}) {
            assertThatThrownBy(() -> StaffOrderRequests.queue(query(bad))).as(Arrays.toString(bad))
                    .isInstanceOf(InvalidRequestException.class);
        }

        String[][] filters = {{"status", "PLACED"}, {"review", "PENDING"}, {"collection", "DUE"},
                {"messages", "FAILED"}, {"refund", "PENDING"}};
        for (int first = 0; first < filters.length; first++) {
            for (int second = first + 1; second < filters.length; second++) {
                var two = query(filters[first][0], filters[first][1], filters[second][0], filters[second][1]);
                assertThatThrownBy(() -> StaffOrderRequests.queue(two)).as(two.toString())
                        .isInstanceOf(InvalidRequestException.class);
            }
        }
        for (String[] repeat : new String[][] {{"status", "PLACED", "PLACED"}, {"review", "PENDING", "PENDING"},
                {"collection", "DUE", "DUE"}, {"messages", "FAILED", "FAILED"}, {"refund", "PENDING", "PENDING"},
                {"refund", "PENDING", "APPROVED"}, {"page", "0", "1"}}) {
            var repeated = query(repeat[0], repeat[1], repeat[0], repeat[2]);
            assertThatThrownBy(() -> StaffOrderRequests.queue(repeated)).as(repeated.toString())
                    .isInstanceOf(InvalidRequestException.class);
        }
    }

    // Ticket 34 U-B1, 35, 36, 37, 38, 39, 40, 41, 42 and 43: exact keys, so no body can set a status, price or actor
    @Test
    void everyBodyTakesExactlyItsOwnKeys() {
        for (Body body : bodies()) {
            assertThat(body.parse().apply(JSON.readTree(body.json()))).as(body.name()).isEqualTo(body.expected());
            for (String key : JSON.readTree(body.json()).propertyNames()) {
                ObjectNode without = object(body.json());
                without.remove(key);
                refused(body, without, "without " + key);
            }
            refused(body, object(body.json()).put(body.extraKey(), "x"), "extra " + body.extraKey());
            for (String other : new String[] {"null", "[]", "0", "\"x\""}) {
                refused(body, JSON.readTree(other), other);
            }
            refused(body, null, "no body");
        }
        // A key is matched by its exact spelling.
        assertThatThrownBy(() -> StaffOrderRequests.confirmVersion(JSON.readTree("{\"Version\":0}")))
                .isInstanceOf(InvalidRequestException.class);
        assertThatThrownBy(() -> StaffOrderRequests.refundRecord(JSON.readTree(refundRecordBody("1", "\"1.00\"",
                "\"2026-12-13\"", "\"r\"", "null").replace("refundedOn", "refundedon"))))
                .isInstanceOf(InvalidRequestException.class);
    }

    // Ticket 34 U-B1
    @Test
    void theVersionIsAJsonIntegerFromZeroTo2Pow53Minus1() {
        for (String good : new String[] {"0", "7", "9007199254740991"}) {
            assertThat(StaffOrderRequests.confirmVersion(JSON.readTree("{\"version\":" + good + "}"))).as(good)
                    .isEqualTo(Long.parseLong(good));
        }
        for (String bad : new String[] {"\"0\"", "-1", "1.5", "1.0", "null", "true", "9007199254740992", "1e3",
                "123456789012345678901234567890", "{}"}) {
            assertThatThrownBy(() -> StaffOrderRequests.confirmVersion(JSON.readTree("{\"version\":" + bad + "}")))
                    .as(bad).isInstanceOf(InvalidRequestException.class);
        }
        for (Body body : bodies()) {
            refused(body, object(body.json()).put("version", -1), "version -1");
        }
    }

    // Ticket 37 U-B2 (D10), T37-REASON
    @Test
    void freeTextIsStrippedAndHoldsOneTo500CodeUnits() {
        assertThat(note("  Synthetic: needs a prescriber's check {0}\n  "))
                .isEqualTo("Synthetic: needs a prescriber's check {0}");
        assertThat(note(" ".repeat(10) + "r".repeat(500) + "\t")).isEqualTo("r".repeat(500));
        // A non-BMP character counts as two UTF-16 code units: 498 + 2 = 500. Java's strip() keeps U+00A0, U+202F and
        // U+FEFF, so they are stored and counted.
        for (String kept : new String[] {"x", "a\nb", "r".repeat(500), "\u09B0".repeat(500),
                "r".repeat(498) + "\uD83D\uDE00", "\u00A0r\u202F", "\uFEFFr", "\u00A0", "\uFEFF", "a\u2028b"}) {
            assertThat(note(kept)).as("length " + kept.length()).isEqualTo(kept);
        }
        for (String bad : new String[] {"", " ", "\n", "   \n\t ", "r".repeat(501), "r".repeat(499) + "\uD83D\uDE00",
                "\u00A0" + "r".repeat(499) + "\u202F",
                "a\u0000b", "a\u0007b", "a\rb", "a\tb", "a\u001Bb", "a\u007Fb", "a\u0085b",
                // An unpaired surrogate, high or low, inside or at either end: PgJDBC would store it as '?'.
                "a\uD83Db", "a\uDE00b", "\uD83D", "r\uDE00", "\uD800 lone", "\uDE00\uD83D"}) {
            assertThatThrownBy(() -> note(bad)).as("length " + bad.length())
                    .isInstanceOf(InvalidRequestException.class);
        }

        for (Body body : bodies()) {
            if (body.textKey() == null) continue;
            for (String bad : new String[] {"\"   \"", "\"" + "n".repeat(501) + "\"", "\"a\\tb\"", "7", "[\"x\"]"}) {
                ObjectNode changed = object(body.json());
                changed.set(body.textKey(), JSON.readTree(bad));
                refused(body, changed, body.textKey() + " " + bad);
            }
            String longest = "n".repeat(500);
            ObjectNode full = object(body.json()).put(body.textKey(), longest);
            assertThatCode(() -> assertThat(body.parse().apply(full))
                    .hasFieldOrPropertyWithValue(body.textKey(), longest))
                    .as(body.name()).doesNotThrowAnyException();
            if (!body.noteOptional()) {
                ObjectNode none = object(body.json());
                none.putNull(body.textKey());
                refused(body, none, body.textKey() + " null");
            }
        }
        // Only the collection and Refund record notes may be null; the service decides when one is required (OD5, D5).
        assertThat(collection(recordBody(0, "316", TIME, null)).note()).isNull();
        assertThat(refundRecord("\"r\"", "null").note()).isNull();
        var noted = StaffOrderRequests.refundRecord(JSON.readTree("{\"note\":\" Counter \\n deal \",\"reference\":\"R\","
                + "\"refundedOn\":\"2026-02-28\",\"amount\":\"0.01\",\"version\":0}"));
        assertThat(noted.note()).isEqualTo("Counter \n deal");
        assertThat(noted.version()).isZero();
        assertThat(refundRecord("\"r\"", "\"" + "n".repeat(500) + "\"").note()).hasSize(500);
        assertThat(refundRecord("\"r\"", "\"a\\u2028b\"").note()).as("a note may hold a line separator")
                .isEqualTo("a\u2028b");
    }

    // Ticket 40
    @Test
    void theDispatchBodyIsExactlyTheVersionAndALowerCaseCanonicalUserId() {
        assertThat(StaffOrderRequests.dispatch(JSON.readTree(
                "{\"version\":4,\"deliveryPersonId\":\"" + PERSON + "\"}")))
                .isEqualTo(new StaffOrderRequests.Dispatch(4, UUID.fromString(PERSON)));
        for (String bad : new String[] {"\"" + PERSON.toUpperCase() + "\"", "\"" + PERSON.replace("-", "") + "\"",
                "\"{" + PERSON + "}\"", "\"" + PERSON.substring(1) + "\"", "\" " + PERSON + "\"", "\"not-a-uuid\"",
                "[\"" + PERSON + "\"]", "null", "5"}) {
            assertThatThrownBy(() -> StaffOrderRequests.dispatch(JSON.readTree(
                    "{\"version\":4,\"deliveryPersonId\":" + bad + "}"))).as(bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
    }

    // Ticket 43 U-B3 (D3)
    @Test
    void theCancellationRequestTakesOnlyItsTwoReasonCodes() {
        assertThat(cancellationRequest("\"CUSTOMER_REQUEST\"").reason())
                .isEqualTo(CancellationRules.Reason.CUSTOMER_REQUEST);
        assertThat(cancellationRequest("\"STORE_CAUSED\"").reason())
                .isEqualTo(CancellationRules.Reason.STORE_CAUSED);
        for (String bad : new String[] {"\"customer_request\"", "\" STORE_CAUSED\"", "\"\"", "null", "1",
                "[\"STORE_CAUSED\"]", "\"OTHER\""}) {
            assertThatThrownBy(() -> cancellationRequest(bad)).as(bad).isInstanceOf(InvalidRequestException.class);
        }
    }

    // Ticket 39 U-B4 (D2)
    @Test
    void theRevisedLinesAreOneTo50DistinctLinesWithAQuantityUpTo98() {
        assertThat(revise("[{\"line\":50,\"quantity\":98},{\"line\":1,\"quantity\":0}]", "\"n\"").changes())
                .containsExactly(new RevisionRules.Change(50, 98), new RevisionRules.Change(1, 0));
        assertThat(revise("[{\"quantity\":2,\"line\":7}]", "\"n\"").changes())
                .containsExactly(new RevisionRules.Change(7, 2));
        var largest = revise("[" + changeList(50) + "]", "\"" + "n".repeat(500) + "\"");
        assertThat(largest.changes()).hasSize(50);
        assertThat(largest.note()).hasSize(500);

        String change = "{\"line\":1,\"quantity\":0}";
        for (String bad : new String[] {"[]", "[" + changeList(51) + "]", "{}", "null", "\"x\"", "[1]",
                "[{\"line\":1}]", "[{\"quantity\":0}]", "[{\"line\":1,\"quantity\":0,\"extra\":1}]",
                "[{\"line\":1,\"quantity\":0,\"price\":\"1.00\"}]",
                "[{\"line\":0,\"quantity\":0}]", "[{\"line\":51,\"quantity\":0}]", "[{\"line\":1.5,\"quantity\":0}]",
                "[{\"line\":\"1\",\"quantity\":0}]", "[{\"line\":null,\"quantity\":0}]",
                "[{\"line\":1,\"quantity\":-1}]", "[{\"line\":1,\"quantity\":99}]", "[{\"line\":1,\"quantity\":2.5}]",
                "[{\"line\":1,\"quantity\":\"2\"}]", "[{\"line\":1,\"quantity\":null}]",
                "[" + change + "," + change + "]", "[" + change + ",{\"line\":1,\"quantity\":1}]"}) {
            assertThatThrownBy(() -> revise(bad, "\"n\"")).as(bad).isInstanceOf(InvalidRequestException.class);
        }
    }

    // Ticket 42 U-B2 (C2, D5)
    @Test
    void theAmountIsACanonicalPositiveStringOfAtMostElevenDigitsAndTwoDecimals() {
        // A differing amount such as 3160 still parses without a note; the service refuses it (OD5).
        for (String[] good : new String[][] {{"316", "316.00"}, {"316.5", "316.50"}, {"316.00", "316.00"},
                {"0.01", "0.01"}, {"0.5", "0.50"}, {"99999999999.99", "99999999999.99"}, {"10", "10.00"},
                {"3160", "3160.00"}}) {
            var amount = collection(recordBody(1, good[0], TIME, null)).amount();
            assertThat(amount).as(good[0]).isEqualTo(new BigDecimal(good[1]));
            assertThat(amount.scale()).isEqualTo(2);
        }
        for (String bad : new String[] {"\"0\"", "\"0.00\"", "\"0.0\"", "\"-1\"", "\"1.234\"", "\"0316\"",
                "\"1e3\"", "\" 316\"", "\"316 \"", "\"+5\"", "\".5\"", "\"5.\"", "\"1,000\"", "\"\"",
                "\"NaN\"", "\"123456789012\"", "\"123456789012.00\"", "316", "316.5", "null", "[\"1\"]",
                "true"}) {
            assertThatThrownBy(() -> collection("{\"version\":1,\"amount\":" + bad
                    + ",\"collectedAt\":\"" + TIME + "\",\"note\":null}")).as(bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
        for (String bad : new String[] {"\"0\"", "1", "\"1.001\""}) {
            assertThatThrownBy(() -> StaffOrderRequests.refundReview(JSON.readTree(
                    "{\"version\":1,\"outcome\":\"APPROVE\",\"amount\":" + bad + ",\"reason\":\"x\"}")))
                    .as("review " + bad).isInstanceOf(InvalidRequestException.class);
            assertThatThrownBy(() -> StaffOrderRequests.refundRecord(JSON.readTree(
                    refundRecordBody("1", bad, "\"2026-12-13\"", "\"r\"", "null"))))
                    .as("record " + bad).isInstanceOf(InvalidRequestException.class);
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
        assertThat(collection(recordBody(1, bengali, TIME, null)).amount()).isEqualTo(new BigDecimal("316.50"));
        assertThat(StaffOrderRequests.refundReview(JSON.readTree("{\"version\":12,\"outcome\":\"APPROVE\","
                + "\"amount\":\"\u09E7\u09E6\u09EA\u09E6\",\"reason\":\"x\"}")).amount())
                .isEqualTo(new BigDecimal("1040.00"));
        assertThat(StaffOrderRequests.refundRecord(JSON.readTree(refundRecordBody("9", "\"" + bengali + "\"",
                "\"2026-12-13\"", "\"r\"", "null"))).amount()).isEqualTo(new BigDecimal("316.50"));
        for (String bad : new String[] {"\u09E6", "\u09E6.\u09E6\u09E6", "\u09E7\u09E8\u09E9\u09EA\u09EB\u09EC\u09ED\u09EE"
                + "\u09EF\u09E6\u09E7\u09E8", "\u09E7\u09E6\u09E6\u09E6\u09E6\u09E6\u09E6\u09E6\u09E6\u09E6\u09E6\u09E6", "\u09E7,\u09E6\u09E6\u09E6",
                "\u09E7.\u09E8\u09E9\u09EA", "\u09E7\u0985", "\u09E7\u0663", "\u09E6\u09E7"}) {
            assertThatThrownBy(() -> collection(recordBody(1, bad, TIME, null))).as(bad)
                    .isInstanceOf(InvalidRequestException.class);
            assertThatThrownBy(() -> StaffOrderRequests.refundRecord(JSON.readTree(refundRecordBody("9",
                    "\"" + bad + "\"", "\"2026-12-13\"", "\"r\"", "null")))).as(bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
    }

    // Ticket 42 U-B2 (C2, D6)
    @Test
    void theCollectionTimeIsAUtcInstantWithSecondsAndAtMostSixFractionDigits() {
        assertThat(collection(recordBody(1, "1", TIME, null)).collectedAt()).isEqualTo(Instant.parse(TIME));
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

    // Ticket 36 U-B2 (A2, D8)
    @Test
    void theRefundDateIsARealCalendarDateAndTheReferenceIsOneStrippedLine() {
        for (String date : new String[] {"2026-02-28", "2024-02-29"}) {
            assertThat(StaffOrderRequests.refundRecord(JSON.readTree(
                    refundRecordBody("1", "\"1.00\"", "\"" + date + "\"", "\"r\"", "null"))).refundedOn()).as(date)
                    .isEqualTo(LocalDate.parse(date));
        }
        for (String bad : new String[] {"\"2026-02-30\"", "\"2026-13-01\"", "\"2025-02-29\"", "\"2026-12-14T00:00\"",
                "\" 2026-12-14\"", "\"2026-12-14 \"", "\"14-12-2026\"", "\"2026/12/14\"", "\"2026-1-4\"", "20261214",
                "true", "null"}) {
            assertThatThrownBy(() -> StaffOrderRequests.refundRecord(JSON.readTree(
                    refundRecordBody("1", "\"1.00\"", bad, "\"r\"", "null")))).as("date " + bad)
                    .isInstanceOf(InvalidRequestException.class);
        }

        assertThat(refundRecord("\"  Cash receipt 0142  \"", "null").reference()).isEqualTo("Cash receipt 0142");
        assertThat(refundRecord("\"" + "r".repeat(100) + "\"", "null").reference()).hasSize(100);
        // A reference is a single line: no line feed, other control character or Unicode line or paragraph separator.
        for (String bad : new String[] {"\"\"", "\"   \"", "\"" + "r".repeat(101) + "\"", "\"a\\nb\"", "\"a\\rb\"",
                "\"a\\tb\"", "\"a\\u0000b\"", "\"a\\ud800b\"", "\"a\\u2028b\"", "\"a\\u2029b\"", "7", "null"}) {
            assertThatThrownBy(() -> refundRecord(bad, "null")).as("reference " + bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
    }

    // Ticket 35 U-B2 (A3, OD4)
    @Test
    void theRefundReviewTakesAnAmountExactlyWhenItApproves() {
        assertThat(review("\"APPROVE\"", ",\"amount\":\"1040\"").amount()).isEqualTo(new BigDecimal("1040.00"));
        assertThat(review("\"REJECT\"", "").amount()).isNull();
        for (String[] bad : new String[][] {{"\"APPROVE\"", ""}, {"\"REJECT\"", ",\"amount\":\"1.00\""},
                {"\"approve\"", ",\"amount\":\"1.00\""}, {"\"WITHDRAW\"", ""}, {"null", ""}, {"1", ""}}) {
            assertThatThrownBy(() -> review(bad[0], bad[1])).as(Arrays.toString(bad))
                    .isInstanceOf(InvalidRequestException.class);
        }
    }

    // Ticket 35 (D16), 36 (D18), 39, 41 (D24), 42 (D18) and 43 (D16)
    @Test
    void noTextFormHoldsAnEnteredValue() {
        assertThat(new StaffOrderRequests.Reject(3, "secret-reason")).hasToString("Reject[version=3]");
        assertThat(new StaffOrderRequests.Failed(3, "secret-note")).hasToString("Failed[version=3]");
        assertThat(new StaffOrderRequests.RequestCancellation(3, CancellationRules.Reason.STORE_CAUSED,
                "secret-note")).hasToString("RequestCancellation[version=3, reason=STORE_CAUSED]");
        assertThat(new StaffOrderRequests.CoordinationNote(3, "secret-note"))
                .hasToString("CoordinationNote[version=3]");
        var change = new RevisionRules.Change(12, 3);
        assertThat(new StaffOrderRequests.Revise(4, List.of(change), "Secret agreement"))
                .hasToString("Revise[version=4]");
        assertThat(change).hasToString("Change");
        assertThat(new StaffOrderRequests.Collection(7, new BigDecimal("316.00"), Instant.parse(TIME),
                "Cash counted.")).hasToString("Collection[version=7]");
        assertThat(new StaffOrderRequests.VoidCollection(8, "Typed 3160 instead of 316."))
                .hasToString("VoidCollection[version=8]");
        assertThat(new StaffOrderRequests.Review(12, StaffOrderRequests.Outcome.APPROVE, new BigDecimal("1040.00"),
                "Cash counted.")).hasToString("Review[version=12, outcome=APPROVE]");
        assertThat(new StaffOrderRequests.RefundRecordBody(9, new BigDecimal("200.00"), LocalDate.of(2026, 12, 13),
                "Cash receipt 0142", "Counter deal")).hasToString("RefundRecordBody[version=9]");
    }

    /**
     * A body with a valid value, what it parses to, one key it must not take, its free text key if it has one and
     * whether that text may be {@code null}.
     */
    private record Body(String name, Function<JsonNode, Object> parse, String json, Object expected, String extraKey,
                        String textKey, boolean noteOptional) {}

    private static List<Body> bodies() {
        return List.of(
                new Body("confirm", StaffOrderRequests::confirmVersion, "{\"version\":3}", 3L, "status", null, false),
                new Body("approve", StaffOrderRequests::approveVersion, "{\"version\":3}", 3L, "note", null, false),
                new Body("returned", StaffOrderRequests::returnedVersion, "{\"version\":9}", 9L, "note", null, false),
                new Body("reject", StaffOrderRequests::reject, "{\"version\":3,\"reason\":\"  r  \"}",
                        new StaffOrderRequests.Reject(3, "r"), "note", "reason", false),
                new Body("cancel", StaffOrderRequests::cancel,
                        "{\"version\":3,\"reason\":\"  Customer called; duplicate order\\n  \"}",
                        new StaffOrderRequests.Reject(3, "Customer called; duplicate order"), "byCustomer", "reason",
                        false),
                new Body("failed", StaffOrderRequests::failed,
                        "{\"version\":3,\"note\":\"  Nobody home, phone off.\\n  \"}",
                        new StaffOrderRequests.Failed(3, "Nobody home, phone off."), "reason", "note", false),
                new Body("dispatch", StaffOrderRequests::dispatch,
                        "{\"version\":4,\"deliveryPersonId\":\"" + PERSON + "\"}",
                        new StaffOrderRequests.Dispatch(4, UUID.fromString(PERSON)), "note", null, false),
                new Body("cancellation request", StaffOrderRequests::requestCancellation,
                        "{\"version\":8,\"reason\":\"CUSTOMER_REQUEST\",\"note\":\"  Customer called 10:05\\n \"}",
                        new StaffOrderRequests.RequestCancellation(8, CancellationRules.Reason.CUSTOMER_REQUEST,
                                "Customer called 10:05"), "status", "note", false),
                new Body("coordination note", StaffOrderRequests::coordinationNote,
                        "{\"version\":10,\"note\":\" Called dp \"}",
                        new StaffOrderRequests.CoordinationNote(10, "Called dp"), "reason", "note", false),
                new Body("revise", StaffOrderRequests::revise,
                        "{\"version\":4,\"changes\":[{\"line\":1,\"quantity\":0}],\"note\":\"  Agreed by phone  \"}",
                        new StaffOrderRequests.Revise(4, List.of(new RevisionRules.Change(1, 0)), "Agreed by phone"),
                        "total", "note", false),
                new Body("collection", StaffOrderRequests::collection,
                        "{\"version\":7,\"amount\":\"316.00\",\"collectedAt\":\"" + TIME
                                + "\",\"note\":\"  Cash counted.\\n \"}",
                        new StaffOrderRequests.Collection(7, new BigDecimal("316.00"), Instant.parse(TIME),
                                "Cash counted."), "state", "note", true),
                new Body("void", StaffOrderRequests::voidCollection,
                        "{\"version\":8,\"reason\":\"  Typed 3160 instead of 316.\\n\"}",
                        new StaffOrderRequests.VoidCollection(8, "Typed 3160 instead of 316."), "amount", "reason",
                        false),
                new Body("refund approval", StaffOrderRequests::refundReview,
                        "{\"version\":12,\"outcome\":\"APPROVE\",\"amount\":\"1040\",\"reason\":\"  Cash counted.\\n\"}",
                        new StaffOrderRequests.Review(12, StaffOrderRequests.Outcome.APPROVE,
                                new BigDecimal("1040.00"), "Cash counted."), "requestId", "reason", false),
                new Body("refund rejection", StaffOrderRequests::refundReview,
                        "{\"reason\":\"Not eligible\",\"outcome\":\"REJECT\",\"version\":0}",
                        new StaffOrderRequests.Review(0, StaffOrderRequests.Outcome.REJECT, null, "Not eligible"),
                        "requestId", "reason", false),
                new Body("refund record", StaffOrderRequests::refundRecord,
                        refundRecordBody("9", "\"200\"", "\"2026-12-13\"", "\"  Cash receipt 0142  \"", "null"),
                        new StaffOrderRequests.RefundRecordBody(9, new BigDecimal("200.00"),
                                LocalDate.of(2026, 12, 13), "Cash receipt 0142", null), "state", "note", true));
    }

    private static void refused(Body body, JsonNode json, String row) {
        assertThatThrownBy(() -> body.parse().apply(json)).as(body.name() + " " + row)
                .isInstanceOf(InvalidRequestException.class);
    }

    private static ObjectNode object(String json) {
        return (ObjectNode) JSON.readTree(json);
    }

    private static void accepted(StaffOrderRequests.Queue expected, String... pairs) {
        assertThat(StaffOrderRequests.queue(query(pairs))).as(Arrays.toString(pairs)).isEqualTo(expected);
    }

    private static String note(String value) {
        return StaffOrderRequests.note(JSON.createObjectNode().put("note", value).get("note"));
    }

    private static StaffOrderRequests.RequestCancellation cancellationRequest(String reason) {
        return StaffOrderRequests.requestCancellation(
                JSON.readTree("{\"version\":0,\"reason\":" + reason + ",\"note\":\"x\"}"));
    }

    private static StaffOrderRequests.Revise revise(String changes, String note) {
        return StaffOrderRequests.revise(
                JSON.readTree("{\"version\":0,\"changes\":" + changes + ",\"note\":" + note + "}"));
    }

    private static String changeList(int count) {
        var changes = new ArrayList<String>();
        for (int line = 1; line <= count; line++) {
            changes.add("{\"line\":" + line + ",\"quantity\":0}");
        }
        return String.join(",", changes);
    }

    private static StaffOrderRequests.Review review(String outcome, String amount) {
        return StaffOrderRequests.refundReview(
                JSON.readTree("{\"version\":1,\"outcome\":" + outcome + amount + ",\"reason\":\"x\"}"));
    }

    private static String refundRecordBody(String version, String amount, String refundedOn, String reference,
                                           String note) {
        return "{\"version\":" + version + ",\"amount\":" + amount + ",\"refundedOn\":" + refundedOn
                + ",\"reference\":" + reference + ",\"note\":" + note + "}";
    }

    private static StaffOrderRequests.RefundRecordBody refundRecord(String reference, String note) {
        return StaffOrderRequests.refundRecord(
                JSON.readTree(refundRecordBody("1", "\"1.00\"", "\"2026-12-13\"", reference, note)));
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

    private static LinkedMultiValueMap<String, String> query(String... pairs) {
        var query = new LinkedMultiValueMap<String, String>();
        for (int i = 0; i < pairs.length; i += 2) query.add(pairs[i], pairs[i + 1]);
        return query;
    }
}
