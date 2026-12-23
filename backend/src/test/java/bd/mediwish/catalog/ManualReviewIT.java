package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.sql.SQLException;
import java.time.Duration;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.CheckoutApi.STAFF_ORDERS;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.ManualReviewTestApi.REVIEW_QUEUE;
import static bd.mediwish.catalog.ManualReviewTestApi.approveBody;
import static bd.mediwish.catalog.ManualReviewTestApi.latestReview;
import static bd.mediwish.catalog.ManualReviewTestApi.rejectBody;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 37 (C1–C4, C6, C10, C12–C14, C18, D10; AC1–AC4) on real PostgreSQL with Orders placed over HTTP. The review is
 * derived from the snapshot lines and the decisions (C2), and a later catalog {@code requireValidation} change never
 * changes it; the Review queue lists only flagged, undecided {@code PLACED}/{@code CONFIRMED} Orders, oldest first
 * (C1); an approval records the current contents revision and writes no outbox row (C3); a rejection cancels the Order
 * with one review row, one status change and one {@code ORDER_REJECTED} outbox row at one instant, keeping the money
 * (C6); customers see only {@code CANCELLED} (C14); a decided or unflagged Order is refused (C4); the D10 reason bounds
 * with the edges stored whole (C13); the notice goes on the {@code ORDER_PLACED} channels with the exact texts and the
 * reason read at send time (C10). Cross-story: 14, 25, 26, 30, 33, 34.
 */
@Tag("integration")
@Tag("contract")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ManualReviewIT {
    private static final String REASON = "Synthetic: prescription unclear";

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        moderator = api.actor("MODERATOR");
        admin = checkout.admin();
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-37-01: a derivation (C2), b distinct queue (C1)
    @Test
    void theReviewQueueListsOnlyUndecidedFlaggedOrdersOldestFirst() throws Exception {
        var customer = notifications.customer(false).actor();
        var flagged = review.flagged(customer);
        var mixed = review.mixed(null);
        var plain = review.plain(null);
        var confirmedFlagged = review.flagged(null);
        var confirmedPlain = review.plain(customer);
        confirm(confirmedFlagged.id(), 0);
        confirm(confirmedPlain.id(), 0);

        var expected = new LinkedHashMap<ManualReviewTestApi.Placed, String>();
        expected.put(flagged, "PENDING");
        expected.put(mixed, "PENDING");
        expected.put(plain, "NOT_REQUIRED");
        expected.put(confirmedFlagged, "PENDING");
        expected.put(confirmedPlain, "NOT_REQUIRED");
        for (var entry : expected.entrySet()) {
            String id = entry.getKey().id();
            assertThat(review.detail(moderator, id)).containsEntry("review", entry.getValue())
                    .containsEntry("reviews", List.of());
            assertThat(review.reviewRows(id)).isEmpty();
            assertThat(review.queueItem(moderator, "", id)).containsEntry("review", entry.getValue());
        }

        int[] a = review.findInQueue(moderator, REVIEW_QUEUE, flagged.id());
        int[] g = review.findInQueue(moderator, REVIEW_QUEUE, mixed.id());
        int[] q = review.findInQueue(moderator, REVIEW_QUEUE, confirmedFlagged.id());
        assertThat(a).as("flagged account Order listed").isNotNull();
        assertThat(g).as("mixed guest Order listed").isNotNull();
        assertThat(q).as("confirmed flagged Order listed").isNotNull();
        assertThat(before(a, g) && before(g, q)).as("placement order, oldest first").isTrue();
        assertThat(review.findInQueue(moderator, REVIEW_QUEUE, plain.id())).isNull();
        assertThat(review.findInQueue(moderator, REVIEW_QUEUE, confirmedPlain.id())).isNull();
        assertThat(review.findInQueue(moderator, "?status=PLACED", flagged.id())).isNotNull();
        assertThat(checkout.staffQueue(admin, REVIEW_QUEUE).body()).as("Admin sees the same")
                .isEqualTo(checkout.staffQueue(moderator, REVIEW_QUEUE).body());
        assertError(checkout.staffQueue(moderator, "?review=PENDING&status=PLACED"), 400, "INVALID_REQUEST");
    }

    // IT-37-04: a, b, c (owner OQ7; R1; C12; @cross-14-37, @cross-25-37): the snapshot line decides, not the catalog.
    @Test
    @Tag("regression")
    void laterFlagChangesNeverChangeAPlacedOrdersReview() throws Exception {
        var flaggedProduct = review.flaggedProduct();
        var plainProduct = checkout.listed("MEDICINE", "20.00", null);
        var pending = review.place(null, line(flaggedProduct.get("id"), 1));
        var rejected = review.place(null, line(flaggedProduct.get("id"), 1));
        var approved = review.place(null, line(flaggedProduct.get("id"), 1));
        var plain = review.place(null, line(plainProduct.get("id"), 1));
        assertThat(review.reject(moderator, rejected.id(), 0, "Synthetic: not suitable").statusCode()).isEqualTo(200);
        assertThat(review.approve(moderator, approved.id(), 0).statusCode()).isEqualTo(200);
        var lines = new LinkedHashMap<String, List<String>>();
        for (var order : List.of(pending, rejected, approved, plain)) lines.put(order.id(), lines(order.id()));
        assertThat(flaggedLines(pending.id())).containsExactly(true);
        assertThat(flaggedLines(plain.id())).containsExactly(false);

        var off = api.edit(admin, flaggedProduct, Map.of("requireValidation", false));
        assertThat(off).containsEntry("requireValidation", false);
        assertReviews("flag off", pending, rejected, approved, lines);
        var placedWhileOff = review.place(null, line(flaggedProduct.get("id"), 1));
        assertThat(review.detail(moderator, placedWhileOff.id())).as("positive control: the edit took effect")
                .containsEntry("review", "NOT_REQUIRED");

        assertThat(api.edit(admin, off, Map.of("requireValidation", true))).containsEntry("requireValidation", true);
        assertReviews("flag on again", pending, rejected, approved, lines);
        var placedWhileOn = review.place(null, line(flaggedProduct.get("id"), 1));
        assertThat(review.detail(moderator, placedWhileOn.id())).as("positive control: the edit took effect")
                .containsEntry("review", "PENDING");

        assertThat(api.edit(admin, plainProduct, Map.of("requireValidation", true)))
                .containsEntry("requireValidation", true);
        assertThat(review.detail(moderator, plain.id())).containsEntry("review", "NOT_REQUIRED");
        assertThat(review.findInQueue(moderator, REVIEW_QUEUE, plain.id())).isNull();
        assertThat(review.reviewRows(plain.id())).isEmpty();
        assertThat(lines(plain.id())).as("accepted lines unchanged").isEqualTo(lines.get(plain.id()));
        var later = review.place(null, line(plainProduct.get("id"), 1));
        assertThat(review.detail(moderator, later.id())).as("positive control: the edit took effect")
                .containsEntry("review", "PENDING");
    }

    // IT-37-01: c approve (C3)
    @Test
    void anApprovalRecordsTheCurrentRevisionAndWritesNoOutboxRow() throws Exception {
        var order = review.flagged(notifications.customer(true).actor());
        long version = review.version(order.id());
        var money = review.moneyFingerprint(order.id());
        var events = review.outboxEvents(order.id());

        var approved = StaffOrderIT.detail(review.approve(moderator, order.id(), version));
        assertThat(approved).containsEntry("review", "APPROVED").containsEntry("status", "PLACED")
                .containsEntry("version", (int) version + 1);
        var rows = review.reviewRows(order.id());
        assertThat(rows).singleElement().satisfies(row -> {
            assertThat(row.decision()).isEqualTo("APPROVED");
            assertThat(row.contentsRevision()).isEqualTo(review.contentsRevision(order.id())).isOne();
            assertThat(row.orderVersion()).isEqualTo(version + 1);
            assertThat(row.actor()).isEqualTo(moderator.username());
            assertThat(row.reason()).isNull();
            assertThat(row.requestId()).isNotBlank();
        });
        var entry = new LinkedHashMap<String, Object>();
        entry.put("decision", "APPROVED");
        entry.put("contentsRevision", 1);
        entry.put("at", rows.getFirst().occurredAt().toString());
        entry.put("actor", moderator.username());
        entry.put("reason", null);
        assertThat(items(approved, "reviews")).containsExactly(entry);
        assertThat(review.detail(moderator, order.id())).isEqualTo(approved);
        assertThat(review.moneyFingerprint(order.id())).isEqualTo(money);
        assertThat(review.outboxEvents(order.id())).as("no notice for an approval").isEqualTo(events);
        assertThat(review.statusChanges(order.id())).isEmpty();
        assertThat(review.findInQueue(moderator, REVIEW_QUEUE, order.id())).isNull();
        assertThat(review.queueItem(moderator, "", order.id())).containsEntry("review", "APPROVED")
                .containsEntry("status", "PLACED");
    }

    // IT-37-01: d reject, i reject a confirmed Order (C6); IT-37-04: d a rejection is not a money refund
    @Test
    void aRejectionCancelsTheOrderAtOneInstantAndKeepsTheMoney() throws Exception {
        var placed = review.mixed(null);
        var confirmed = review.flagged(notifications.customer(false).actor());
        confirm(confirmed.id(), 0);

        assertRejection(placed, admin, "  " + REASON + "  ", "PLACED");
        assertRejection(confirmed, moderator, REASON, "CONFIRMED");
        assertThat(review.statusChanges(placed.id())).containsExactly("PLACED>CANCELLED");
        assertThat(review.statusChanges(confirmed.id())).containsExactly("PLACED>CONFIRMED", "CONFIRMED>CANCELLED");
    }

    // IT-37-01: e customer projections (C14); IT-37-05: C18 the answers and views
    @Test
    void customersSeeOnlyTheCancellation() throws Exception {
        var customer = notifications.customer(true);
        var account = review.flagged(customer.actor());
        var guest = review.flagged(null);
        var verifier = api.database().query("SELECT guest_password_verifier, guest_binding_hash FROM orders "
                + "WHERE id = ?::uuid", row -> List.of(row.getString(1), row.getString(2)), guest.id()).getFirst();
        for (var order : List.of(account, guest)) {
            var rejected = review.reject(moderator, order.id(), review.version(order.id()), REASON);
            assertThat(rejected.statusCode()).isEqualTo(200);
            assertOmits(rejected, List.of(customer.email(), customer.password()));
            if (order.guest()) {
                assertOmits(rejected, verifier);
                assertOmits(rejected, NotificationTestApi.secretForms(order.guestPassword()));
            }
        }

        var accountView = review.customerView(account);
        assertThat(OrderHistoryIT.detail(accountView)).containsEntry("status", "CANCELLED");
        var guestView = review.customerView(guest);
        assertThat(GuestOrderTrackingIT.tracked(guestView)).containsEntry("status", "CANCELLED");
        for (var view : List.of(accountView, guestView)) {
            assertThat(DispatchTestApi.keys(json(view))).as("customer and guest keys")
                    .doesNotContain("review", "reviews", "reason", "actor", "decision");
            assertThat(view.body()).doesNotContain(REASON, "not approved", "\"review", "\"reason\"", "\"actor\"",
                    "\"decision\"");
            assertOmits(view, List.of(moderator.username(), admin.username()));
        }
    }

    // IT-37-01: g refused (C4; no withdrawal, owner OQ7); IT-37-05: C16 unknown and malformed ids
    @Test
    void anUnflaggedOrDecidedOrderIsRefused() throws Exception {
        var plain = review.plain(null);
        var approved = review.flagged(null);
        var rejected = review.flagged(null);
        var pending = review.flagged(null);
        long approvedFrom = review.version(approved.id());
        assertThat(review.approve(moderator, approved.id(), approvedFrom).statusCode()).isEqualTo(200);
        assertThat(review.reject(moderator, rejected.id(), 0, REASON).statusCode()).isEqualTo(200);

        long pv = review.version(plain.id());
        var plainCommands = new LinkedHashMap<String, Command>();
        plainCommands.put("approve", () -> review.approve(moderator, plain.id(), pv));
        plainCommands.put("reject", () -> review.reject(moderator, plain.id(), pv, REASON));
        assertRefused("plain", plain.id(), plainCommands);
        assertThat(review.reviewRows(plain.id())).isEmpty();

        long av = review.version(approved.id());
        var approvedCommands = new LinkedHashMap<String, Command>();
        approvedCommands.put("approve before the approval",
                () -> review.approve(moderator, approved.id(), approvedFrom));
        approvedCommands.put("approve", () -> review.approve(admin, approved.id(), av));
        approvedCommands.put("reject", () -> review.reject(admin, approved.id(), av, REASON));
        assertRefused("approved", approved.id(), approvedCommands);
        assertThat(review.detail(moderator, approved.id())).containsEntry("review", "APPROVED")
                .containsEntry("status", "PLACED").containsEntry("version", (int) approvedFrom + 1);
        assertThat(review.reviewRows(approved.id())).hasSize(1);
        assertThat(review.outboxEvents(approved.id())).doesNotContain("ORDER_REJECTED");

        long rv = review.version(rejected.id());
        var rejectedCommands = new LinkedHashMap<String, Command>();
        rejectedCommands.put("approve", () -> review.approve(moderator, rejected.id(), rv));
        rejectedCommands.put("reject", () -> review.reject(moderator, rejected.id(), rv, REASON));
        rejectedCommands.put("confirm", () -> checkout.staffConfirm(moderator, rejected.id(), Map.of("version", rv)));
        assertRefused("rejected", rejected.id(), rejectedCommands);
        assertThat(review.detail(moderator, rejected.id())).containsEntry("status", "CANCELLED")
                .containsEntry("review", "REJECTED").containsEntry("version", 1);

        var written = review.written(pending.id());
        var notFound = new HashSet<Map<String, Object>>();
        for (String path : List.of(UUID.randomUUID().toString(), "not-a-uuid", pending.id().toUpperCase(Locale.ROOT))) {
            var approve = review.approve(moderator, path, 0);
            assertError(approve, 404, "NOT_FOUND");
            assertOmits(approve, List.of(path));
            var reject = review.reject(moderator, path, 0, REASON);
            assertError(reject, 404, "NOT_FOUND");
            assertOmits(reject, List.of(path, REASON));
            notFound.add(withoutRequestId(approve));
            notFound.add(withoutRequestId(reject));
        }
        assertThat(notFound).as("one identical 404 body").hasSize(1);
        assertThat(review.written(pending.id())).isEqualTo(written);
    }

    // IT-37-05: C13 D10 reason bounds with the accepted edges stored whole; D11 no actor in a body
    @Test
    @Tag("security")
    void reasonsOutsideTheBoundsAreRefusedAndTheEdgesAreStoredWhole() throws Exception {
        String id = review.flagged(null).id();
        var before = review.written(id);
        var refused = new LinkedHashMap<String, Map.Entry<String, Object>>();
        refused.put("501 units inside spaces", Map.entry("reject", rejectBody(0, "  " + "x".repeat(501) + "  ")));
        refused.put("half a surrogate pair",                             // raw JSON: an escaped lone surrogate
                Map.entry("reject", "{\"version\":0,\"reason\":\"a\\uD83Db\"}"));
        var approveWithActor = new LinkedHashMap<String, Object>(approveBody(0));
        approveWithActor.put("actor", moderator.userId().toString());
        refused.put("actor on approve", Map.entry("approve", approveWithActor));
        var rejectWithActor = new LinkedHashMap<>(rejectBody(0, REASON));
        rejectWithActor.put("actor", moderator.userId().toString());
        refused.put("actor on reject", Map.entry("reject", rejectWithActor));
        for (var row : refused.entrySet()) {
            Object body = row.getValue().getValue();
            var answer = row.getValue().getKey().equals("approve")
                    ? review.approve(moderator, id, body) : review.reject(moderator, id, body);
            assertThat(answer.statusCode()).as(row.getKey()).isEqualTo(400);
            assertError(answer, 400, "INVALID_REQUEST");
            assertOmits(answer, List.of("x".repeat(64), REASON));
        }
        byte[] invalid = concat("{\"version\":0,\"reason\":\"Synthetic ".getBytes(StandardCharsets.US_ASCII),
                new byte[]{(byte) 0xC3, (byte) 0x28}, "\"}".getBytes(StandardCharsets.US_ASCII));
        var undecodable = rawBytes(STAFF_ORDERS + "/" + id + "/reject", moderator, invalid);
        assertThat(undecodable.statusCode()).as("invalid UTF-8").isEqualTo(400);
        assertThat(undecodable.body()).doesNotContain("Synthetic");
        assertThat(review.written(id)).as("refused bodies write nothing").isEqualTo(before);

        String emoji = "z".repeat(498) + "\uD83D\uDE00";                 // 500 UTF-16 units
        String spaces = "\u00A0Synthetic\nreason\u202F";                 // not stripped: kept and counted
        var accepted = new LinkedHashMap<String, String>();
        accepted.put("  " + emoji + "  ", emoji);
        accepted.put(spaces, spaces);
        for (var reason : accepted.entrySet()) {
            String order = review.flagged(null).id();
            var answer = StaffOrderIT.detail(review.reject(moderator, order, 0, reason.getKey()));
            assertThat(answer).containsEntry("status", "CANCELLED");
            assertThat(latestReview(answer).get("reason")).isEqualTo(reason.getValue());
            assertThat(review.reviewRows(order)).singleElement()
                    .satisfies(row -> assertThat(row.reason()).isEqualTo(reason.getValue()));
        }
    }

    // IT-37-07: a, c, d (C10; owner OQ1, OQ3; AC3); IT-37-06: d a failed notice
    @Test
    @DisplayName("IT-37-07 durable rejection notice (@cross-26-37)")
    void theRejectionNoticeGoesOnThePlacementChannelsWithTheReasonVerbatim() throws Exception {
        assertThat(api.database().query("SELECT column_name FROM information_schema.columns WHERE table_schema = ? "
                + "AND table_name = 'outbox_events'", row -> row.getString(1), api.database().schema()))
                .as("the outbox row carries no reason").isNotEmpty().doesNotContain("reason");
        var withEmail = notifications.customer(true);
        var withoutEmail = notifications.customer(false);
        var removed = notifications.customer(true);
        var latin = review.flagged(withEmail.actor());
        var bengali = review.flagged(withoutEmail.actor());
        var guest = review.flagged(null);
        var emailRemoved = review.flagged(removed.actor());
        var changed = review.flagged(withEmail.actor());
        // Ticket 32's checkout email, seeded by SQL: the channel rule must not use it.
        assertThat(api.database().update("UPDATE orders SET guest_email = ? WHERE id = ?::uuid",
                "guest." + UUID.randomUUID().toString().substring(0, 8) + "@example.test", guest.id())).isOne();
        notifications.drain();                                  // the placement notices first

        String verbatim = "Synthetic: the doctor's note {0} isn't legible\nPlease order again";
        String bangla = "সিন্থেটিক: প্রেসক্রিপশন পাওয়া যায়নি";
        String updated = REASON + " (updated)";
        reject(latin, "  " + verbatim + "  ");
        reject(bengali, bangla);
        reject(guest, REASON);
        reject(emailRemoved, REASON);
        reject(changed, REASON);
        assertThat(review.outboxEvents(changed.id())).containsExactly("ORDER_PLACED", "ORDER_REJECTED");
        notifications.changeContacts(removed, null, removed.mobile());
        // Test-only: change the stored reason after the intent is written; the notice must carry the new text.
        assertThat(api.database().update("UPDATE order_reviews SET reason = ? WHERE order_id = ?::uuid "
                + "AND decision = 'REJECTED'", updated, changed.id())).isOne();
        notifications.runOnce(t0());

        assertNotice("account with email", latin, verbatim, withEmail.email());
        assertNotice("account without email", bengali, bangla, null);
        assertNotice("guest with a checkout email", guest, REASON, null);
        assertNotice("email removed after the rejection", emailRemoved, REASON, null);
        assertNotice("stored reason changed before the send", changed, updated, withEmail.email());
        assertThat(ControlledNotificationProviders.calls()).hasSize(7).allSatisfy(call -> assertThat(call.text())
                .doesNotContain(moderator.username(), withEmail.password(), withoutEmail.password(),
                        removed.password())
                .doesNotContainIgnoringCase("refund"));

        var order = review.flagged(null);
        notifications.drain();
        reject(order, REASON);
        ControlledNotificationProviders.script("SMS", ControlledNotificationProviders.REJECT);
        notifications.runOnce(t0());
        assertThat(notifications.delivery(order.tracking(), "ORDER_REJECTED", "SMS").state()).as("failed send")
                .isEqualTo("FAILED");
        assertThat(review.detail(moderator, order.id())).as("failed send").containsEntry("status", "CANCELLED")
                .containsEntry("review", "REJECTED");
        assertThat(review.reviewRows(order.id())).as("failed send").hasSize(1);
        var event = NotificationTestApi.event(notifications.status(moderator, order.tracking()), "ORDER_REJECTED");
        assertThat(items(event, "deliveries")).as("failed send").singleElement().satisfies(delivery ->
                assertThat(delivery).containsEntry("channel", "SMS").containsEntry("state", "FAILED"));
    }

    private void confirm(String orderId, long version) throws Exception {
        assertThat(checkout.staffConfirm(moderator, orderId, Map.of("version", version)).statusCode())
                .as("confirm").isEqualTo(200);
    }

    private void reject(ManualReviewTestApi.Placed order, String reason) throws Exception {
        assertThat(review.reject(moderator, order.id(), review.version(order.id()), reason).statusCode())
                .as("reject").isEqualTo(200);
    }

    /** {@code actor} rejects the Order, which was {@code from}: one decision, status row and notice, no money moved. */
    private void assertRejection(ManualReviewTestApi.Placed order, CatalogTestApi.Actor actor, String reason,
            String from) throws Exception {
        String id = order.id();
        long version = review.version(id);
        var money = review.moneyFingerprint(id);

        var rejected = StaffOrderIT.detail(review.reject(actor, id, version, reason));
        assertThat(rejected).as(from).containsEntry("review", "REJECTED").containsEntry("status", "CANCELLED")
                .containsEntry("version", (int) version + 1);
        assertThat(review.reviewRows(id)).as(from).singleElement().satisfies(row -> {
            assertThat(row.decision()).isEqualTo("REJECTED");
            assertThat(row.reason()).as("stored stripped").isEqualTo(REASON);
            assertThat(row.actor()).isEqualTo(actor.username());
            assertThat(row.contentsRevision()).isEqualTo(review.contentsRevision(id));
            assertThat(row.orderVersion()).isEqualTo(version + 1);
            assertThat(row.requestId()).isNotBlank();
        });
        assertThat(latestReview(rejected)).as(from).containsEntry("decision", "REJECTED").containsEntry("reason", REASON)
                .containsEntry("actor", actor.username());
        assertThat(api.database().single("SELECT actor_user_id FROM order_status_changes WHERE order_id = ?::uuid "
                + "AND from_status = ? AND to_status = 'CANCELLED'", UUID.class, id, from)).as(from)
                .isEqualTo(actor.userId());
        assertThat(oneInstant(id)).as("%s: review, status change and outbox share one instant (D8)", from).isTrue();
        assertThat(review.outboxEvents(id)).as(from).filteredOn("ORDER_REJECTED"::equals).hasSize(1);
        assertThat(review.moneyFingerprint(id)).as(from).isEqualTo(money);
        var shown = review.detail(moderator, id);
        assertThat(shown).as(from)
                .containsEntry("payment", StaffOrderIT.notCollected(object(shown.get("summary")).get("total")));
        assertThat(review.queueItem(moderator, "", id)).as(from).containsEntry("review", "REJECTED")
                .containsEntry("status", "CANCELLED");
        var view = review.customerView(order);
        assertThat(order.guest() ? GuestOrderTrackingIT.tracked(view) : OrderHistoryIT.detail(view)).as(from)
                .containsEntry("status", "CANCELLED");
    }

    /** The three flagged Orders of the flag test keep their decision and their stored lines. */
    private void assertReviews(String flag, ManualReviewTestApi.Placed pending, ManualReviewTestApi.Placed rejected,
            ManualReviewTestApi.Placed approved, Map<String, List<String>> lines) throws Exception {
        assertThat(review.detail(moderator, pending.id())).as(flag).containsEntry("review", "PENDING");
        assertThat(review.findInQueue(moderator, REVIEW_QUEUE, pending.id())).as(flag).isNotNull();
        assertThat(review.dispatchEligible(moderator, pending.id())).as(flag).isFalse();
        assertThat(review.reviewRows(pending.id())).as(flag).isEmpty();
        assertThat(review.detail(moderator, rejected.id())).as(flag).containsEntry("review", "REJECTED")
                .containsEntry("status", "CANCELLED");
        assertThat(review.detail(moderator, approved.id())).as(flag).containsEntry("review", "APPROVED");
        assertThat(review.dispatchEligible(moderator, approved.id())).as(flag).isTrue();
        assertThat(review.reviewRows(approved.id())).as(flag).singleElement()
                .satisfies(row -> assertThat(row.contentsRevision()).isOne());
        assertThat(review.contentsRevision(approved.id())).as(flag).isOne();
        for (var order : List.of(pending, rejected, approved)) {
            assertThat(lines(order.id())).as("%s: the snapshot line keeps its flag", flag)
                    .isEqualTo(lines.get(order.id()));
        }
    }

    /** A command that must be refused. */
    @FunctionalInterface
    private interface Command {
        HttpResponse<String> send() throws Exception;
    }

    /** Every command is stale, and the detail and the Order's rows stay as before. */
    private void assertRefused(String order, String orderId, Map<String, Command> commands) throws Exception {
        var shown = review.detail(moderator, orderId);
        var written = review.written(orderId);
        for (var command : commands.entrySet()) {
            var answer = command.getValue().send();
            assertThat(answer.statusCode()).as("%s: %s", order, command.getKey()).isEqualTo(409);
            assertError(answer, 409, "STALE_UPDATE");
        }
        assertThat(review.detail(moderator, orderId)).as(order).isEqualTo(shown);
        assertThat(review.written(orderId)).as("%s: nothing written by a refusal", order).isEqualTo(written);
    }

    /** SMS to the delivery mobile, plus an email when given, each sent once with the exact texts. */
    private void assertNotice(String row, ManualReviewTestApi.Placed order, String reason, String email)
            throws Exception {
        var deliveries = NotificationTestApi.deliveries(api.database(), order.tracking(), "ORDER_REJECTED");
        assertThat(deliveries).as(row).extracting(NotificationTestApi.Delivery::channel)
                .isEqualTo(email == null ? List.of("SMS") : List.of("SMS", "EMAIL"));
        String mobile = api.database().single("SELECT mobile FROM orders WHERE id = ?::uuid", String.class,
                order.id());
        String body = "Medi Wish: your order " + order.tracking()
                + " was not approved and has been cancelled. Reason: " + reason;
        for (var delivery : deliveries) {
            boolean sms = delivery.channel().equals("SMS");
            assertThat(delivery.state()).as(row).isEqualTo("SENT");
            assertThat(delivery.attempts()).as(row).isOne();
            assertThat(ControlledNotificationProviders.calls(delivery.dedupeKey())).as(row).singleElement()
                    .satisfies(call -> {
                        assertThat(call.recipient()).isEqualTo(sms ? mobile : email);
                        assertThat(call.text()).isEqualTo(body);
                        if (!sms) {
                            assertThat(call.subject())
                                    .isEqualTo("Your Medi Wish order " + order.tracking() + " was not approved");
                        }
                    });
        }
    }

    private static Map<String, Object> withoutRequestId(HttpResponse<String> response) {
        var body = new HashMap<>(json(response));
        body.remove("requestId");
        return body;
    }

    /** Whether {@code a} comes before {@code b} in queue (page, index) order. */
    private static boolean before(int[] a, int[] b) { return a[0] < b[0] || a[0] == b[0] && a[1] < b[1]; }

    private boolean oneInstant(String orderId) throws Exception {
        return api.database().single("SELECT (SELECT occurred_at FROM order_reviews WHERE order_id = ?::uuid) "
                + "= (SELECT occurred_at FROM order_status_changes WHERE order_id = ?::uuid AND to_status = 'CANCELLED') "
                + "AND (SELECT occurred_at FROM order_reviews WHERE order_id = ?::uuid) "
                + "= (SELECT created_at FROM outbox_events WHERE order_id = ?::uuid AND event_type = 'ORDER_REJECTED')",
                Boolean.class, orderId, orderId, orderId, orderId);
    }

    private List<Boolean> flaggedLines(String orderId) throws SQLException {
        return api.database().query("SELECT require_validation FROM order_lines WHERE order_id = ?::uuid "
                + "ORDER BY line_number", row -> row.getBoolean(1), orderId);
    }

    private List<String> lines(String orderId) throws SQLException {
        return api.database().query("SELECT r::text FROM order_lines r WHERE order_id = ?::uuid ORDER BY r::text",
                row -> row.getString(1), orderId);
    }

    /** A JSON body sent byte for byte: nothing re-encodes it. */
    private HttpResponse<String> rawBytes(String path, CatalogTestApi.Actor actor, byte[] body) throws Exception {
        String origin = api.application().uri("/").toString();
        var uri = URI.create(origin.substring(0, origin.length() - 1) + path);
        try (var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build()) {
            var request = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(10))
                    .header("Authorization", "Bearer " + actor.token()).header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofByteArray(body));
            return client.send(request.build(), HttpResponse.BodyHandlers.ofString());
        }
    }

    private static byte[] concat(byte[]... parts) {
        var out = new ByteArrayOutputStream();
        for (byte[] part : parts) out.writeBytes(part);
        return out.toByteArray();
    }
}
