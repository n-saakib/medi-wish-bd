package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.http.MediaType;
import org.springframework.web.servlet.handler.HandlerMappingIntrospector;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

import static bd.mediwish.catalog.CheckoutApi.STAFF_ORDERS;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.ManualReviewTestApi.REVIEW_QUEUE;
import static bd.mediwish.catalog.ManualReviewTestApi.latestReview;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 37 IT-37-01 (C1–C4, C6, C11, C14, C15; AC1–AC4) on real PostgreSQL with Orders placed over HTTP. The review
 * is derived from the snapshot lines and the decisions (C2); the Review queue lists only flagged, undecided
 * {@code PLACED}/{@code CONFIRMED} Orders, oldest first (C1); an approval records the current contents revision and
 * writes no outbox row (C3); a rejection cancels the Order with one review row, one status change and one
 * {@code ORDER_REJECTED} outbox row at one instant, keeping the money (C6); customers see only {@code CANCELLED} (C14);
 * line-level, note and upload input is refused (C15); a decided or unflagged Order is refused (C4); a confirm and a
 * review are independent (C11). Cross-story: 25, 30, 33, 34.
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

    // IT-37-01: a derivation (C2)
    @Test
    void theReviewIsDerivedFromTheSnapshotLines() throws Exception {
        var customer = notifications.customer(false).actor();
        var flagged = review.flagged(customer);
        var mixed = review.mixed(null);
        var plain = review.plain(null);

        for (var order : List.of(flagged, mixed)) {
            var shown = review.detail(moderator, order.id());
            assertThat(shown).containsEntry("review", "PENDING").containsEntry("reviews", List.of());
            assertThat(review.reviewRows(order.id())).isEmpty();
            assertThat(review.queueItem(moderator, "", order.id())).containsEntry("review", "PENDING");
        }
        assertThat(review.detail(moderator, plain.id())).containsEntry("review", "NOT_REQUIRED");
        assertThat(review.queueItem(moderator, "", plain.id())).containsEntry("review", "NOT_REQUIRED");
    }

    // IT-37-01: b distinct queue (C1)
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

        for (String bad : List.of("?review=PENDING&status=PLACED", "?status=PLACED&review=PENDING", "?review=APPROVED",
                "?review=REJECTED", "?review=pending", "?review=", "?review=PENDING&review=PENDING")) {
            assertError(checkout.staffQueue(moderator, bad), 400, "INVALID_REQUEST");
        }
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

    // IT-37-01: d reject (C6)
    @Test
    void aRejectionCancelsTheOrderAtOneInstantAndKeepsTheMoney() throws Exception {
        var order = review.mixed(null);
        long version = review.version(order.id());
        var money = review.moneyFingerprint(order.id());

        var rejected = StaffOrderIT.detail(review.reject(admin, order.id(), version, "  " + REASON + "  "));
        assertThat(rejected).containsEntry("review", "REJECTED").containsEntry("status", "CANCELLED")
                .containsEntry("version", (int) version + 1);
        assertThat(review.reviewRows(order.id())).singleElement().satisfies(row -> {
            assertThat(row.decision()).isEqualTo("REJECTED");
            assertThat(row.reason()).as("stored stripped").isEqualTo(REASON);
            assertThat(row.actor()).isEqualTo(admin.username());
            assertThat(row.contentsRevision()).isEqualTo(review.contentsRevision(order.id()));
            assertThat(row.orderVersion()).isEqualTo(version + 1);
            assertThat(row.requestId()).isNotBlank();
        });
        assertThat(latestReview(rejected)).containsEntry("decision", "REJECTED").containsEntry("reason", REASON)
                .containsEntry("actor", admin.username());
        assertThat(review.statusChanges(order.id())).containsExactly("PLACED>CANCELLED");
        assertThat(api.database().single("SELECT actor_user_id FROM order_status_changes WHERE order_id = ?::uuid "
                + "AND to_status = 'CANCELLED'", UUID.class, order.id())).isEqualTo(admin.userId());
        assertThat(oneInstant(order.id())).as("review, status change and outbox share one instant (D8)").isTrue();
        assertThat(review.outboxEvents(order.id())).filteredOn("ORDER_REJECTED"::equals).hasSize(1);
        assertThat(review.moneyFingerprint(order.id())).isEqualTo(money);
        assertThat(review.queueItem(moderator, "", order.id())).containsEntry("review", "REJECTED")
                .containsEntry("status", "CANCELLED");
        assertThat(GuestOrderTrackingIT.tracked(review.customerView(order))).containsEntry("status", "CANCELLED");
    }

    // IT-37-01: e customer projections (C14)
    @Test
    void customersSeeOnlyTheCancellation() throws Exception {
        var customer = notifications.customer(false).actor();
        var account = review.flagged(customer);
        var guest = review.flagged(null);
        for (var order : List.of(account, guest)) {
            assertThat(review.reject(moderator, order.id(), review.version(order.id()), REASON).statusCode())
                    .isEqualTo(200);
        }

        var accountView = review.customerView(account);
        assertThat(OrderHistoryIT.detail(accountView)).containsEntry("status", "CANCELLED");
        var guestView = review.customerView(guest);
        assertThat(GuestOrderTrackingIT.tracked(guestView)).containsEntry("status", "CANCELLED");
        for (var view : List.of(accountView.body(), guestView.body())) {
            assertThat(view).doesNotContain(REASON, "not approved", "\"review", "\"reason\"", "\"actor\"",
                    "\"decision\"");
        }
    }

    // IT-37-01: f exclusions (C15)
    @Test
    void lineLevelNoteAndUploadInputIsRefused() throws Exception {
        var order = review.flagged(null);
        long version = review.version(order.id());
        var before = review.written(order.id());

        for (var extra : List.<Map.Entry<String, Object>>of(Map.entry("lines", List.of()),
                Map.entry("lineIds", List.of(1)), Map.entry("lineNumber", 1), Map.entry("partial", true))) {
            var approve = new LinkedHashMap<String, Object>(ManualReviewTestApi.approveBody(version));
            approve.put(extra.getKey(), extra.getValue());
            assertError(review.approve(moderator, order.id(), approve), 400, "INVALID_REQUEST");
            var reject = new LinkedHashMap<>(ManualReviewTestApi.rejectBody(version, REASON));
            reject.put(extra.getKey(), extra.getValue());
            assertError(review.reject(moderator, order.id(), reject), 400, "INVALID_REQUEST");
        }
        var noted = new LinkedHashMap<String, Object>(ManualReviewTestApi.approveBody(version));
        noted.put("note", "Synthetic note");
        assertError(review.approve(moderator, order.id(), noted), 400, "INVALID_REQUEST");
        for (String command : List.of("approve", "reject")) {
            var headers = Map.of("Authorization", "Bearer " + moderator.token(), "Content-Type",
                    "multipart/form-data; boundary=mwsynthetic");
            String body = "--mwsynthetic\r\nContent-Disposition: form-data; name=\"file\"; filename=\"rx.png\"\r\n"
                    + "Content-Type: image/png\r\n\r\nsynthetic\r\n--mwsynthetic--\r\n";
            assertError(api.application().send("POST", STAFF_ORDERS + "/" + order.id() + "/" + command, headers,
                    body), 415, "INVALID_REQUEST");
        }
        assertThat(review.written(order.id())).as("nothing stored").isEqualTo(before);

        Set<String> multipart = api.application().bean(HandlerMappingIntrospector.class).getHandlerMappings().stream()
                .filter(RequestMappingHandlerMapping.class::isInstance).map(RequestMappingHandlerMapping.class::cast)
                .flatMap(mapping -> mapping.getHandlerMethods().keySet().stream())
                .filter(info -> info.getConsumesCondition().getConsumableMediaTypes().stream()
                        .anyMatch(type -> type.isCompatibleWith(MediaType.MULTIPART_FORM_DATA)))
                .flatMap(info -> info.getPatternValues().stream()).collect(Collectors.toSet());
        assertThat(multipart).as("only the catalog image and import routes take uploads").containsExactlyInAnyOrder(
                "/api/staff/catalog-imports", "/api/staff/catalog-imports/preview",
                "/api/staff/products/{productId}/images");

        assertThat(review.approve(moderator, order.id(), version).statusCode()).as("positive control").isEqualTo(200);
    }

    // IT-37-01: g refused (C4; no withdrawal, owner OQ7)
    @Test
    void anUnflaggedOrDecidedOrderIsRefused() throws Exception {
        var plain = review.plain(null);
        long plainVersion = review.version(plain.id());
        assertError(review.approve(moderator, plain.id(), plainVersion), 409, "STALE_UPDATE");
        assertError(review.reject(moderator, plain.id(), plainVersion, REASON), 409, "STALE_UPDATE");
        assertThat(review.reviewRows(plain.id())).isEmpty();
        assertThat(review.version(plain.id())).isEqualTo(plainVersion);

        var order = review.flagged(null);
        long version = review.version(order.id());
        assertThat(review.approve(moderator, order.id(), version).statusCode()).isEqualTo(200);
        var approved = review.written(order.id());
        assertError(review.approve(moderator, order.id(), version), 409, "STALE_UPDATE");
        assertError(review.reject(admin, order.id(), version + 1, REASON), 409, "STALE_UPDATE");
        assertError(review.approve(admin, order.id(), version + 1), 409, "STALE_UPDATE");
        assertThat(review.written(order.id())).as("nothing written by a refusal").isEqualTo(approved);
        assertThat(review.detail(moderator, order.id())).containsEntry("review", "APPROVED")
                .containsEntry("status", "PLACED").containsEntry("version", (int) version + 1);
        assertThat(review.reviewRows(order.id())).hasSize(1);
        assertThat(review.outboxEvents(order.id())).doesNotContain("ORDER_REJECTED");
    }

    // IT-37-01: h confirm interplay (C11)
    @Test
    void aConfirmAndAReviewAreIndependent() throws Exception {
        var approvedFirst = review.flagged(null);
        assertThat(review.approve(moderator, approvedFirst.id(), 0).statusCode()).isEqualTo(200);
        confirm(approvedFirst.id(), 1);
        assertThat(review.detail(moderator, approvedFirst.id())).containsEntry("review", "APPROVED")
                .containsEntry("status", "CONFIRMED");
        assertThat(review.contentsRevision(approvedFirst.id())).isOne();

        var confirmedFirst = review.flagged(null);
        confirm(confirmedFirst.id(), 0);
        var approved = StaffOrderIT.detail(review.approve(moderator, confirmedFirst.id(), 1));
        assertThat(approved).containsEntry("review", "APPROVED").containsEntry("status", "CONFIRMED")
                .containsEntry("version", 2);

        var rejected = review.flagged(null);
        assertThat(review.reject(moderator, rejected.id(), 0, REASON).statusCode()).isEqualTo(200);
        assertError(checkout.staffConfirm(moderator, rejected.id(), Map.of("version", 1)), 409, "STALE_UPDATE");
        assertThat(review.detail(moderator, rejected.id())).containsEntry("status", "CANCELLED")
                .containsEntry("review", "REJECTED").containsEntry("version", 1);
    }

    // IT-37-01: i reject a confirmed Order (C6)
    @Test
    void aConfirmedOrderCanBeRejected() throws Exception {
        var customer = notifications.customer(false).actor();
        var order = review.flagged(customer);
        confirm(order.id(), 0);

        var rejected = StaffOrderIT.detail(review.reject(admin, order.id(), 1, REASON));
        assertThat(rejected).containsEntry("status", "CANCELLED").containsEntry("review", "REJECTED");
        assertThat(review.statusChanges(order.id())).containsExactly("PLACED>CONFIRMED", "CONFIRMED>CANCELLED");
        assertThat(review.outboxEvents(order.id())).filteredOn("ORDER_REJECTED"::equals).hasSize(1);
        assertThat(OrderHistoryIT.detail(review.customerView(order))).containsEntry("status", "CANCELLED");
    }

    private void confirm(String orderId, long version) throws Exception {
        assertThat(checkout.staffConfirm(moderator, orderId, Map.of("version", version)).statusCode())
                .as("confirm").isEqualTo(200);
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
}
