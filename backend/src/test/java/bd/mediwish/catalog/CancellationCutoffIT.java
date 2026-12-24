package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static bd.mediwish.catalog.CancellationTestApi.CANCELLED;
import static bd.mediwish.catalog.CancellationTestApi.CONFIRMED;
import static bd.mediwish.catalog.CancellationTestApi.CUTOFFS;
import static bd.mediwish.catalog.CancellationTestApi.DEFAULT_CUTOFF;
import static bd.mediwish.catalog.CancellationTestApi.SELF_SERVICE;
import static bd.mediwish.catalog.CancellationTestApi.STATUSES;
import static bd.mediwish.catalog.CancellationTestApi.SUPPORT;
import static bd.mediwish.catalog.CancellationTestApi.accountDetail;
import static bd.mediwish.catalog.CancellationTestApi.setting;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.DELIVERED;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 38 cancellation cutoff setting on real PostgreSQL: IT-38-03 (setting and audit) and IT-38-04 a (a cutoff
 * change is not a timer). Each test starts from the default cutoff with an empty audit table ({@code @BeforeEach}
 * reset), so absolute audit assertions hold in any method order.
 */
@Tag("integration")
@DisplayName("IT-38 cancellation cutoff setting (@cross-32-38, @cross-41-38)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CancellationCutoffIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private DispatchTestApi dispatch;
    private CancellationTestApi cancels;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        dispatch = new DispatchTestApi(new ManualReviewTestApi(checkout));
        cancels = new CancellationTestApi(new DeliveryOutcomeTestApi(dispatch));
        moderator = api.actor("MODERATOR");
        admin = checkout.admin();
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void reset() throws Exception {
        ControlledNotificationProviders.reset();
        cancels.resetCutoff();
    }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // ---- IT-38-03 Cutoff setting and audit, IT-38-04 a ----

    // IT-38-04: a not a timer (K15, ACCEPTANCE-CASES 56); IT-38-02 headline rows (K3, K4, ACCEPTANCE-CASES 53-54)
    @Test
    @Tag("regression")
    void cyclingTheCutoffWritesNoOrderStatusOrOutboxRow() throws Exception {
        var k = api.actor("CUSTOMER");
        var d1 = dispatch.deliveryPerson();
        var orders = new ArrayList<ManualReviewTestApi.Placed>();
        for (String status : STATUSES) orders.add(cancels.orderIn(status, k, moderator, d1));
        notifications.drain();
        var before = cancels.orderSide();
        int audit = cancels.cutoffAudit().size();
        for (int round = 0; round < 2; round++) {
            for (String cutoff : List.of(CONFIRMED, OUT, DEFAULT_CUTOFF)) cancels.setCutoff(admin, cutoff);
        }
        notifications.drain();
        assertThat(cancels.orderSide()).as("no Order, status, outbox, assignment or review row").isEqualTo(before);
        assertThat(cancels.cutoffAudit()).hasSize(audit + 6);
        for (int i = 0; i < STATUSES.size(); i++) {
            assertThat(cancels.storedStatus(orders.get(i).id())).isEqualTo(STATUSES.get(i));
        }

        var ready = orders.get(STATUSES.indexOf(READY));
        var confirmed = orders.get(STATUSES.indexOf(CONFIRMED));
        assertThat(cancels.optionShown(ready)).as("widened").isEqualTo(SUPPORT);
        cancels.setCutoff(admin, OUT);
        assertThat(cancels.optionShown(ready)).as("widened: K3 immediately").isEqualTo(SELF_SERVICE);
        assertThat(accountDetail(cancels.selfCancel(ready))).as("widened").containsEntry("status", CANCELLED);
        assertThat(cancels.optionShown(confirmed)).as("narrowed").isEqualTo(SELF_SERVICE);
        cancels.setCutoff(admin, CONFIRMED);
        assertThat(cancels.optionShown(confirmed)).as("narrowed: K4").isEqualTo(SUPPORT);
        assertError(cancels.selfCancel(confirmed), 409, "STALE_UPDATE");
    }

    // IT-38-03: a default (K1), b each value, c same value (K3, K5), d invalid (K2), e independence (@cross-32-38)
    @Test
    @Tag("contract")
    void eachEffectiveChangeWritesOneAuditRowAndASameValueSaveWritesNone() throws Exception {
        assertThat(cancels.cutoff(admin)).as("default")
                .isEqualTo(Map.of("cutoff", DEFAULT_CUTOFF, "changes", List.of()));
        String emailColumns = cancels.guestEmailColumns();
        String previous = DEFAULT_CUTOFF;
        for (String value : List.of(CONFIRMED, OUT, DEFAULT_CUTOFF)) {
            Instant before = Instant.now();
            var response = cancels.cutoffWrite(admin, Map.of("cutoff", value));
            var shown = setting(response);
            assertThat(shown).containsEntry("cutoff", value);
            var newest = cancels.cutoffAudit().getFirst();
            assertThat(newest.oldCutoff()).isEqualTo(previous);
            assertThat(newest.newCutoff()).isEqualTo(value);
            assertThat(newest.actor()).isEqualTo(admin.username());
            assertThat(newest.at()).isBetween(before.minusSeconds(5), Instant.now().plusSeconds(5));
            assertThat(newest.requestId()).isEqualTo(response.headers().firstValue("X-Request-ID").orElseThrow());
            assertThat(items(shown, "changes").getFirst()).containsEntry("oldCutoff", previous)
                    .containsEntry("newCutoff", value).containsEntry("actor", admin.username());
            previous = value;
        }
        assertThat(cancels.cutoffAudit()).hasSize(3);
        assertThat(setting(cancels.cutoffWrite(admin, Map.of("cutoff", DEFAULT_CUTOFF)))).containsEntry("cutoff",
                DEFAULT_CUTOFF);
        assertThat(cancels.cutoffAudit()).as("same value: no row").hasSize(3);
        assertThat(cancels.guestEmailColumns()).as("Ticket 32 columns untouched").isEqualTo(emailColumns);

        // One dispatched status and one wrong letter case; the other bodies are StoreSettingsControllerTest's.
        for (String value : List.of(DELIVERED, "ready_for_delivery")) {
            assertError(cancels.cutoffWrite(admin, Map.of("cutoff", value)), 400, "INVALID_REQUEST");
        }
        assertThat(cancels.storedCutoff()).isEqualTo(DEFAULT_CUTOFF);
        assertThat(cancels.cutoffAudit()).hasSize(3);

        boolean offered = checkout.passwordEmailOffered();
        cancels.setCutoff(admin, OUT);
        assertThat(cancels.guestEmailColumns()).isEqualTo(emailColumns);
        assertThat(checkout.passwordEmailOffered()).isEqualTo(offered);
        checkout.setPasswordEmail(!offered);
        assertThat(cancels.storedCutoff()).isEqualTo(OUT);
        assertThat(cancels.cutoffAudit()).hasSize(4);
        checkout.setPasswordEmail(offered);
    }

    // IT-38-03: g bound (D20); IT-38-08: actor FK ON DELETE SET NULL, API half
    @Test
    @Tag("contract")
    void theReadReturnsTheTwentyNewestOfTwentyOneChanges() throws Exception {
        var other = api.actor("ADMIN");
        String current = DEFAULT_CUTOFF;
        for (int i = 0; i < 21; i++) {
            String next = CUTOFFS.get((CUTOFFS.indexOf(current) + 1) % CUTOFFS.size());
            cancels.setCutoff(i == 20 ? other : admin, next);
            current = next;
        }
        assertThat(items(cancels.cutoff(admin), "changes").getFirst()).containsEntry("actor", other.username());
        api.database().update("WITH s AS (DELETE FROM user_sessions WHERE user_id = ?), "
                + "r AS (DELETE FROM user_roles WHERE user_id = ?) DELETE FROM users WHERE id = ?",
                other.userId(), other.userId(), other.userId());
        var audit = cancels.cutoffAudit();
        assertThat(audit).hasSize(21);
        var changes = items(cancels.cutoff(admin), "changes");
        assertThat(changes).hasSize(20);
        assertThat(changes.getFirst()).as("the deleted Admin's change stays").containsEntry("actor", null)
                .containsEntry("newCutoff", current);
        for (int i = 0; i < 20; i++) {
            assertThat(changes.get(i)).containsEntry("oldCutoff", audit.get(i).oldCutoff())
                    .containsEntry("newCutoff", audit.get(i).newCutoff())
                    .containsEntry("actor", audit.get(i).actor());
            assertThat(Instant.parse((String) changes.get(i).get("at"))).isEqualTo(audit.get(i).at());
        }
    }
}
