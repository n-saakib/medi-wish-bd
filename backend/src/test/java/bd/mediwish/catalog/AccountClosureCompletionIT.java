package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.math.BigDecimal;
import java.net.http.HttpResponse;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static bd.mediwish.catalog.AccountClosureTestApi.ACTIVE;
import static bd.mediwish.catalog.AccountClosureTestApi.CLOSED;
import static bd.mediwish.catalog.AccountClosureTestApi.CLOSING;
import static bd.mediwish.catalog.AccountClosureTestApi.view;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 47 account closure completion (e2e plan section 8.1): IT-47-01 (immediate completion), IT-47-02 (I1: waiting,
 * resolved, completed, replayed, corrected late, probed), IT-47-03 (the last-item paths beyond I1) and IT-47-09 (the
 * retained records seen by staff, guests and reports). Real PostgreSQL, the in-process application, the controlled
 * notification providers; the sweep is off ({@code TestDatabase}) and every pass is an explicit
 * {@link AccountClosureTestApi#runClosurePass()}.
 *
 * <p>Cross-story labels: IT-47-01 {@code @cross-11-47 @cross-12-47 @cross-24-47 @cross-46-47}; IT-47-02
 * {@code @cross-35-47 @cross-36-47 @cross-41-47 @cross-42-47 @cross-26-47 @cross-03-47}; IT-47-03
 * {@code @cross-38-47 @cross-41-47 @cross-36-47}; IT-47-09 {@code @cross-13-47 @cross-30-47 @cross-34-47
 * @cross-40-47 @cross-44-47 @cross-45-47 @cross-50-47 @cross-52-47}.
 *
 * <p>Every test builds its own fresh Customers: a really closed account is never reset or reused. Every refusal or
 * "still waiting" assertion is paired, in the same test, with an accepted command or a control account that completes
 * in the same pass (the positive-control rule). Retained evidence is compared byte for byte only here, where the
 * notification worker is off (C5). Production symbols named: none; the sweep and the notification worker are reached
 * through {@link AccountClosureTestApi}, HTTP and SQL.
 */
@Tag("integration")
@DisplayName("Ticket 47 account closure completion (IT-47-01, IT-47-02, IT-47-03, IT-47-09)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AccountClosureCompletionIT {
    private static final String X01 = " (@cross-11-47 @cross-12-47 @cross-24-47 @cross-46-47)";
    private static final String X02 = " (@cross-35-47 @cross-36-47 @cross-41-47 @cross-42-47 @cross-26-47 @cross-03-47)";
    private static final String X03 = " (@cross-38-47 @cross-41-47 @cross-36-47)";
    private static final String X09 = " (@cross-13-47 @cross-30-47 @cross-34-47 @cross-40-47 @cross-44-47 @cross-45-47"
            + " @cross-50-47 @cross-52-47)";
    private static final String AUTHENTICATION_REQUIRED = "AUTHENTICATION_REQUIRED";
    private static final String AUTHENTICATION_FAILED = "AUTHENTICATION_FAILED";
    private static final String STALE = "STALE_UPDATE";
    /** The wire code of {@code UserNotFoundException} (the plan's {@code USER_NOT_FOUND}); see the docs page. */
    private static final String USER_NOT_FOUND = "NOT_FOUND";
    private static final String ACCOUNT_CLOSED_REASON = "account-closed";
    /** Keys a staff or delivery body about a retained Order never carries: the Customer's profile or address book. */
    private static final Set<String> PROFILE_KEYS = Set.of("email", "fullName", "dateOfBirth", "addresses",
            "savedAddresses", "customerId", "customerUserId", "userId", "accountState");

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private AccountClosureTestApi closure;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        closure = new AccountClosureTestApi(checkout);
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // ======================================================================================================
    // IT-47-01 immediate completion
    // ======================================================================================================

    // IT-47-01 a
    @Test
    @Tag("contract")
    @DisplayName("IT-47-01 a a request with nothing open answers CLOSED at once and removes the profile, sessions, "
            + "addresses, cart and recovery code" + X01)
    void aRequestWithNothingOpenCompletesInTheSameCall() throws Exception {
        var admin = closure.recoveryAdmin();
        var k = closure.customer();
        closure.signIn(k.account());                                            // the second session S2
        saveData(k.actor(), 3);
        assertThat(api.database().update("UPDATE users SET date_of_birth = DATE '1990-01-01' WHERE id = ?", k.id()))
                .isOne();
        assertThat(closure.editName(k.actor()).statusCode()).isEqualTo(200);
        assertError(closure.request(k.actor(), AccountClosureTestApi.password(12)), 400, "CURRENT_PASSWORD_INVALID");
        String code = closure.recoveryCode(admin, k.id());
        assertThat(code).isNotBlank();

        var before = closure.removedData(k.id());
        assertThat(before.mobile()).isNotNull();
        assertThat(before.email()).isNotNull();
        assertThat(before.fullName()).isNotNull();
        assertThat(before.dateOfBirth()).isNotNull();
        assertThat(before.addresses()).isEqualTo(3);
        assertThat(before.addressChanges()).isPositive();
        // The correct password in E1 deletes this row itself (CurrentPasswordConfirmation), so it is no proof that
        // completion deletes it: IT-47-08 d and the sweep rows (IT-47-02, 05) seed it where no password check runs.
        assertThat(before.attemptRows()).as("the wrong password left an attempt row").isOne();
        assertThat(before.cartLines()).isOne();
        assertThat(before.cartMerges()).as("a cart_merges row exists before completion").isOne();
        assertThat(before.activeSessions()).isEqualTo(2);
        assertThat(before.liveRecoveryCodes()).isOne();
        assertThat(closure.completionAudits(k.id())).isZero();
        long outbox = checkout.count("outbox_events");

        Instant lower = AccountClosureTestApi.micros(Instant.now());
        var response = closure.request(k.actor(), k.password());
        Instant upper = Instant.now();

        var shown = closure.closedView(response, k.id());
        assertThat(shown.keySet()).containsExactlyInAnyOrder("state", "requestedAt", "openItems");
        assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
        assertThat(response.headers().allValues("X-Request-ID")).hasSize(1);
        assertThat(response.headers().allValues("Set-Cookie")).as("no cookie is set or cleared").isEmpty();
        var state = closure.closedState(k.id());
        assertThat(state.closedAt()).isBetween(lower, upper);
        assertThat(state.closedAt()).as("stored with microsecond precision")
                .isEqualTo(AccountClosureTestApi.micros(state.closedAt()));
        assertThat(state.closureRequestedAt()).isEqualTo(state.closedAt());
        closure.assertRemoved(k.id());
        assertThat(closure.sessionReasons(k.id())).containsExactly(ACCOUNT_CLOSED_REASON, ACCOUNT_CLOSED_REASON);
        assertThat(closure.completionAudits(k.id())).isOne();
        assertThat(closure.audits(k.id(), "ACCOUNT_CLOSED")).isOne();
        assertThat(checkout.count("outbox_events")).as("completion sends no message (R4)").isEqualTo(outbox);
        assertThat(closure.outbox(k.id())).isZero();
    }

    // IT-47-01 b
    @Test
    @Tag("contract")
    @DisplayName("IT-47-01 b a Customer whose Orders are all settled, cancelled or rejected completes at once and "
            + "keeps every Order row byte for byte" + X01)
    void historyAloneDoesNotKeepTheAccountOpen() throws Exception {
        var f = closure.historyFixture();
        var before = closure.retainedEvidence(f.id());
        assertThat(closure.orderCount(f.id())).isEqualTo(3);
        assertThat(closure.removedData(f.id()).addresses()).isEqualTo(3);
        assertThat(closure.removedData(f.id()).cartLines()).isEqualTo(2);
        assertThat(closure.removedData(f.id()).cartMerges()).as("a cart_merges row exists").isOne();

        closure.closedView(closure.request(f.k(), f.s1().password()), f.id());

        closure.assertRemoved(f.id());
        assertThat(closure.completionAudits(f.id())).isOne();
        assertThat(closure.retainedEvidence(f.id())).as("C5: the Order-side evidence is untouched").isEqualTo(before);
        assertThat(closure.orderCount(f.id())).isEqualTo(3);
    }

    // IT-47-01 c
    @Test
    @Tag("contract")
    @DisplayName("IT-47-01 c a wrong password on a count-0 account is 400 CURRENT_PASSWORD_INVALID and removes nothing"
            + X01)
    void theWrongPasswordIsCheckedBeforeCompletion() throws Exception {
        var k = closure.customer();
        saveData(k.actor(), 1);
        var before = closure.fingerprint(k.id());
        var removed = closure.removedData(k.id());

        assertError(closure.request(k.actor(), AccountClosureTestApi.password(12)), 400, "CURRENT_PASSWORD_INVALID");

        assertThat(closure.closedState(k.id()).accountState()).isEqualTo(ACTIVE);
        assertThat(closure.closedState(k.id()).closedAt()).isNull();
        assertThat(AccountClosureTestApi.withoutAudit(closure.fingerprint(k.id()))).as("nothing removed")
                .isEqualTo(AccountClosureTestApi.withoutAudit(before));
        assertThat(closure.removedData(k.id()).addresses()).isEqualTo(removed.addresses());
        assertThat(closure.removedData(k.id()).activeSessions()).isEqualTo(removed.activeSessions());
        assertThat(closure.attempts(k.id())).as("the wrong password is counted").isOne();
        assertThat(closure.completionAudits(k.id())).isZero();

        // Positive control: the right password then completes the same account.
        closure.closedView(closure.request(k.actor(), k.password()), k.id());
        closure.assertRemoved(k.id());
    }

    // IT-47-01 d
    @Test
    @Tag("contract")
    @DisplayName("IT-47-01 d after completion every old token and the old refresh cookie are 401 and nothing is written"
            + X01)
    void everyOldCredentialIsRefusedAfterCompletion() throws Exception {
        var k = closure.customer();
        var s2 = closure.signIn(k.account());
        saveData(k.actor(), 1);
        closure.closedView(closure.request(k.actor(), k.password()), k.id());

        var removed = closure.removedData(k.id());
        var reasons = closure.sessionReasons(k.id());
        long audits = closure.auditTotal(k.id());
        var state = closure.closedState(k.id());
        var stale = k.actor();

        assertError(closure.progress(stale), 401, AUTHENTICATION_REQUIRED);
        assertError(api.send("GET", "/api/user/me/profile", stale, null), 401, AUTHENTICATION_REQUIRED);
        assertError(api.send("GET", "/api/user/me/addresses", stale, null), 401, AUTHENTICATION_REQUIRED);
        assertError(checkout.history(stale, ""), 401, AUTHENTICATION_REQUIRED);
        assertError(closure.refresh(s2), 401, AUTHENTICATION_REQUIRED);
        assertError(closure.progress(s2.actor()), 401, AUTHENTICATION_REQUIRED);

        assertThat(closure.removedData(k.id())).isEqualTo(removed);
        assertThat(closure.sessionReasons(k.id())).as("no session row is created").isEqualTo(reasons);
        assertThat(closure.auditTotal(k.id())).isEqualTo(audits);
        assertThat(closure.closedState(k.id())).isEqualTo(state);

        // Positive control: an ACTIVE Customer's same calls are accepted.
        var control = closure.customer();
        assertThat(closure.profile(control.actor())).containsKey("email");
        view(closure.progress(control.actor()), ACTIVE, 0);
        assertThat(closure.addresses(control.actor())).isEmpty();
    }

    // IT-47-01 e
    @Test
    @Tag("contract")
    @DisplayName("IT-47-01 e a request with open work keeps the 46 behaviour: waiting, nothing removed, no audit" + X01)
    void aRequestWithOpenWorkStillWaits() throws Exception {
        var f = closure.closingFixture();
        var removed = closure.removedData(f.id());
        assertThat(f.expectedOpenItems()).isEqualTo(2);

        view(closure.request(f.k(), f.s1().password()), CLOSING, 2);

        assertThat(closure.closedState(f.id()).accountState()).isEqualTo(CLOSING);
        assertThat(closure.closedState(f.id()).closedAt()).isNull();
        assertThat(closure.removedData(f.id())).as("nothing removed").isEqualTo(removed);
        assertThat(closure.activeSessions(f.id())).isEqualTo(2);
        assertThat(closure.completionAudits(f.id())).isZero();
        view(closure.progress(f.k()), CLOSING, 2);

        // Positive control: a pass completes a control account with nothing open and leaves K waiting.
        passWithControl();
        assertThat(closure.closedState(f.id()).accountState()).isEqualTo(CLOSING);
        assertThat(closure.removedData(f.id())).isEqualTo(removed);
        assertThat(closure.completionAudits(f.id())).isZero();
    }

    // IT-47-01 f
    @Test
    @Tag("contract")
    @DisplayName("IT-47-01 f a pass right after completion changes nothing and writes no second audit row" + X01)
    void aPassAfterCompletionIsANoOp() throws Exception {
        var k = closure.customer();
        saveData(k.actor(), 2);
        closure.closedView(closure.request(k.actor(), k.password()), k.id());
        var state = closure.closedState(k.id());
        var removed = closure.removedData(k.id());
        var reasons = closure.sessionReasons(k.id());
        long audits = closure.auditTotal(k.id());

        passWithControl();

        assertThat(closure.closedState(k.id())).isEqualTo(state);
        assertThat(closure.removedData(k.id())).isEqualTo(removed);
        assertThat(closure.sessionReasons(k.id())).isEqualTo(reasons);
        assertThat(closure.auditTotal(k.id())).isEqualTo(audits);
        assertThat(closure.completionAudits(k.id())).isOne();
    }

    // IT-47-01 g
    @Test
    @Tag("contract")
    @DisplayName("IT-47-01 g a replay of the request with the old token is 401 before the service and adds no audit row"
            + X01)
    void aLostAnswerRetryIsRefusedAsUnauthenticated() throws Exception {
        var k = closure.customer();
        closure.closedView(closure.request(k.actor(), k.password()), k.id());
        var state = closure.closedState(k.id());
        long audits = closure.auditTotal(k.id());

        assertError(closure.request(k.actor(), k.password()), 401, AUTHENTICATION_REQUIRED);

        assertThat(closure.completionAudits(k.id())).isOne();
        assertThat(closure.auditTotal(k.id())).isEqualTo(audits);
        assertThat(closure.closedState(k.id())).isEqualTo(state);

        // Positive control: the first request of another Customer completes.
        var control = closure.customer();
        closure.closedView(closure.request(control.actor(), control.password()), control.id());
        assertThat(closure.completionAudits(control.id())).isOne();
    }

    // ======================================================================================================
    // IT-47-02 I1
    // ======================================================================================================

    /**
     * K for the I1 rows: the finishing fixture (a refundable Order and an uncollected one, {@code openItems = 2}), a
     * recovery code issued while K is still active, and the bodies of the two resolving commands so a row can replay
     * them. Each row builds its own story; none depends on another.
     */
    private final class Story {
        final AccountClosureTestApi.Finishing f;
        final UUID id;
        final String refundableId;
        final String uncollectedId;
        final String code;
        final List<String> personal;
        Map<String, Object> refundBody;
        Map<String, Object> collectionBody;

        Story() throws Exception {
            f = closure.finishingFixture();
            id = f.id();
            refundableId = f.refundable().id();
            uncollectedId = f.uncollected().id();
            personal = personal(f.s1());
            code = closure.recoveryCode(closure.recoveryAdmin(), id);
        }

        void request() throws Exception { view(closure.request(f.k(), f.s1().password()), CLOSING, 2); }

        /** M approves and A records the refundable Order's refund; the bodies are kept for the replay. */
        void refunded() throws Exception {
            String amount = CodCollectionTestApi.text(f.refundable().paid());
            closure.refunds.approved(closure.moderator, refundableId, amount);
            refundBody = RefundTestApi.recordBody(closure.refunds.version(refundableId), amount,
                    RefundTestApi.dhakaToday().toString(), RefundTestApi.syntheticRefundReference(), null);
            assertThat(closure.refunds.recordRefund(closure.admin(), refundableId, refundBody).statusCode())
                    .as("refund record").isEqualTo(200);
        }

        /** M records the uncollected Order's collection at its exact payable total. */
        void collected() throws Exception {
            BigDecimal payable = closure.collections.payable(uncollectedId);
            collectionBody = CodCollectionTestApi.recordBody(closure.review.version(uncollectedId),
                    CodCollectionTestApi.text(payable),
                    CodCollectionTestApi.minuteText(closure.collections.deliveredMinute(uncollectedId)), null);
            assertThat(closure.collections.recordCollection(closure.moderator, uncollectedId, collectionBody)
                    .statusCode()).as("collection record").isEqualTo(200);
        }

        /** The whole story up to and including the completing pass. */
        void completed() throws Exception {
            request();
            refunded();
            collected();
            closure.runClosurePass();
            assertThat(closure.closedState(id).accountState()).isEqualTo(CLOSED);
        }
    }

    // IT-47-02 a
    @Test
    @Tag("contract")
    @Tag("regression")
    @DisplayName("IT-47-02 a K waits with open work while a control account completes in the same pass" + X02)
    void iOneStartsWaiting() throws Exception {
        var s = new Story();
        s.request();
        var removed = closure.removedData(s.id);
        assertThat(removed.activeSessions()).isEqualTo(2);
        assertThat(removed.addresses()).isEqualTo(3);
        assertThat(removed.cartLines()).isEqualTo(2);

        passWithControl();

        assertThat(closure.closedState(s.id).accountState()).isEqualTo(CLOSING);
        assertThat(closure.closedState(s.id).closedAt()).isNull();
        assertThat(closure.removedData(s.id)).as("data intact").isEqualTo(removed);
        assertThat(closure.completionAudits(s.id)).isZero();
        view(closure.progress(s.f.k()), CLOSING, 2);
    }

    // IT-47-02 b
    @Test
    @Tag("contract")
    @Tag("regression")
    @DisplayName("IT-47-02 b after the refund is recorded K still waits: Delivered alone does not complete" + X02)
    void aDeliveredOrderWithoutACollectionKeepsKWaiting() throws Exception {
        var s = new Story();
        s.request();
        s.refunded();
        var removed = closure.removedData(s.id);

        passWithControl();

        assertThat(closure.refunds.refundRows(s.refundableId).getLast().state()).isEqualTo(RefundTestApi.COMPLETED);
        assertThat(closure.collections.status(s.uncollectedId)).isEqualTo(CodCollectionTestApi.DELIVERED);
        assertThat(closure.collections.activeRows(s.uncollectedId)).isEmpty();
        assertThat(closure.closedState(s.id).accountState()).isEqualTo(CLOSING);
        assertThat(closure.removedData(s.id)).isEqualTo(removed);
        view(closure.progress(s.f.k()), CLOSING, 1);
    }

    // IT-47-02 c
    @Test
    @Tag("contract")
    @Tag("regression")
    @DisplayName("IT-47-02 c the last collection resolves the last item and the next pass completes K with one audit "
            + "row and the evidence untouched" + X02)
    void theLastResolvedItemCompletesKOnTheNextPass() throws Exception {
        var s = new Story();
        s.request();
        s.refunded();
        s.collected();
        assertThat(closure.closedState(s.id).accountState()).as("a resolving command never completes the account")
                .isEqualTo(CLOSING);
        var evidence = closure.retainedEvidence(s.id);
        var states = closure.refunds.refundRows(s.refundableId);

        closure.runClosurePass();

        var state = closure.closedState(s.id);
        assertThat(state.accountState()).isEqualTo(CLOSED);
        assertThat(state.closedAt()).isNotNull();
        assertThat(state.closedAt()).isAfter(state.closureRequestedAt());
        closure.assertRemoved(s.id);
        assertThat(closure.completionAudits(s.id)).isOne();
        assertThat(closure.audits(s.id, "ACCOUNT_CLOSED")).isOne();
        assertThat(closure.sessionReasons(s.id)).containsExactly(ACCOUNT_CLOSED_REASON, ACCOUNT_CLOSED_REASON);
        assertThat(closure.retainedEvidence(s.id)).as("equal to the pre-pass read").isEqualTo(evidence);
        assertThat(closure.refunds.refundRows(s.refundableId)).hasSameSizeAs(states);
        assertThat(closure.orderCount(s.id)).isEqualTo(3);
    }

    // IT-47-02 d
    @Test
    @Tag("contract")
    @Tag("regression")
    @DisplayName("IT-47-02 d a second pass and a replay of both resolving commands change nothing: 409 STALE_UPDATE"
            + X02)
    void replaysChangeNothing() throws Exception {
        var s = new Story();
        s.completed();
        var state = closure.closedState(s.id);
        var evidence = closure.retainedEvidence(s.id);
        long refundVersion = closure.refunds.version(s.refundableId);
        long collectionVersion = closure.review.version(s.uncollectedId);
        int refundRecords = closure.refunds.refundRecords(s.refundableId).size();
        int collectionRows = closure.collections.collectionRows(s.uncollectedId).size();

        passWithControl();
        assertThat(closure.closedState(s.id)).as("the sweep is a no-op").isEqualTo(state);

        assertError(closure.refunds.recordRefund(closure.admin(), s.refundableId, s.refundBody), 409, STALE);
        assertError(closure.collections.recordCollection(closure.moderator, s.uncollectedId, s.collectionBody), 409,
                STALE);

        assertThat(closure.refunds.refundRecords(s.refundableId)).hasSize(refundRecords);
        assertThat(closure.collections.collectionRows(s.uncollectedId)).hasSize(collectionRows);
        assertThat(closure.refunds.version(s.refundableId)).isEqualTo(refundVersion);
        assertThat(closure.review.version(s.uncollectedId)).isEqualTo(collectionVersion);
        assertThat(closure.completionAudits(s.id)).isOne();
        assertThat(closure.closedState(s.id)).isEqualTo(state);
        assertThat(closure.retainedEvidence(s.id)).isEqualTo(evidence);
    }

    // IT-47-02 e
    @Test
    @Tag("contract")
    @Tag("regression")
    @DisplayName("IT-47-02 e late staff corrections change the Order evidence but never reopen, restore or notify by "
            + "email" + X02)
    void lateCorrectionsNeverReopenTheAccount() throws Exception {
        var s = new Story();
        s.completed();
        var closedAt = closure.storedClosedAt(s.id);
        String tracking = s.f.uncollected().tracking();
        var before = closure.retainedEvidence(s.id);

        closure.refunds.voided(closure.moderator, s.uncollectedId);        // Delivered without a collection: open again
        closure.runClosurePass();
        assertStillClosed(s.id, closedAt);
        assertThat(closure.collections.activeRows(s.uncollectedId)).isEmpty();
        var voided = closure.retainedEvidence(s.id);
        assertThat(voided).as("the void changed the Order evidence").isNotEqualTo(before);

        BigDecimal excess = BigDecimal.ONE;
        closure.refunds.record(closure.moderator, s.uncollectedId,
                closure.collections.payable(s.uncollectedId).add(excess), CodCollectionTestApi.NOTE);
        closure.runClosurePass();
        assertStillClosed(s.id, closedAt);
        var excessRow = closure.refunds.refundRows(s.uncollectedId).getLast();
        assertThat(excessRow.source()).isEqualTo(RefundTestApi.EXCESS);
        assertThat(excessRow.state()).isEqualTo(RefundTestApi.PENDING);
        assertThat(closure.retainedEvidence(s.id)).isNotEqualTo(voided);

        closure.refunds.approved(closure.moderator, s.uncollectedId, "1.00");
        closure.runClosurePass();
        assertStillClosed(s.id, closedAt);

        closure.refunds.recordedRefund(closure.admin(), s.uncollectedId, "1.00", null);
        closure.runClosurePass();
        assertStillClosed(s.id, closedAt);
        assertThat(closure.refunds.refundRows(s.uncollectedId).getLast().state()).isEqualTo(RefundTestApi.COMPLETED);

        // C8: the new outbox events fan out SMS only (the account has no email).
        assertThat(closure.refunds.events(s.uncollectedId, "REFUND_APPROVED")).isOne();
        assertThat(closure.refunds.events(s.uncollectedId, "REFUND_COMPLETED")).isOne();
        notifications.drain();
        for (String event : List.of("REFUND_APPROVED", "REFUND_COMPLETED")) {
            assertThat(NotificationTestApi.deliveries(api.database(), tracking, event))
                    .extracting(NotificationTestApi.Delivery::channel).as(event + " channels").containsExactly("SMS");
        }
        assertStillClosed(s.id, closedAt);
    }

    // IT-47-02 f
    @Test
    @Tag("contract")
    @Tag("regression")
    @DisplayName("IT-47-02 f old tokens, refresh cookies, sign-in and recovery by the old username are all refused"
            + X02)
    void everyProbeAfterCompletionIsRefused() throws Exception {
        var s = new Story();
        s.completed();
        var reasons = closure.sessionReasons(s.id);
        var removed = closure.removedData(s.id);
        String password = s.f.s1().password();

        for (var session : List.of(s.f.s1(), s.f.s2())) {
            assertError(closure.progress(session.actor()), 401, AUTHENTICATION_REQUIRED);
            assertError(closure.refresh(session), 401, AUTHENTICATION_REQUIRED);
        }
        for (String identifier : s.personal) {
            assertError(login(identifier, password), 401, AUTHENTICATION_FAILED);
        }
        assertError(login("unknown_" + UUID.randomUUID().toString().substring(0, 8), password), 401,
                AUTHENTICATION_FAILED);
        assertError(closure.completeRecovery(s.f.s1().username(), s.code, AccountClosureTestApi.newPassword()), 400,
                "RECOVERY_CODE_INVALID");

        assertThat(closure.sessionReasons(s.id)).as("no session row is created").isEqualTo(reasons);
        assertThat(closure.removedData(s.id)).isEqualTo(removed);
        assertThat(closure.removedData(s.id).passwordHash()).isEqualTo(AccountClosureTestApi.CLOSED_PASSWORD);
        assertThat(closure.activeSessions(s.id)).isZero();

        // Positive control: an ACTIVE Customer signs in with the same call shape.
        var control = closure.customer();
        assertThat(login(control.username(), control.password()).statusCode()).isEqualTo(200);
    }

    // IT-47-02 g
    @Test
    @Tag("contract")
    @Tag("regression")
    @DisplayName("IT-47-02 g staff still read both retained Orders: snapshot, money and history, no profile field"
            + X02)
    void staffReadTheRetainedOrders() throws Exception {
        var s = new Story();
        s.completed();

        var refundable = checkout.staffDetail(closure.moderator, s.refundableId);
        var refundableBody = RefundTestApi.staffDetail(refundable);
        assertOmits(refundable, s.personal);
        assertThat(object(refundableBody.get("payment"))).containsEntry("refunded",
                CodCollectionTestApi.text(s.f.refundable().paid()));
        var uncollected = checkout.staffDetail(closure.moderator, s.uncollectedId);
        var uncollectedBody = RefundTestApi.staffDetail(uncollected);
        assertOmits(uncollected, s.personal);
        assertThat(object(uncollectedBody.get("payment"))).containsEntry("collected",
                CodCollectionTestApi.text(closure.collections.payable(s.uncollectedId)));

        for (var detail : List.of(refundableBody, uncollectedBody)) {
            assertThat(detail.get("status")).isNotNull();
            assertSnapshot(detail);
            assertThat(items(detail, "lines")).isNotEmpty();
            assertThat(items(detail, "history")).isNotEmpty();
            assertThat(DispatchTestApi.keys(detail)).doesNotContainAnyElementsOf(PROFILE_KEYS);
        }
        assertThat(uncollectedBody.get("status")).isEqualTo(CodCollectionTestApi.DELIVERED);
        assertThat(closure.refunds.refundRecords(s.refundableId)).hasSize(1);
        assertThat(closure.collections.collectionRows(s.uncollectedId)).hasSize(1);
        assertThat(closure.collections.collectionRows(s.f.settled().id())).hasSize(1);
    }

    // ======================================================================================================
    // IT-47-03 last-item paths
    // ======================================================================================================

    @FunctionalInterface
    private interface Resolve {
        void run() throws Exception;
    }

    /**
     * K requests with exactly one open item; a pass makes K wait (a control account completes in it); the last open
     * Order reaches its outcome through the real flow; one pass then completes K.
     */
    private void lastItem(AccountClosureTestApi.Session k, Resolve resolve) throws Exception {
        saveData(k.actor(), 1);
        view(closure.request(k.actor(), k.password()), CLOSING, 1);
        var waiting = closure.removedData(k.id());

        passWithControl();
        assertThat(closure.closedState(k.id()).accountState()).isEqualTo(CLOSING);
        assertThat(closure.removedData(k.id())).isEqualTo(waiting);

        resolve.run();
        assertThat(closure.closedState(k.id()).accountState()).as("a resolving command never completes the account")
                .isEqualTo(CLOSING);
        var evidence = closure.retainedEvidence(k.id());

        closure.runClosurePass();

        assertThat(closure.closedState(k.id()).accountState()).isEqualTo(CLOSED);
        assertThat(closure.closedState(k.id()).closedAt()).isNotNull();
        closure.assertRemoved(k.id());
        assertThat(closure.completionAudits(k.id())).isOne();
        assertThat(closure.sessionReasons(k.id())).containsOnly(ACCOUNT_CLOSED_REASON);
        assertThat(closure.retainedEvidence(k.id())).isEqualTo(evidence);
    }

    // IT-47-03 cancel
    @Test
    @Tag("contract")
    @DisplayName("IT-47-03 a Customer cancel of the last Placed Order completes the account" + X03)
    void cancellingTheLastPlacedOrderCompletes() throws Exception {
        var k = closure.customer();
        var order = closure.review.plain(k.actor());

        lastItem(k, () -> assertThat(closure.cancels.customerCancel(k.actor(), order.id()).statusCode())
                .as("customer cancel").isEqualTo(200));

        assertThat(closure.cancels.storedStatus(order.id())).isEqualTo("CANCELLED");
    }

    // IT-47-03 returned
    @Test
    @Tag("contract")
    @DisplayName("IT-47-03 a Failed delivery that staff mark Returned completes the account" + X03)
    void returningTheLastFailedDeliveryCompletes() throws Exception {
        var k = closure.customer();
        var order = closure.outcomes.failedOrder(DispatchTestApi.Kind.PLAIN, k.actor(), closure.moderator, closure.d1);

        lastItem(k, () -> assertThat(closure.outcomes.returned(closure.moderator, order.id(),
                closure.review.version(order.id())).statusCode()).as("returned").isEqualTo(200));

        assertThat(closure.cancels.storedStatus(order.id())).isEqualTo("RETURNED");
    }

    // IT-47-03 rejected
    @Test
    @Tag("contract")
    @DisplayName("IT-47-03 a refund request rejected while PENDING_REVIEW completes the account" + X03)
    void rejectingTheLastPendingRefundCompletes() throws Exception {
        var k = closure.customer();
        var pending = closure.refunds.pendingRequest(k.actor(), closure.moderator, closure.d1);

        lastItem(k, () -> closure.rejectRefund(pending));

        assertThat(closure.refunds.refundRows(pending.id())).hasSize(1);
        assertThat(closure.refunds.refundRows(pending.id()).getFirst().state()).isEqualTo(RefundTestApi.REJECTED);
    }

    // ======================================================================================================
    // IT-47-09 projections, guests, reports
    // ======================================================================================================

    // IT-47-09 a
    @Test
    @Tag("contract")
    @Tag("regression")
    @DisplayName("IT-47-09 a staff read the retained Orders, the queue lists them and the customer messages show "
            + "no email for new events" + X09)
    void staffReadRetainedOrdersWithoutProfileFields() throws Exception {
        var f = closure.historyFixture();
        var personal = personal(f.s1());
        closure.closedView(closure.request(f.k(), f.s1().password()), f.id());
        var staff = closure.moderator;

        for (var order : f.orders()) {
            var response = checkout.staffDetail(staff, order.id());
            var detail = RefundTestApi.staffDetail(response);
            assertOmits(response, personal);
            assertThat(detail).containsEntry("trackingNumber", order.tracking());
            assertSnapshot(detail);
            assertThat(items(detail, "lines")).isNotEmpty();
            assertThat(items(detail, "history")).isNotEmpty();
            assertThat(object(detail.get("summary")).get("total")).isNotNull();
            assertThat(DispatchTestApi.keys(detail)).doesNotContainAnyElementsOf(PROFILE_KEYS);

            // The staff queue, searched by walking its pages for the Order (no route searches an account Order by
            // Tracking Number: Ticket 44's search is for guest Orders).
            var item = closure.review.queueItem(staff, "", order.id());
            assertThat(item).as("queue item of %s", order.tracking()).isNotNull()
                    .containsEntry("trackingNumber", order.tracking());
            assertThat(String.valueOf(item)).doesNotContain(personal);
        }

        // A new event after completion: a late excess correction on the settled Order, then an approval.
        var settled = f.settled();
        closure.refunds.voided(staff, settled.id());
        closure.refunds.record(staff, settled.id(), closure.collections.payable(settled.id()).add(BigDecimal.ONE),
                CodCollectionTestApi.NOTE);
        closure.refunds.approved(staff, settled.id(), "1.00");
        assertThat(closure.closedState(f.id()).accountState()).isEqualTo(CLOSED);
        notifications.drain();

        // C8: events fan out after completion, so the account has no email left: the new messages go by SMS, and the
        // only EMAIL rows are ones written while K was active (ORDER_CONFIRMED), which end FAILED / NO_CONTACT (C11).
        for (var order : f.orders()) {
            var response = notifications.messagesResponse(staff, order.id());
            var body = NotificationTestApi.messagesBody(response);
            assertOmits(response, personal);
            assertThat(items(body, "items")).as("messages of %s", order.tracking()).isNotEmpty()
                    .extracting(item -> item.get("channel")).contains("SMS");
            assertThat(items(body, "items")).filteredOn(item -> "EMAIL".equals(item.get("channel")))
                    .as("EMAIL rows of %s", order.tracking())
                    .allSatisfy(item -> assertThat(item).containsEntry("event", "ORDER_CONFIRMED")
                            .containsEntry("status", "FAILED").containsEntry("reason", "NO_CONTACT"));
        }
        var messages = notifications.staffMessages(staff, settled.id());
        assertThat(items(messages, "items")).filteredOn(item -> "REFUND_APPROVED".equals(item.get("event")))
                .extracting(item -> item.get("channel")).as("the new event goes by SMS only").containsExactly("SMS");
    }

    // IT-47-09 b
    @Test
    @Tag("contract")
    @Tag("regression")
    @DisplayName("IT-47-09 b a DeliveryPerson sees the waiting account's Order with snapshot fields only, and no Order "
            + "of the completed account afterwards" + X09)
    void deliveryViewsCarryTheSnapshotOnly() throws Exception {
        var k = closure.customer();
        var personal = personal(k);
        var d = closure.dispatch.deliveryPerson();
        var out = closure.outcomes.outOrder(DispatchTestApi.Kind.PLAIN, k.actor(), closure.moderator, d);
        var other = closure.outcomes.outOrder(DispatchTestApi.Kind.PLAIN, closure.customer().actor(),
                closure.moderator, d);
        saveData(k.actor(), 1);
        view(closure.request(k.actor(), k.password()), CLOSING, 1);

        var item = closure.dispatch.item(d.session(), DispatchTestApi.OUT, out.id());
        assertThat(item).as("the waiting account's Order is in the DeliveryPerson's list").isNotNull();
        assertThat(item.get("trackingNumber")).isEqualTo(out.tracking());
        for (String key : List.of("recipientName", "mobile", "addressLine", "city", "cashToCollect")) {
            assertThat(item.get(key)).as(key).isNotNull();
        }
        assertThat(DispatchTestApi.keys(item)).doesNotContainAnyElementsOf(PROFILE_KEYS);
        assertOmits("delivery item", String.valueOf(item), personal);

        // D1 records the delivery, M the collection, one pass completes K; the Order then leaves D1's lists.
        var delivered = closure.outcomes.delivered(d.session(), out.id(), closure.review.version(out.id()));
        assertThat(DeliveryOutcomeTestApi.outcomeItem(delivered)).containsEntry("status", "DELIVERED");
        closure.collect(out);
        closure.runClosurePass();

        assertThat(closure.closedState(k.id()).accountState()).isEqualTo(CLOSED);
        closure.assertRemoved(k.id());
        assertThat(closure.dispatch.listed(d.session(), DispatchTestApi.OUT)).doesNotContain(out.id());
        assertThat(closure.dispatch.listed(d.session(), DispatchTestApi.READY)).doesNotContain(out.id());
        assertThat(closure.dispatch.listed(d.session(), DispatchTestApi.OUT)).as("positive control: the list works")
                .contains(other.id());
    }

    // IT-47-09 c
    @Test
    @Tag("contract")
    @Tag("regression")
    @DisplayName("IT-47-09 c the Admin profile and role views omit the completed account and answer 404 for it" + X09)
    void adminViewsOmitTheClosedAccount() throws Exception {
        var admin = closure.admin();
        var f = closure.historyFixture();
        var control = closure.customer();
        var mobile = f.mobile();
        String username = f.s1().username();
        assertThat(profileSearch(admin, Map.of("mobile", mobile))).as("visible while ACTIVE").contains(f.id());

        closure.closedView(closure.request(f.k(), f.s1().password()), f.id());
        String closed = AccountClosureTestApi.closedUsername(f.id());

        assertThat(profileSearch(admin, Map.of("mobile", mobile))).doesNotContain(f.id());
        assertThat(profileSearch(admin, Map.of("username", username))).doesNotContain(f.id());
        assertThat(profileSearch(admin, Map.of("username", closed))).as("the pseudonym matches nothing")
                .doesNotContain(f.id());
        assertThat(profileSearch(admin, Map.of("username", "closed:"))).doesNotContain(f.id());
        assertThat(roleSearch(admin, Map.of("username", closed))).doesNotContain(f.id());
        assertThat(roleSearch(admin, Map.of("username", "closed:"))).doesNotContain(f.id());

        // Positive controls: the ACTIVE control is listed and readable on every route K is refused on.
        assertThat(profileSearch(admin, Map.of("username", control.username()))).containsExactly(control.id());
        assertThat(roleSearch(admin, Map.of("username", control.username()))).containsExactly(control.id());
        assertThat(api.send("GET", "/api/admin/users/" + control.id() + "/profile", admin, null).statusCode())
                .isEqualTo(200);
        assertThat(api.send("GET", "/api/admin/users/" + control.id(), admin, null).statusCode()).isEqualTo(200);
        assertThat(api.send("GET", "/api/admin/users/" + control.id() + "/account-recovery", admin, null)
                .statusCode()).isEqualTo(200);

        assertError(api.send("GET", "/api/admin/users/" + f.id() + "/profile", admin, null), 404, USER_NOT_FOUND);
        assertError(api.send("GET", "/api/admin/users/" + f.id(), admin, null), 404, USER_NOT_FOUND);
        assertError(api.send("PUT", "/api/admin/users/" + f.id() + "/roles", admin,
                Map.of("role", "MODERATOR", "rolesVersion", 0)), 404, USER_NOT_FOUND);
        assertError(api.send("GET", "/api/admin/users/" + f.id() + "/account-recovery", admin, null), 404,
                USER_NOT_FOUND);
        assertThat(closure.closedState(f.id()).accountState()).isEqualTo(CLOSED);
        assertThat(closure.liveRecoveryCodes(f.id())).isZero();
    }

    // IT-47-09 d
    @Test
    @Tag("contract")
    @Tag("regression")
    @DisplayName("IT-47-09 d the Ticket 50 report figures for the day are equal before and after completion" + X09)
    void reportFiguresAreUnchangedByCompletion() throws Exception {
        RefundTestApi.withinDhakaDay(today -> {
            var f = closure.historyFixture();
            String query = ReportTestApi.range(today, today);
            var before = ReportTestApi.expectReport(api.send("GET", ReportTestApi.ROUTE + query, closure.moderator,
                    null));
            assertThat(before.ordersPlaced()).as("K's Orders are in the day's figures").isGreaterThanOrEqualTo(3);
            assertThat(before.collected().signum()).isPositive();

            closure.closedView(closure.request(f.k(), f.s1().password()), f.id());

            var after = ReportTestApi.expectReport(api.send("GET", ReportTestApi.ROUTE + query, closure.moderator,
                    null));
            assertThat(after.figures()).isEqualTo(before.figures());
            assertThat(after.netCollections()).isEqualByComparingTo(before.netCollections());
            assertThat(closure.orderCount(f.id())).isEqualTo(3);
        });
    }

    // IT-47-09 e
    @Test
    @Tag("contract")
    @Tag("regression")
    @DisplayName("IT-47-09 e the guest Order with K's mobile keeps lookup, tracking, cancel, search and password "
            + "regeneration" + X09)
    void guestOrdersAreIndependentOfTheCompletedAccount() throws Exception {
        var f = closure.historyFixture();
        // An account Order whose recipient mobile is K's mobile X (cancelled, so nothing is open): only the
        // "account Orders are not guest Orders" rule keeps it out of the guest search below.
        // Placed from the saved cart (an account Order must match it), which the placement then empties.
        var sameMobileLines = f.cartProducts().stream().map(id -> PublicCartQuoteIT.line(id, 1)).toList();
        var sameMobileAddress = CheckoutApi.address();
        sameMobileAddress.put("mobile", f.mobile());
        checkout.fillCart(f.k(), sameMobileLines);
        var accountAnswer = CheckoutApi.placed(checkout.placeAccount(f.k(), CheckoutApi.body(UUID.randomUUID(),
                sameMobileLines, sameMobileAddress, checkout.expectedTotal(sameMobileLines))), 201, false);
        String accountOrderToX = CheckoutApi.trackingNumber(accountAnswer);
        assertThat(closure.cancels.customerCancel(f.k(), closure.review.orderId(accountOrderToX)).statusCode())
                .as("cancel before collection").isEqualTo(200);
        closure.closedView(closure.request(f.k(), f.s1().password()), f.id());
        var staff = closure.moderator;
        var guest = f.guest();

        String cookie = closure.cancels.open(guest);                                  // lookup 204 plus the cookie
        var tracked = checkout.trackedOrder(cookie);
        assertThat(tracked.statusCode()).isEqualTo(200);
        assertOmits(tracked, List.of("accountState", "openItems"));

        int credential = api.database().single("SELECT guest_credential_version FROM orders WHERE id = ?::uuid",
                Integer.class, guest.id());
        var regenerated = GuestPasswordRegenerationIT.result(checkout.regenerateGuestPassword(staff, guest.id(),
                GuestPasswordRegenerationIT.command(UUID.randomUUID(), credential, List.of("ADDRESS"), "VERIFIED",
                        "Caller confirmed the address.")));
        var lookup = checkout.lookupGuest(guest.tracking(), regenerated.password());
        assertThat(lookup.statusCode()).isEqualTo(204);
        assertThat(closure.cancels.guestCancel(CheckoutApi.accessCookie(lookup)).statusCode()).as("guest cancel")
                .isEqualTo(200);

        var second = closure.guestOrder(f.mobile());                                  // a new signed-out checkout, 201
        assertThat(checkout.trackedOrder(closure.cancels.open(second)).statusCode()).isEqualTo(200);

        // Ticket 44: staff search by K's mobile finds exactly the guest Orders and none of K's account Orders.
        var search = checkout.staffGuestSearch(staff, Map.of("mobile", f.mobile()));
        assertThat(search.statusCode()).isEqualTo(200);
        var found = items(json(search), "items");
        assertThat(found).extracting(item -> item.get("trackingNumber")).contains(guest.tracking(), second.tracking());
        for (var order : f.orders()) assertThat(search.body()).doesNotContain(order.tracking());
        assertThat(search.body()).as("an account Order to mobile X is not a guest Order").doesNotContain(accountOrderToX);

        assertThat(closure.closedState(f.id()).accountState()).isEqualTo(CLOSED);
        closure.assertRemoved(f.id());
    }

    // IT-47-09 f
    @Test
    @Tag("contract")
    @Tag("regression")
    @DisplayName("IT-47-09 f K's mobile, email and username register again as a new empty account" + X09)
    void theFreedIdentifiersStartEmptyAccounts() throws Exception {
        var f = closure.historyFixture();
        var shown = closure.profile(f.k());
        String email = (String) shown.get("email");
        String username = f.s1().username();
        String mobile = f.mobile();
        // Positive control (uniqueness is still enforced for an ACTIVE account) before and after completion.
        var active = closure.customer();
        assertError(register("fresh_" + shortId(), (String) closure.profile(active.actor()).get("mobile"),
                shortId() + "@example.test", "Synthetic-" + shortId() + "-1"), 409, "DUPLICATE_USER");
        assertError(register(username, AccountClosureTestApi.newMobile(), shortId() + "@example.test",
                "Synthetic-" + shortId() + "-1"), 409, "DUPLICATE_USER");

        closure.closedView(closure.request(f.k(), f.s1().password()), f.id());

        var byMobile = registered("fresh_" + shortId(), mobile, shortId() + "@example.test");
        var byEmail = registered("fresh_" + shortId(), AccountClosureTestApi.newMobile(), email);
        var byUsername = registered(username, AccountClosureTestApi.newMobile(), shortId() + "@example.test");

        for (var account : List.of(byMobile, byEmail, byUsername)) {
            assertThat(account.userId()).isNotEqualTo(f.id());
            var actor = closure.carts.signIn(account);
            var history = json(checkout.history(actor, ""));
            assertThat(items(history, "items")).as("no history").isEmpty();
            assertThat(history).containsEntry("totalItems", 0);
            assertThat(closure.addresses(actor)).as("no addresses").isEmpty();
            assertThat(closure.profile(actor)).containsEntry("username", account.username());
            assertThat(closure.orderCount(account.userId())).isZero();
        }
        assertThat(closure.profile(closure.carts.signIn(byMobile))).containsEntry("mobile", mobile);
        assertThat(closure.profile(closure.carts.signIn(byEmail))).containsEntry("email", email);
        assertThat(closure.profile(closure.carts.signIn(byUsername))).containsEntry("username", username);

        assertThat(closure.closedState(f.id()).accountState()).isEqualTo(CLOSED);
        closure.assertRemoved(f.id());
        assertThat(closure.orderCount(f.id())).as("K keeps its retained Orders").isEqualTo(3);
    }

    // ======================================================================================================
    // Helpers
    // ======================================================================================================

    /** The recipient snapshot of a staff detail: the four contact fields every Order keeps, none of them null. */
    private static void assertSnapshot(Map<String, Object> detail) {
        var snapshot = object(detail.get("delivery"));
        for (String key : List.of("recipientName", "mobile", "addressLine", "city")) {
            assertThat(snapshot.get(key)).as("snapshot " + key).isNotNull();
        }
    }

    /** The Customer's username, email and mobile, read before completion (their values leave the row afterwards). */
    private List<String> personal(AccountClosureTestApi.Session k) throws Exception {
        var shown = closure.profile(k.actor());
        return List.of(k.username(), (String) shown.get("email"), (String) shown.get("mobile"));
    }

    /** Saved addresses (each writes a change row) and a one-line account cart: data completion must remove. */
    private void saveData(CatalogTestApi.Actor k, int addresses) throws Exception {
        for (int i = 0; i < addresses; i++) {
            assertThat(closure.addressCreate(k, UUID.randomUUID(), i == 0).statusCode()).as("saved address")
                    .isEqualTo(201);
        }
        // One guest-cart merge of the Product the cart then holds: the account has a cart_merges row to remove.
        String product = checkout.product("21.00");
        assertThat(closure.carts.merge(k, UUID.randomUUID(), List.of(PublicCartQuoteIT.line(product, 1))).statusCode())
                .as("cart merge").isEqualTo(200);
        closure.carts.seedLines(k, List.of(product));
    }

    /**
     * One explicit sweep pass with a control account that has nothing open (closing by SQL): the control must complete
     * in the same pass, which proves a pass ran, so a "still waiting" assertion after it is not vacuous.
     */
    private void passWithControl() throws Exception {
        var control = closure.customer();
        closure.closeBySql(control.id());
        closure.runClosurePass();
        assertThat(closure.closedState(control.id()).accountState()).as("the control completes in the same pass")
                .isEqualTo(CLOSED);
        closure.assertRemoved(control.id());
        assertThat(closure.completionAudits(control.id())).isOne();
    }

    /** A late correction left the account as it was: CLOSED at the same time, nothing recreated, one audit row. */
    private void assertStillClosed(UUID id, Instant closedAt) throws Exception {
        assertThat(closure.closedState(id).accountState()).isEqualTo(CLOSED);
        assertThat(closure.storedClosedAt(id)).isEqualTo(closedAt);
        closure.assertRemoved(id);
        assertThat(closure.completionAudits(id)).isOne();
    }

    private HttpResponse<String> login(String identifier, String password) throws Exception {
        return api.application().send("POST", "/api/auth/login", Map.of("Content-Type", "application/json"),
                PublicCartQuoteIT.encode(Map.of("identifier", identifier, "password", password)));
    }

    private static String shortId() { return UUID.randomUUID().toString().replace("-", "").substring(0, 12); }

    private HttpResponse<String> register(String username, String mobile, String email, String password)
            throws Exception {
        return api.send("POST", "/api/auth/register", null,
                Map.of("username", username, "mobile", mobile, "email", email, "password", password));
    }

    /** A registration that must answer 201, and the new account (its own id, password and chosen username). */
    private AccountCartApi.Account registered(String username, String mobile, String email) throws Exception {
        String password = "Synthetic-" + shortId() + "-1";
        assertThat(register(username, mobile, email, password).statusCode()).as("registration of %s", username)
                .isEqualTo(201);
        UUID id = api.database().single("SELECT id FROM users WHERE username = ?", UUID.class, username);
        return new AccountCartApi.Account(id, username, password);
    }

    /** The ids the Admin profile search returns for the filter. */
    private List<UUID> profileSearch(CatalogTestApi.Actor admin, Map<String, Object> filter) throws Exception {
        var response = api.send("POST", "/api/admin/users/profile-search", admin, filter);
        assertThat(response.statusCode()).as("profile search").isEqualTo(200);
        return items(json(response), "items").stream().map(DiscountTestApi::id).toList();
    }

    /** The ids the Admin role search returns for the filter. */
    private List<UUID> roleSearch(CatalogTestApi.Actor admin, Map<String, Object> filter) throws Exception {
        var response = api.send("POST", "/api/admin/users/search", admin, filter);
        assertThat(response.statusCode()).as("role search").isEqualTo(200);
        return items(json(response), "items").stream().map(DiscountTestApi::id).toList();
    }
}
