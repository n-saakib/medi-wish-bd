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
import java.sql.SQLException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static bd.mediwish.catalog.AccountClosureTestApi.ACTIVE;
import static bd.mediwish.catalog.AccountClosureTestApi.CLOSED;
import static bd.mediwish.catalog.AccountClosureTestApi.CLOSED_PASSWORD;
import static bd.mediwish.catalog.AccountClosureTestApi.CLOSING;
import static bd.mediwish.catalog.AccountClosureTestApi.view;
import static bd.mediwish.catalog.ControlledNotificationProviders.UNAVAILABLE;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.NotificationTestApi.message;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.catalog.NotificationTestApi.triples;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 47 account closure completion (e2e plan section 8.1): IT-47-01 (immediate completion, also a Customer with no
 * data at all), IT-47-02 (I1: waiting, resolved, completed, replayed, corrected late), IT-47-03 and IT-47-04 (which
 * accounts one pass completes, notification states that never block, an EMAIL whose recipient disappears) and IT-47-09
 * (the retained records seen by staff and guests, and the freed identifiers). Real PostgreSQL, the in-process
 * application, the controlled notification providers; the sweep is off ({@code TestDatabase}) and every pass is an
 * explicit {@link AccountClosureTestApi#runClosurePass()}. Probes of a closed account, the Admin views and the log are
 * in {@link AccountClosureCompletionSecurityIT}; the retained evidence and reports in
 * {@code AccountClosureCompletionRetentionIT}; races in {@code AccountClosureConcurrencyIT}.
 *
 * <p>Every test builds its own fresh Customers: a really closed account is never reset or reused. A pass sees every
 * waiting account of the schema, so each test ends with its own accounts closed or waiting for a stated reason. Every
 * refusal or "still waiting" assertion is paired with an accepted command or a control account that completes in the
 * same pass. Retained evidence is compared byte for byte only here and in the retention test, where the notification
 * worker is off (C5).
 */
@Tag("integration")
@DisplayName("Ticket 47 account closure completion (IT-47-01, IT-47-02, IT-47-03, IT-47-04, IT-47-09)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AccountClosureCompletionIT {
    private static final String X01 = " (@cross-11-47 @cross-12-47 @cross-24-47 @cross-46-47)";
    private static final String X02 = " (@cross-35-47 @cross-36-47 @cross-41-47 @cross-42-47 @cross-26-47 @cross-03-47)";
    private static final String X03 = " (@cross-38-47 @cross-41-47 @cross-36-47)";
    private static final String X04 = " (@cross-11-47 @cross-12-47 @cross-26-47 @cross-52-47)";
    private static final String X06 = " (@cross-03-47 @cross-07-47 @cross-08-47 @cross-13-47)";
    private static final String X09 = " (@cross-13-47 @cross-30-47 @cross-34-47 @cross-40-47 @cross-44-47 @cross-45-47"
            + " @cross-50-47 @cross-52-47)";
    private static final String AUTHENTICATION_REQUIRED = "AUTHENTICATION_REQUIRED";
    private static final String STALE = "STALE_UPDATE";
    private static final String ACCOUNT_CLOSED_REASON = "account-closed";
    /** Keys a staff body about a retained Order never carries: the Customer's profile or address book. */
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

    // IT-47-01 a, c, f, g; IT-46-01 c; IT-47-05 e; IT-47-06 responses
    @Test
    @Tag("contract")
    @Tag("security")
    @Tag("concurrency")
    @DisplayName("IT-47-01 a, c, f, g a request with nothing open answers CLOSED at once and erases the person; a wrong "
            + "password first removes nothing, a repeat is 401 and a later pass changes nothing" + X01 + X06)
    void aRequestWithNothingOpenCompletesInTheSameCall() throws Exception {
        // The full account: a cancelled Order to another recipient, mobile and address, two saved addresses, a cart with
        // a merge, two sessions and a live recovery code.
        var admin = closure.recoveryAdmin();
        var k = closure.customer();
        var s2 = closure.signIn(k.account());
        var order = closure.review.plain(k.actor());
        assertThat(closure.cancels.customerCancel(k.actor(), order.id()).statusCode()).as("cancel").isEqualTo(200);
        saveData(k.actor(), 2);
        assertThat(api.database().update("UPDATE users SET date_of_birth = DATE '1990-01-01' WHERE id = ?", k.id()))
                .isOne();
        assertThat(closure.editName(k.actor()).statusCode()).isEqualTo(200);
        assertThat(closure.recoveryCode(admin, k.id())).isNotBlank();
        // The second Customer holds no data and no Order at all.
        var empty = closure.customer();

        // as("wrong password first"): counted, and nothing is removed.
        var held = closure.removedData(k.id());
        var rows = closure.fingerprint(k.id());
        assertError(closure.request(k.actor(), AccountClosureTestApi.password(12)), 400, "CURRENT_PASSWORD_INVALID");
        assertThat(closure.closedState(k.id())).as("wrong password first: still active")
                .isEqualTo(new AccountClosureTestApi.ClosedState(ACTIVE, null, null));
        assertThat(AccountClosureTestApi.withoutAudit(closure.fingerprint(k.id())))
                .as("wrong password first: nothing removed").isEqualTo(AccountClosureTestApi.withoutAudit(rows));
        var before = closure.removedData(k.id());
        assertThat(before).as("wrong password first: nothing removed").usingRecursiveComparison()
                .ignoringFields("attemptRows").isEqualTo(held);
        assertThat(closure.attempts(k.id())).as("the wrong password is counted").isOne();
        assertThat(closure.completionAudits(k.id())).isZero();

        assertThat(before.mobile()).isNotNull();
        assertThat(before.email()).isNotNull();
        assertThat(before.fullName()).isNotNull();
        assertThat(before.dateOfBirth()).isNotNull();
        assertThat(before.addresses()).isEqualTo(2);
        assertThat(before.addressChanges()).isPositive();
        // The correct password deletes this row itself (CurrentPasswordConfirmation), so it is no proof that completion
        // deletes it: IT-47-08 d and the sweep rows (IT-47-02, 05) seed it where no password check runs.
        assertThat(before.attemptRows()).as("the wrong password left an attempt row").isOne();
        assertThat(before.cartLines()).isOne();
        assertThat(before.cartMerges()).as("a cart_merges row exists before completion").isOne();
        assertThat(before.activeSessions()).isEqualTo(2);
        assertThat(before.liveRecoveryCodes()).isOne();

        var person = person(k);
        for (var text : person.entrySet()) {
            assertThat(closure.tablesHolding(text.getValue())).as("before the request: %s", text.getKey()).isNotEmpty();
        }
        var secrets = new ArrayList<>(List.of(k.password(), k.actor().token(), s2.actor().token(), k.refreshToken(),
                s2.refreshToken(), "$argon2"));
        secrets.addAll(List.of(person.get("mobile"), person.get("email"), person.get("full name")));
        var emptyShown = closure.profile(empty.actor());
        var emptySecrets = List.of(empty.password(), empty.actor().token(), empty.refreshToken(), "$argon2",
                (String) emptyShown.get("mobile"), (String) emptyShown.get("email"));
        long outbox = checkout.count("outbox_events");

        // as("answer") and as("removed")
        assertClosedAtOnce(k, secrets, 2, 1);
        assertClosedAtOnce(empty, emptySecrets, 1, 0);
        assertThat(checkout.count("outbox_events")).as("completion sends no message (R4)").isEqualTo(outbox);
        // as("no table holds the person"): the Order keeps its own recipient snapshot, nothing keeps the profile.
        for (var text : person.entrySet()) {
            assertThat(closure.tablesHolding(text.getValue())).as("no table holds the %s", text.getKey()).isEmpty();
        }

        // as("lost answer"): the same request again, from every session, is refused before the service.
        for (var actor : List.of(k.actor(), s2.actor())) {
            assertError(closure.request(actor, k.password()), 401, AUTHENTICATION_REQUIRED);
        }
        assertError(closure.request(empty.actor(), empty.password()), 401, AUTHENTICATION_REQUIRED);
        assertError(closure.progress(empty.actor()), 401, AUTHENTICATION_REQUIRED);
        for (var account : List.of(k, empty)) {
            assertThat(closure.completionAudits(account.id())).as("lost answer: still one audit row").isOne();
            assertThat(closure.activeSessions(account.id())).isZero();
        }

        // as("later pass"): a pass after a completion changes nothing.
        var state = closure.closedState(k.id());
        var removed = closure.removedData(k.id());
        var reasons = closure.sessionReasons(k.id());
        long audits = closure.auditTotal(k.id());
        passWithControl();
        assertThat(closure.closedState(k.id())).as("later pass").isEqualTo(state);
        assertThat(closure.removedData(k.id())).as("later pass").isEqualTo(removed);
        assertThat(closure.sessionReasons(k.id())).as("later pass").isEqualTo(reasons);
        assertThat(closure.auditTotal(k.id())).as("later pass").isEqualTo(audits);
        assertThat(closure.completionAudits(k.id())).isOne();
    }

    /** The accepted request of an account with nothing open: the answer, what it removed and what it wrote. */
    private void assertClosedAtOnce(AccountClosureTestApi.Session k, List<String> secrets, int sessions, int orders)
            throws Exception {
        Instant lower = AccountClosureTestApi.micros(Instant.now());
        var response = closure.request(k.actor(), k.password());
        Instant upper = Instant.now();

        var shown = closure.closedView(response, k.id());
        assertThat(shown.keySet()).containsExactlyInAnyOrder("state", "requestedAt", "openItems");
        assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
        assertThat(response.headers().allValues("X-Request-ID")).hasSize(1);
        assertThat(response.headers().allValues("Set-Cookie")).as("no cookie is set or cleared").isEmpty();
        assertOmits(response, secrets);
        var state = closure.closedState(k.id());
        assertThat(state.closedAt()).isBetween(lower, upper);
        assertThat(state.closedAt()).as("stored with microsecond precision")
                .isEqualTo(AccountClosureTestApi.micros(state.closedAt()));
        assertThat(state.closureRequestedAt()).isEqualTo(state.closedAt());
        closure.assertRemoved(k.id());
        assertThat(closure.sessionReasons(k.id())).hasSize(sessions).containsOnly(ACCOUNT_CLOSED_REASON);
        assertThat(closure.completionAudits(k.id())).isOne();
        assertThat(closure.audits(k.id(), "ACCOUNT_CLOSED")).isOne();
        assertThat(closure.orderCount(k.id())).isEqualTo(orders);
        // The audit rows name the subject by id only.
        var audit = api.database().query("SELECT r::text FROM security_audit_events r WHERE subject_user_id = ?",
                row -> row.getString(1), k.id());
        assertThat(audit).isNotEmpty();
        for (String row : audit) assertOmits("audit row", row, secrets);
    }

    /** The profile and saved-address texts of an account that has data: none of them may survive the completion. */
    private Map<String, String> person(AccountClosureTestApi.Session k) throws Exception {
        var shown = closure.profile(k.actor());
        var texts = new LinkedHashMap<String, String>();
        texts.put("mobile", (String) shown.get("mobile"));
        texts.put("email", (String) shown.get("email"));
        texts.put("full name", (String) shown.get("fullName"));
        texts.put("username", k.account().username());
        int index = 0;
        for (var address : closure.addresses(k.actor())) {
            for (String key : List.of("recipientName", "mobile", "addressLine", "city")) {
                texts.put("saved address " + index + " " + key, (String) address.get(key));
            }
            index++;
        }
        assertThat(texts).hasSize(12).doesNotContainValue(null);
        return texts;
    }

    // ======================================================================================================
    // IT-47-02 I1
    // ======================================================================================================

    /**
     * K for the I1 rows: the finishing fixture (a refundable Order and an uncollected one, {@code openItems = 2}) and the
     * bodies of the two resolving commands, so that the story can replay them.
     */
    private final class Story {
        final AccountClosureTestApi.Finishing f;
        final UUID id;
        final String refundableId;
        final String uncollectedId;
        Map<String, Object> refundBody;
        Map<String, Object> collectionBody;

        Story() throws Exception {
            f = closure.finishingFixture();
            id = f.id();
            refundableId = f.refundable().id();
            uncollectedId = f.uncollected().id();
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

    // IT-47-02 a to d, g
    @Test
    @Tag("contract")
    @Tag("regression")
    @DisplayName("IT-47-02 a to d, g K waits while the refund and then the collection are open; the pass after the last "
            + "one completes K, staff still read the money, and replays change nothing" + X02)
    void theLastResolvedItemCompletesKOnTheNextPass() throws Exception {
        var s = new Story();
        s.request();
        var waiting = closure.removedData(s.id);
        assertThat(waiting.activeSessions()).isEqualTo(2);
        assertThat(waiting.addresses()).isEqualTo(3);
        assertThat(waiting.cartLines()).isEqualTo(2);

        passWithControl();                                                             // both Orders are open
        assertStillWaiting(s.id, waiting);
        view(closure.progress(s.f.k()), CLOSING, 2);

        s.refunded();                                                                  // Delivered alone does not complete
        passWithControl();
        assertThat(closure.refunds.refundRows(s.refundableId).getLast().state()).isEqualTo(RefundTestApi.COMPLETED);
        assertThat(closure.collections.status(s.uncollectedId)).isEqualTo(CodCollectionTestApi.DELIVERED);
        assertThat(closure.collections.activeRows(s.uncollectedId)).isEmpty();
        assertStillWaiting(s.id, waiting);
        view(closure.progress(s.f.k()), CLOSING, 1);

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

        // Staff still read the money of the retained Orders.
        var refundable = RefundTestApi.staffDetail(checkout.staffDetail(closure.moderator, s.refundableId));
        assertThat(object(refundable.get("payment"))).containsEntry("refunded",
                CodCollectionTestApi.text(s.f.refundable().paid()));
        var uncollected = RefundTestApi.staffDetail(checkout.staffDetail(closure.moderator, s.uncollectedId));
        assertThat(object(uncollected.get("payment"))).containsEntry("collected",
                CodCollectionTestApi.text(closure.collections.payable(s.uncollectedId)));
        assertThat(uncollected.get("status")).isEqualTo(CodCollectionTestApi.DELIVERED);
        assertThat(closure.refunds.refundRecords(s.refundableId)).hasSize(1);
        assertThat(closure.collections.collectionRows(s.uncollectedId)).hasSize(1);
        assertThat(closure.collections.collectionRows(s.f.settled().id())).hasSize(1);

        // One more pass, then both resolving commands again.
        long refundVersion = closure.refunds.version(s.refundableId);
        long collectionVersion = closure.review.version(s.uncollectedId);
        passWithControl();
        assertThat(closure.closedState(s.id)).as("the sweep is a no-op").isEqualTo(state);

        assertError(closure.refunds.recordRefund(closure.admin(), s.refundableId, s.refundBody), 409, STALE);
        assertError(closure.collections.recordCollection(closure.moderator, s.uncollectedId, s.collectionBody), 409,
                STALE);

        assertThat(closure.refunds.refundRecords(s.refundableId)).hasSize(1);
        assertThat(closure.collections.collectionRows(s.uncollectedId)).hasSize(1);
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

    // ======================================================================================================
    // IT-47-03, IT-47-04 which accounts a pass completes
    // ======================================================================================================

    // IT-47-01 e; IT-47-03 rejected; IT-47-04 a, g
    @Test
    @Tag("contract")
    @Tag("regression")
    @DisplayName("IT-47-01 e, IT-47-03, IT-47-04 a, g one pass completes exactly the accounts with nothing open: open "
            + "Orders keep theirs, a rejected last request resolves one, a staff role is skipped" + X01 + X03 + X04)
    void aPassCompletesExactlyTheAccountsWithNothingOpen() throws Exception {
        var staff = closure.moderator;
        var d1 = closure.d1;

        // Waiting: five open Orders, one per open state.
        var k = closure.customer();
        var a = k.actor();
        closure.signIn(k.account());
        closure.collections.deliveredOrder(DispatchTestApi.Kind.PLAIN, a, staff, d1);  // delivered without cash
        closure.refunds.pendingRequest(a, staff, d1);                                  // refund pending
        var approved = closure.refunds.pendingRequest(a, staff, d1);
        closure.refunds.approve(approved, staff, approved.paid().toPlainString());     // APPROVED, not yet recorded
        var voided = closure.refunds.collected(a, staff, d1);
        closure.refunds.voided(staff, voided.id());                                    // Delivered, collection voided
        closure.outcomes.failedOrder(DispatchTestApi.Kind.PLAIN, a, staff, d1);        // failed delivery
        saveData(a, 3);
        closure.requested(k);
        view(closure.progress(a), CLOSING, 5);

        // Completing: the last refund request is rejected, the only resolution that changes no Order status.
        var done = closure.customer();
        var pending = closure.refunds.pendingRequest(done.actor(), staff, d1);
        saveData(done.actor(), 1);
        view(closure.request(done.actor(), done.password()), CLOSING, 1);
        closure.rejectRefund(pending);
        assertThat(closure.closedState(done.id()).accountState()).as("a resolving command never completes the account")
                .isEqualTo(CLOSING);

        // Skipped: nothing open, but the account has a staff role by now.
        var odd = closure.customer();
        var oddPending = closure.refunds.pendingRequest(odd.actor(), staff, d1);
        closure.requested(odd);
        assertThat(api.database().update("UPDATE user_roles SET role = 'MODERATOR' WHERE user_id = ?", odd.id()))
                .isOne();
        closure.resolveRefund(oddPending);                                             // the count is 0 now

        var accounts = List.of(k, done, odd);
        var held = new ArrayList<List<String>>();
        for (var account : accounts) held.add(closure.fingerprint(account.id()));
        var states = List.of(closure.closureState(k.id()), closure.closureState(odd.id()));
        var removed = List.of(closure.removedData(k.id()), closure.removedData(odd.id()));
        var evidence = closure.retainedEvidence(k.id());
        var doneEvidence = closure.retainedEvidence(done.id());
        long oddAudits = closure.auditTotal(odd.id());
        assertThat(removed.getFirst().activeSessions()).isEqualTo(2);
        assertThat(removed.getLast().mobile()).isNotNull();

        closure.runClosurePass();

        assertThat(closure.closedState(done.id()).accountState()).as("rejected last request: closed").isEqualTo(CLOSED);
        assertThat(closure.closedState(done.id()).closedAt()).isNotNull();
        closure.assertRemoved(done.id());
        assertThat(closure.completionAudits(done.id())).isOne();
        assertThat(closure.sessionReasons(done.id())).containsOnly(ACCOUNT_CLOSED_REASON);
        assertThat(closure.retainedEvidence(done.id())).isEqualTo(doneEvidence);
        assertThat(closure.refunds.refundRows(pending.id())).singleElement()
                .satisfies(row -> assertThat(row.state()).isEqualTo(RefundTestApi.REJECTED));

        assertThat(closure.closureState(k.id())).as("open Orders: still waiting").isEqualTo(states.getFirst());
        assertThat(closure.closureState(k.id()).accountState()).isEqualTo(CLOSING);
        assertThat(closure.removedData(k.id())).as("open Orders: nothing removed").isEqualTo(removed.getFirst());
        assertThat(closure.fingerprint(k.id())).as("open Orders: nothing changed").isEqualTo(held.getFirst());
        assertThat(closure.retainedEvidence(k.id())).isEqualTo(evidence);
        assertThat(closure.completionAudits(k.id())).isZero();

        assertThat(closure.closureState(odd.id())).as("staff role: skipped, still closing").isEqualTo(states.getLast());
        assertThat(closure.closureState(odd.id()).accountState()).isEqualTo(CLOSING);
        assertThat(closure.removedData(odd.id())).as("staff role: all data kept").isEqualTo(removed.getLast());
        assertThat(closure.fingerprint(odd.id())).isEqualTo(held.getLast());
        assertThat(closure.auditTotal(odd.id())).as("staff role: no audit row").isEqualTo(oddAudits);
        assertThat(closure.completionAudits(odd.id())).isZero();
        assertThat(closure.activeSessions(odd.id())).isEqualTo(1);

        var after = new ArrayList<String>();
        for (var account : accounts) after.addAll(snapshot(account.id()));
        closure.runClosurePass();
        var again = new ArrayList<String>();
        for (var account : accounts) again.addAll(snapshot(account.id()));
        assertThat(again).as("a second pass changes no row").isEqualTo(after);

        // The skipped account would be seen by every later pass of this file.
        assertThat(api.database().update("UPDATE users SET account_state = 'ACTIVE', closure_requested_at = NULL "
                + "WHERE id = ?", odd.id())).isOne();
    }

    private List<String> snapshot(UUID id) throws Exception {
        var rows = new ArrayList<>(closure.fingerprint(id));
        rows.add(String.valueOf(closure.closedState(id)));
        rows.add(String.valueOf(closure.removedData(id)));
        rows.add(String.valueOf(closure.sessionReasons(id)));
        return rows;
    }

    // ---- notification states never block completion ----

    // IT-47-04 b
    @Test
    @Tag("regression")
    @DisplayName("IT-47-04 b a FAILED, followed-up, UNKNOWN or PENDING SMS delivery never blocks completion; its rows "
            + "are retained and the Ticket 52 list still shows what is open" + X04)
    void noDeliveryStateBlocksCompletion() throws Exception {
        var failed = completesWith("FAILED", "REJECTED", false);
        assertThat(notifications.listed(closure.moderator, failed.tracking())).as("failed: in the failed list")
                .isTrue();
        assertThat(message(failed.messages(), "ORDER_PLACED", "SMS")).as("failed").containsEntry("status", "FAILED")
                .containsEntry("reason", "REFUSED").containsEntry("followedUp", null);

        var followed = completesWith("FAILED", "REJECTED", true);
        assertThat(notifications.listed(closure.moderator, followed.tracking()))
                .as("followed up: it leaves the open list").isFalse();
        assertThat(message(followed.messages(), "ORDER_PLACED", "SMS")).as("followed up")
                .containsEntry("status", "FAILED")
                .satisfies(item -> assertThat(item.get("followedUp")).isNotNull());

        var unknown = completesWith("UNKNOWN", "PROVIDER_UNKNOWN", false);
        assertThat(message(unknown.messages(), "ORDER_PLACED", "SMS")).as("unknown").containsEntry("status", "UNCERTAIN");
        assertThat(notifications.listed(closure.moderator, unknown.tracking())).as("unknown: listed").isTrue();

        // Last: a worker run of another row would take the pending delivery.
        var pending = completesWith("PENDING", "PROVIDER_UNAVAILABLE", false);
        assertThat(message(pending.messages(), "ORDER_PLACED", "SMS")).as("pending").containsEntry("status", "PENDING");
        assertThat(notifications.listed(closure.moderator, pending.tracking())).as("pending: not listed").isFalse();
    }

    private record Completed(String tracking, java.util.Map<String, Object> messages) {}

    /**
     * K's only Order is a Delivered, collected one with a rejected refund request; after its last event is sent the
     * SMS delivery of {@code ORDER_PLACED} is set to {@code state}/{@code outcome} (guarded SQL on a {@code SENT} row).
     * The request is accepted while the request is open (count 1), the request is rejected (count 0) and one pass
     * completes K; a second account (control) completes in the same pass. The Order evidence, delivery rows included, is
     * byte-equal before and after.
     */
    private Completed completesWith(String state, String outcome, boolean followUp) throws Exception {
        var k = closure.customer();
        var pending = closure.refunds.pendingRequest(k.actor(), closure.moderator, closure.d1);
        String tracking = pending.order().tracking();
        closure.requested(k);
        view(closure.progress(k.actor()), CLOSING, 1);
        closure.rejectRefund(pending);                                                 // the last open item resolves
        notifications.drain();                                                         // every delivery is SENT
        var seeded = notifications.seedOutcome(tracking, "ORDER_PLACED", "SMS", state, outcome);
        assertThat(seeded.state()).isEqualTo(state);
        if (followUp) {
            var body = notifications.followUp(closure.moderator, pending.order().id(), triples("ORDER_PLACED/SMS"));
            assertThat(message(body, "ORDER_PLACED", "SMS").get("followedUp")).isNotNull();
        }
        var control = waitingControl();
        var evidence = closure.retainedEvidence(k.id());
        view(closure.progress(k.actor()), CLOSING, 0);

        closure.runClosurePass();

        assertThat(closure.closureState(k.id()).accountState()).isEqualTo(CLOSED);
        closure.assertRemoved(k.id());
        assertThat(closure.completionAudits(k.id())).isOne();
        assertThat(closure.retainedEvidence(k.id())).as("the delivery rows are retained").isEqualTo(evidence);
        assertThat(notifications.delivery(tracking, "ORDER_PLACED", "SMS").state()).isEqualTo(state);
        assertCompleted(control);
        var messages = NotificationTestApi.messagesBody(
                notifications.messagesResponse(closure.moderator, notifications.orderId(tracking)));
        return new Completed(tracking, messages);
    }

    // ---- an EMAIL delivery whose recipient disappears ----

    // IT-47-04 f
    @Test
    @DisplayName("IT-47-04 f an EMAIL delivery retrying when the email is removed ends FAILED/NO_RECIPIENT, reads NO_CONTACT and K stays CLOSED")
    void aRetryingEmailEndsWithoutARecipient() throws Exception {
        var k = closure.customer();
        var pending = closure.refunds.pendingRequest(k.actor(), closure.moderator, closure.d1);
        String tracking = pending.order().tracking();
        notifications.drain();                                                         // the earlier events are sent
        closure.requested(k);
        view(closure.progress(k.actor()), CLOSING, 1);

        ControlledNotificationProviders.script("EMAIL", UNAVAILABLE);
        closure.rejectRefund(pending);                                                 // K's last resolving event
        Instant start = t0();
        notifications.runOnce(start);
        var email = notifications.delivery(tracking, "REFUND_REJECTED", "EMAIL");
        assertThat(email.state()).as("backing off").isEqualTo("PENDING");
        assertThat(email.attempts()).isOne();
        assertThat(notifications.delivery(tracking, "REFUND_REJECTED", "SMS").state()).isEqualTo("SENT");
        var control = waitingControl();

        closure.runClosurePass();                                                      // the email is nulled here

        assertThat(closure.closureState(k.id()).accountState()).isEqualTo(CLOSED);
        assertThat(closure.removedData(k.id()).email()).isNull();
        assertCompleted(control);
        notifications.runOnce(start.plus(notifications.backoff(1)));                   // the next notification pass

        var ended = notifications.delivery(tracking, "REFUND_REJECTED", "EMAIL");
        assertThat(ended.state()).isEqualTo("FAILED");
        assertThat(ended.outcome()).isEqualTo("NO_RECIPIENT");
        assertThat(ControlledNotificationProviders.calls(email.dedupeKey())).as("no call without a recipient")
                .hasSize(1);
        assertThat(closure.closureState(k.id()).accountState()).as("K stays closed").isEqualTo(CLOSED);
        var body = NotificationTestApi.messagesBody(
                notifications.messagesResponse(closure.moderator, notifications.orderId(tracking)));
        assertThat(message(body, "REFUND_REJECTED", "EMAIL")).containsEntry("status", "FAILED")
                .containsEntry("reason", "NO_CONTACT");
        assertThat(notifications.listed(closure.moderator, tracking)).isTrue();
    }

    // ======================================================================================================
    // IT-47-09 projections, guests, freed identifiers
    // ======================================================================================================

    // IT-47-09 a
    @Test
    @Tag("contract")
    @Tag("regression")
    @Tag("security")
    @DisplayName("IT-47-09 a, IT-47-02 g staff read the retained Orders, the queue lists them and the customer messages "
            + "show no email for new events" + X09 + X02 + X06)
    void staffReadRetainedOrdersWithoutProfileFields() throws Exception {
        var f = closure.historyFixture();
        var personal = personal(f.s1());
        String hash = api.database().single("SELECT password_hash FROM users WHERE id = ?", String.class, f.id());
        assertThat(hash).startsWith("$argon2");
        var credentials = new ArrayList<>(List.of(f.s1().password(), hash, "$argon2", CLOSED_PASSWORD, f.k().token(),
                f.s2().actor().token(), f.s1().refreshToken(), f.s2().refreshToken()));
        for (UUID id : f.addressIds()) credentials.add(id.toString());
        closure.closedView(closure.request(f.k(), f.s1().password()), f.id());
        var staff = closure.moderator;

        for (var order : f.orders()) {
            var response = checkout.staffDetail(staff, order.id());
            var detail = RefundTestApi.staffDetail(response);
            assertOmits(response, personal);
            assertOmits(response, credentials);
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

    // IT-46-02 i; IT-47-09 e
    @Test
    @Tag("contract")
    @Tag("regression")
    @DisplayName("IT-46-02 i, IT-47-09 e the guest Orders with K's mobile keep lookup, tracking, cancel, search and "
            + "password regeneration while K is closing and after K is closed" + X09)
    void guestOrdersAreIndependentOfTheAccount() throws Exception {
        var f = closure.historyFixture();
        var staff = closure.moderator;
        // An account Order whose recipient mobile is K's mobile X: it keeps K closing, and only the "account Orders are
        // not guest Orders" rule keeps it out of the guest searches below. Placed from the saved cart (an account Order
        // must match it), which the placement then empties.
        var sameMobileLines = f.cartProducts().stream().map(id -> PublicCartQuoteIT.line(id, 1)).toList();
        var sameMobileAddress = CheckoutApi.address();
        sameMobileAddress.put("mobile", f.mobile());
        checkout.fillCart(f.k(), sameMobileLines);
        var accountAnswer = CheckoutApi.placed(checkout.placeAccount(f.k(), CheckoutApi.body(UUID.randomUUID(),
                sameMobileLines, sameMobileAddress, checkout.expectedTotal(sameMobileLines))), 201, false);
        String accountOrderToX = CheckoutApi.trackingNumber(accountAnswer);
        var guest = f.guest();
        view(closure.request(f.k(), f.s1().password()), CLOSING, 1);
        var userRow = AccountClosureTestApi.userRow(closure.fingerprint(f.id()));

        // as("closing")
        var tracked = checkout.trackedOrder(closure.cancels.open(guest));               // lookup 204 plus the cookie
        assertThat(tracked.statusCode()).as("closing: tracking").isEqualTo(200);
        assertOmits(tracked, List.of("closure", CLOSING, "accountState", "openItems"));
        var lookup = checkout.lookupGuest(guest.tracking(), regenerate(guest));
        assertThat(lookup.statusCode()).as("closing: a new password").isEqualTo(204);
        var second = closure.guestOrder(f.mobile());                                    // a new signed-out checkout, 201
        String secondCookie = closure.cancels.open(second);
        assertOmits(checkout.trackedOrder(secondCookie), List.of("closure", CLOSING, "openItems"));
        assertThat(closure.cancels.guestCancel(secondCookie).statusCode()).as("closing: guest cancel").isEqualTo(200);
        // Ticket 44: staff search by K's mobile finds exactly the two guest Orders and none of K's account Orders.
        var search = checkout.staffGuestSearch(staff, Map.of("mobile", f.mobile()));
        assertThat(search.statusCode()).isEqualTo(200);
        var found = items(json(search), "items");
        assertThat(found).extracting(item -> item.get("trackingNumber"))
                .containsExactlyInAnyOrder(guest.tracking(), second.tracking());
        assertThat(found).extracting(item -> item.get("id")).containsExactlyInAnyOrder(guest.id(), second.id());
        for (var order : f.orders()) assertThat(search.body()).doesNotContain(order.tracking());
        assertThat(search.body()).doesNotContain(accountOrderToX);
        assertThat(AccountClosureTestApi.userRow(closure.fingerprint(f.id()))).as("no users row touched")
                .isEqualTo(userRow);
        view(closure.progress(f.k()), CLOSING, 1);                                      // guest Orders are never counted

        // K cancels the account Order; the next pass closes the account.
        assertThat(closure.cancels.customerCancel(f.k(), closure.review.orderId(accountOrderToX)).statusCode())
                .as("cancel before collection").isEqualTo(200);
        closure.runClosurePass();
        assertThat(closure.closedState(f.id()).accountState()).isEqualTo(CLOSED);

        // as("closed")
        lookup = checkout.lookupGuest(guest.tracking(), regenerate(guest));
        assertThat(lookup.statusCode()).as("closed: a new password").isEqualTo(204);
        String cookie = CheckoutApi.accessCookie(lookup);
        tracked = checkout.trackedOrder(cookie);
        assertThat(tracked.statusCode()).as("closed: tracking").isEqualTo(200);
        assertOmits(tracked, List.of("accountState", "openItems"));
        assertThat(closure.cancels.guestCancel(cookie).statusCode()).as("closed: guest cancel").isEqualTo(200);
        var third = closure.guestOrder(f.mobile());
        assertThat(checkout.trackedOrder(closure.cancels.open(third)).statusCode()).isEqualTo(200);
        search = checkout.staffGuestSearch(staff, Map.of("mobile", f.mobile()));
        assertThat(search.statusCode()).isEqualTo(200);
        assertThat(items(json(search), "items")).extracting(item -> item.get("trackingNumber"))
                .containsExactlyInAnyOrder(guest.tracking(), second.tracking(), third.tracking());
        for (var order : f.orders()) assertThat(search.body()).doesNotContain(order.tracking());
        assertThat(search.body()).as("an account Order to mobile X is not a guest Order")
                .doesNotContain(accountOrderToX);
        closure.assertRemoved(f.id());
    }

    /** Staff give the guest a new password for the Order. */
    private String regenerate(ManualReviewTestApi.Placed guest) throws Exception {
        int credential = api.database().single("SELECT guest_credential_version FROM orders WHERE id = ?::uuid",
                Integer.class, guest.id());
        return GuestPasswordRegenerationIT.result(checkout.regenerateGuestPassword(closure.moderator, guest.id(),
                GuestPasswordRegenerationIT.command(UUID.randomUUID(), credential, List.of("ADDRESS"), "VERIFIED",
                        "Caller confirmed the address."))).password();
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

    /** The pass left the account waiting with all its data. */
    private void assertStillWaiting(UUID id, AccountClosureTestApi.RemovedData data) throws Exception {
        assertThat(closure.closedState(id).accountState()).isEqualTo(CLOSING);
        assertThat(closure.closedState(id).closedAt()).isNull();
        assertThat(closure.removedData(id)).as("data intact").isEqualTo(data);
        assertThat(closure.completionAudits(id)).isZero();
    }

    /** A late correction left the account as it was: CLOSED at the same time, nothing recreated, one audit row. */
    private void assertStillClosed(UUID id, Instant closedAt) throws Exception {
        assertThat(closure.closedState(id).accountState()).isEqualTo(CLOSED);
        assertThat(closure.storedClosedAt(id)).isEqualTo(closedAt);
        closure.assertRemoved(id);
        assertThat(closure.completionAudits(id)).isOne();
    }

    /** A Customer whose last open item is resolved while closing: it waits for exactly one pass. */
    private AccountClosureTestApi.Session waitingControl() throws Exception {
        var control = closure.customer();
        var pending = closure.refunds.pendingRequest(control.actor(), closure.moderator, closure.d1);
        assertThat(closure.requested(control)).containsEntry("openItems", 1);
        closure.resolveRefund(pending);
        assertThat(closure.closureState(control.id()).accountState()).isEqualTo(CLOSING);
        return control;
    }

    /** The positive control: the account completed with its data removed and exactly one audit row. */
    private void assertCompleted(AccountClosureTestApi.Session control) throws SQLException {
        assertThat(closure.closureState(control.id()).accountState()).as("the control account completed")
                .isEqualTo(CLOSED);
        closure.assertRemoved(control.id());
        assertThat(closure.completionAudits(control.id())).isOne();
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
}
