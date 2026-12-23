package bd.mediwish.catalog;

import bd.mediwish.testsupport.ApiAssertions;
import bd.mediwish.testsupport.TestDatabase;
import org.assertj.core.api.SoftAssertions;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.net.http.HttpResponse;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.CheckoutApi.GUEST_PASSWORD;
import static bd.mediwish.catalog.GuestOrderTrackingIT.mobile;
import static bd.mediwish.catalog.GuestOrderTrackingIT.open;
import static bd.mediwish.catalog.GuestOrderTrackingIT.placeGuest;
import static bd.mediwish.catalog.GuestOrderTrackingIT.tracked;
import static bd.mediwish.catalog.NotificationTestApi.seedCustomer;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.catalog.StaffOrderIT.detail;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

/**
 * Ticket 45 I1 (C1 to C11): a Moderator or Admin regenerates one guest Order's password on real PostgreSQL with Orders
 * placed over HTTP. A verified command replaces the verifier and raises the credential version in one step, shows the
 * password once and revokes the old password and every earlier tracking cookie, and nothing else changes (C1, C6); a
 * not-verified command writes only the audit row (C2); a retry with the same command id is a replay that shows no
 * password (C3); races and a moved version make one winner and a {@code 409} (C4, C5); account, unknown and malformed
 * Orders and reused command ids are refused (C7, C10); the detail carries the version and nothing leaks (C8, C10); the
 * tables of Tickets 45 and 32 refuse invalid rows (C9). Passwords, notes and verifiers are compared, never printed.
 */
@Tag("integration")
@Tag("contract")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class GuestPasswordRegenerationIT {
    private static final String NOTE = "Lost password; caller confirmed address and items.";
    private static final String TABLE = "guest_password_regenerations";

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;
    private String product;

    /** A command answer; the password is kept out of {@code toString}. */
    record Result(String commandId, String outcome, Instant recordedAt, int credentialVersion, String password,
                  boolean replayed) {
        @Override
        public String toString() {
            return "Result[redacted]";
        }
    }

    /** One staff member's verified command: the methods sent and how the audit row stores them. */
    private record Verification(CatalogTestApi.Actor actor, List<String> methods, String stored) {}

    private record Refused(String name, String sqlState, Write write) {}

    /** The stored credential of one Order; compared, never printed. */
    private record Credential(String verifier, int version) {
        @Override
        public String toString() {
            return "Credential[redacted]";
        }
    }

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start();
        checkout = new CheckoutApi(api);
        moderator = api.actor("MODERATOR");
        admin = checkout.admin();
        product = checkout.product("12.00");
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    // IT-45: C1, C6
    @Test
    void moderatorAndAdminEachRegenerateOneGuestPasswordAndRevokeTheOldAccess() throws Exception {
        // The moderator's methods show that they are stored sorted; the admin's command uses all four.
        for (var verification : List.of(
                new Verification(moderator, List.of("PRODUCTS", "ADDRESS"), "ADDRESS,PRODUCTS"),
                new Verification(admin, List.of("PRODUCTS", "ADDRESS", "CALLBACK", "OTHER"),
                        "ADDRESS,CALLBACK,OTHER,PRODUCTS"))) {
            var actor = verification.actor();
            String shared = mobile();
            var order = guestOrder(shared);
            var sibling = guestOrder(shared);
            String id = orderId(order.trackingNumber());
            String siblingId = orderId(sibling.trackingNumber());
            var account = accountOrderId();
            String oldCookie = open(checkout, order.trackingNumber(), order.password());
            tracked(checkout.trackedOrder(oldCookie));
            var credential = credential(id);
            var frozen = frozen(id);
            var accountRows = frozen(account);
            var verifiersBefore = verifierRows();
            var notifications = notificationRows(id);
            var siblingCredential = credential(siblingId);
            var siblingRows = frozen(siblingId);
            long orders = count("orders");

            UUID command = UUID.randomUUID();
            var response = checkout.regenerateGuestPassword(actor, id,
                    command(command, 1, verification.methods(), "VERIFIED", NOTE));
            var result = result(response);
            assertThat(response.headers().firstValue("Cache-Control")).hasValue("no-store");
            assertThat(response.headers().firstValue("X-Request-ID")).isPresent();
            assertThat(result.commandId()).isEqualTo(command.toString());
            assertThat(result.outcome()).isEqualTo("VERIFIED");
            assertThat(result.credentialVersion()).isEqualTo(2);
            assertThat(result.replayed()).isFalse();
            assertThat(result.password()).isNotNull();
            assertThat(result.password().equals(order.password())).as("a new password").isFalse();

            assertError(checkout.lookupGuest(order.trackingNumber(), order.password()), 401, "AUTHENTICATION_FAILED");
            String newCookie = open(checkout, order.trackingNumber(), result.password());
            assertThat(tracked(checkout.trackedOrder(newCookie)).get("trackingNumber")).isEqualTo(order.trackingNumber());
            assertError(checkout.trackedOrder(oldCookie), 401, "AUTHENTICATION_REQUIRED");

            var after = credential(id);
            assertThat(after.verifier().equals(credential.verifier())).as("the verifier was replaced").isFalse();
            assertThat(after.verifier()).startsWith("$argon2id$");
            assertThat(after.version()).isEqualTo(2);
            assertThat(frozen(id)).as("status, version, lines, money, contacts and outbox are unchanged")
                    .isEqualTo(frozen);
            assertThat(notificationRows(id)).as("no SMS or email work for this Order").isEqualTo(notifications);
            assertThat(frozen(account)).as("an account Order is untouched").isEqualTo(accountRows);

            var audit = audit(id);
            assertThat(audit).singleElement().satisfies(row -> {
                assertThat(row).containsEntry("id", command.toString())
                        .containsEntry("actor", actor.userId().toString())
                        .containsEntry("methods", verification.stored()).containsEntry("outcome", "VERIFIED")
                        .containsEntry("note", NOTE).containsEntry("expected", 1).containsEntry("version", 2)
                        .containsEntry("requestId", response.headers().firstValue("X-Request-ID").orElseThrow());
                assertThat(Instant.parse((String) row.get("at"))).isEqualTo(result.recordedAt());
            });
            assertThat(rowsMentioning(TABLE, id, result.password())).as("no audit column holds the password").isFalse();
            assertThat(rowsMentioning(TABLE, id, "argon2")).as("no audit column holds a hash").isFalse();
            assertThat(columns(api.database(), TABLE)).containsExactlyInAnyOrder("id", "order_id", "actor_user_id",
                    "methods", "outcome", "note", "expected_version", "credential_version", "occurred_at", "request_id");
            assertThat(otherVerifierRows(verifierRows(), id)).as("every other Order keeps its verifier and version")
                    .isEqualTo(otherVerifierRows(verifiersBefore, id));

            assertThat(credential(siblingId)).as("the sibling keeps its verifier and version")
                    .isEqualTo(siblingCredential);
            assertThat(frozen(siblingId)).isEqualTo(siblingRows);
            assertThat(audit(siblingId)).isEmpty();
            open(checkout, sibling.trackingNumber(), sibling.password());
            assertError(checkout.lookupGuest(sibling.trackingNumber(), result.password()), 401,
                    "AUTHENTICATION_FAILED");
            assertThat(count("orders")).isEqualTo(orders);
        }
    }

    // IT-45: C2
    @Test
    void aNotVerifiedCommandWritesOnlyTheAuditRow() throws Exception {
        var order = guestOrder(mobile());
        String id = orderId(order.trackingNumber());
        String cookie = open(checkout, order.trackingNumber(), order.password());
        var before = credential(id);
        var frozen = frozen(id);

        UUID command = UUID.randomUUID();
        var response = checkout.regenerateGuestPassword(moderator, id,
                command(command, 1, List.of("CALLBACK"), "NOT_VERIFIED", NOTE));
        var result = result(response);
        assertThat(response.headers().firstValue("Cache-Control")).hasValue("no-store");
        assertThat(result.outcome()).isEqualTo("NOT_VERIFIED");
        assertThat(result.credentialVersion()).isEqualTo(1);
        assertThat(result.password()).isNull();
        assertThat(result.replayed()).isFalse();

        assertThat(credential(id)).as("verifier and version unchanged").isEqualTo(before);
        assertThat(frozen(id)).isEqualTo(frozen);
        assertThat(audit(id)).singleElement().satisfies(row -> {
            assertThat(row).containsEntry("id", command.toString()).containsEntry("outcome", "NOT_VERIFIED")
                    .containsEntry("methods", "CALLBACK").containsEntry("expected", 1)
                    .containsEntry("actor", moderator.userId().toString());
            assertThat(row.get("version")).as("no resulting version").isNull();
        });
        open(checkout, order.trackingNumber(), order.password());
        tracked(checkout.trackedOrder(cookie));
    }

    // IT-45: C3
    @Test
    void aRetryWithTheSameCommandIsAReplayAndANewCommandRotatesAgain() throws Exception {
        var order = guestOrder(mobile());
        String id = orderId(order.trackingNumber());
        UUID command = UUID.randomUUID();
        var body = command(command, 1, List.of("ADDRESS"), "VERIFIED", NOTE);
        var first = result(checkout.regenerateGuestPassword(moderator, id, body));
        var credential = credential(id);

        var retry = checkout.regenerateGuestPassword(moderator, id, body);
        var replay = result(retry);
        assertThat(retry.headers().firstValue("Cache-Control")).hasValue("no-store");
        assertThat(replay.replayed()).isTrue();
        assertThat(replay.password()).isNull();
        assertThat(replay.credentialVersion()).isEqualTo(2);
        assertThat(replay.recordedAt()).isEqualTo(first.recordedAt());
        assertThat(replay.outcome()).isEqualTo("VERIFIED");
        assertThat(credential(id)).as("a replay rotates nothing").isEqualTo(credential);
        assertThat(audit(id)).hasSize(1);
        open(checkout, order.trackingNumber(), first.password());

        // The same id with other fields, and its upper-case spelling, are the same command: still a replay.
        var changed = result(checkout.regenerateGuestPassword(moderator, id,
                command(UUID.fromString(command.toString().toUpperCase(Locale.ROOT)), 7, List.of("OTHER", "CALLBACK"),
                        "VERIFIED", "Another note")));
        assertThat(changed.replayed()).isTrue();
        assertThat(changed.password()).isNull();
        assertThat(changed.credentialVersion()).isEqualTo(2);
        var upper = new LinkedHashMap<>(body);
        upper.put("commandId", command.toString().toUpperCase(Locale.ROOT));
        assertThat(result(checkout.regenerateGuestPassword(moderator, id, upper)).replayed()).isTrue();
        assertThat(audit(id)).hasSize(1);
        assertThat(credential(id)).isEqualTo(credential);

        var second = result(checkout.regenerateGuestPassword(moderator, id,
                command(UUID.randomUUID(), 2, List.of("ADDRESS"), "VERIFIED", NOTE)));
        assertThat(second.replayed()).isFalse();
        assertThat(second.credentialVersion()).isEqualTo(3);
        assertThat(second.password()).isNotNull();
        assertThat(second.password().equals(first.password())).as("a new command, a new password").isFalse();
        assertError(checkout.lookupGuest(order.trackingNumber(), first.password()), 401, "AUTHENTICATION_FAILED");
        open(checkout, order.trackingNumber(), second.password());
        assertThat(audit(id)).hasSize(2);

        // A not-verified command replays with the version it saw.
        UUID recorded = UUID.randomUUID();
        var note = command(recorded, 3, List.of("OTHER"), "NOT_VERIFIED", NOTE);
        assertThat(result(checkout.regenerateGuestPassword(admin, id, note)).replayed()).isFalse();
        var noted = result(checkout.regenerateGuestPassword(admin, id, note));
        assertThat(noted.replayed()).isTrue();
        assertThat(noted.password()).isNull();
        assertThat(noted.credentialVersion()).isEqualTo(3);
        assertThat(audit(id)).hasSize(3);
    }

    // IT-45: C4, two different commands at the same version
    @Test
    void twoDifferentCommandsAtTheSameVersionMakeOnePasswordAndOneStaleAnswer() throws Exception {
        var order = guestOrder(mobile());
        String id = orderId(order.trackingNumber());
        var answers = race(List.of(moderator, admin), id,
                actor -> command(UUID.randomUUID(), 1, List.of("PRODUCTS"), "VERIFIED", NOTE));
        assertThat(answers).extracting(HttpResponse::statusCode).containsExactlyInAnyOrder(200, 409);
        var stale = answers.stream().filter(a -> a.statusCode() == 409).findFirst().orElseThrow();
        assertError(stale, 409, "STALE_UPDATE");
        var winner = result(answers.stream().filter(a -> a.statusCode() == 200).findFirst().orElseThrow());
        assertThat(winner.password()).isNotNull();
        assertThat(winner.replayed()).isFalse();
        assertThat(audit(id)).hasSize(1);
        assertThat(credential(id).version()).isEqualTo(2);
        open(checkout, order.trackingNumber(), winner.password());
        assertError(checkout.lookupGuest(order.trackingNumber(), order.password()), 401, "AUTHENTICATION_FAILED");
    }

    // IT-45: C4, the same command twice
    @Test
    void theSameCommandTwiceAtOnceMakesOnePasswordAndOneReplay() throws Exception {
        var order = guestOrder(mobile());
        String id = orderId(order.trackingNumber());
        var body = command(UUID.randomUUID(), 1, List.of("ADDRESS", "CALLBACK"), "VERIFIED", NOTE);
        var answers = race(List.of(moderator, moderator), id, actor -> body);
        var results = answers.stream().map(GuestPasswordRegenerationIT::result).toList();
        assertThat(results).extracting(Result::replayed).containsExactlyInAnyOrder(false, true);
        var fresh = results.stream().filter(r -> !r.replayed()).findFirst().orElseThrow();
        var replay = results.stream().filter(Result::replayed).findFirst().orElseThrow();
        assertThat(fresh.password()).isNotNull();
        assertThat(replay.password()).isNull();
        assertThat(replay.credentialVersion()).isEqualTo(2);
        assertThat(replay.recordedAt()).isEqualTo(fresh.recordedAt());
        assertThat(audit(id)).hasSize(1);
        assertThat(credential(id).version()).isEqualTo(2);
        open(checkout, order.trackingNumber(), fresh.password());
    }

    // IT-45: C5
    @Test
    void aCredentialResetAfterStaffReadTheDetailIsStaleForBothOutcomes() throws Exception {
        var order = guestOrder(mobile());
        String id = orderId(order.trackingNumber());
        assertThat(detail(checkout.staffDetail(moderator, id))).containsEntry("guestAccess",
                Map.of("credentialVersion", 1));
        assertThat(api.database().update("UPDATE orders SET guest_credential_version = guest_credential_version + 1 "
                + "WHERE id = ?::uuid", id)).isOne();
        var credential = credential(id);
        var frozen = frozen(id);

        for (String outcome : List.of("VERIFIED", "NOT_VERIFIED")) {
            assertError(checkout.regenerateGuestPassword(moderator, id,
                    command(UUID.randomUUID(), 1, List.of("ADDRESS"), outcome, NOTE)), 409, "STALE_UPDATE");
        }
        assertThat(audit(id)).as("nothing written").isEmpty();
        assertThat(credential(id)).isEqualTo(credential);
        assertThat(frozen(id)).isEqualTo(frozen);
        open(checkout, order.trackingNumber(), order.password());

        assertThat(detail(checkout.staffDetail(moderator, id))).containsEntry("guestAccess",
                Map.of("credentialVersion", 2));
        var current = result(checkout.regenerateGuestPassword(moderator, id,
                command(UUID.randomUUID(), 2, List.of("ADDRESS"), "VERIFIED", NOTE)));
        assertThat(current.credentialVersion()).isEqualTo(3);
    }

    // IT-45: C7, C10, D2
    @Test
    @Tag("regression")
    @Tag("security")
    void accountUnknownAndMalformedOrdersAreNotFoundAndACommandIdBelongsToOneOrderActorAndOutcome() throws Exception {
        var order = guestOrder(mobile());
        String id = orderId(order.trackingNumber());
        var customer = api.actor("CUSTOMER");
        String account = accountOrderId(customer);
        var rows = checkout.fingerprint();
        var accountRows = frozen(account);
        var userRows = userRows(customer.userId());
        var audits = auditRows();
        var body = command(UUID.randomUUID(), 1, List.of("ADDRESS"), "VERIFIED", NOTE);

        // Neither staff role reaches a registered account through the guest route.
        for (var actor : List.of(moderator, admin)) {
            for (String outcome : List.of("VERIFIED", "NOT_VERIFIED")) {
                assertError(checkout.regenerateGuestPassword(actor, account,
                        command(UUID.randomUUID(), 1, List.of("ADDRESS"), outcome, NOTE)), 404, "NOT_FOUND");
            }
        }
        assertThat(userRows(customer.userId())).as("the account, its role and its sessions are untouched")
                .isEqualTo(userRows);
        for (String path : List.of(UUID.randomUUID().toString(), id.toUpperCase(Locale.ROOT), "not-a-uuid",
                id.replace("-", ""), order.trackingNumber())) {
            assertError(checkout.regenerateGuestPassword(moderator, path, body), 404, "NOT_FOUND");
        }
        var withMobile = new LinkedHashMap<>(body);
        withMobile.put("mobile", "01711111111");
        for (Object bad : List.of("{\"commandId\":", withMobile)) {
            assertError(checkout.regenerateGuestPassword(moderator, id, bad), 400, "INVALID_REQUEST");
        }
        assertThat(checkout.fingerprint()).isEqualTo(rows);
        assertThat(frozen(account)).isEqualTo(accountRows);
        assertThat(auditRows()).as("nothing recorded").isEqualTo(audits);

        // One command id, three kinds of reuse.
        UUID command = UUID.randomUUID();
        var original = command(command, 1, List.of("ADDRESS"), "VERIFIED", NOTE);
        var first = result(checkout.regenerateGuestPassword(moderator, id, original));
        var other = guestOrder(mobile());
        String otherId = orderId(other.trackingNumber());
        var otherCredential = credential(otherId);
        assertError(checkout.regenerateGuestPassword(moderator, otherId, original), 409, "ID_CONFLICT");
        assertError(checkout.regenerateGuestPassword(admin, id, original), 409, "ID_CONFLICT");
        assertError(checkout.regenerateGuestPassword(moderator, id,
                command(command, 2, List.of("ADDRESS"), "NOT_VERIFIED", NOTE)), 409, "ID_CONFLICT");
        assertThat(credential(otherId)).isEqualTo(otherCredential);
        assertThat(audit(otherId)).isEmpty();
        assertThat(audit(id)).hasSize(1);
        open(checkout, order.trackingNumber(), first.password());

        // A version at the column's limit is valid input, so it is stale, not invalid.
        assertError(checkout.regenerateGuestPassword(moderator, otherId,
                command(UUID.randomUUID(), Integer.MAX_VALUE, List.of("OTHER"), "NOT_VERIFIED", NOTE)), 409,
                "STALE_UPDATE");
        // A note of 500 characters with a newline is accepted.
        var edge = command(UUID.randomUUID(), 1, List.of("OTHER"), "NOT_VERIFIED", "Line one\n" + "y".repeat(491));
        assertThat(result(checkout.regenerateGuestPassword(moderator, otherId, edge)).credentialVersion()).isEqualTo(1);
        assertThat(audit(otherId)).singleElement().satisfies(row -> assertThat(((String) row.get("note")).length())
                .isEqualTo(500));
    }

    // IT-45: C8, C10 (log rule)
    @Test
    @Tag("regression")
    @Tag("security")
    void theDetailCarriesTheVersionAndNoAnswerOrLogHoldsTheSecrets(CapturedOutput output) throws Exception {
        String note = "Check " + PublicCatalogIT.token() + " ownership";
        String shared = mobile();
        var order = guestOrder(shared);
        String id = orderId(order.trackingNumber());
        String account = accountOrderId();
        assertThat(detail(checkout.staffDetail(moderator, id))).containsEntry("guestAccess",
                Map.of("credentialVersion", 1)).containsEntry("orderType", "GUEST");
        assertThat(detail(checkout.staffDetail(admin, account))).containsEntry("guestAccess", null)
                .containsEntry("orderType", "ACCOUNT");
        assertThat(detail(checkout.staffConfirm(moderator, id, Map.of("version", 0))))
                .as("the confirm answer carries it too").containsEntry("guestAccess", Map.of("credentialVersion", 1));

        var verifierBefore = credential(id).verifier();
        var fresh = checkout.regenerateGuestPassword(moderator, id,
                command(UUID.randomUUID(), 1, List.of("ADDRESS"), "VERIFIED", note));
        var result = result(fresh);
        String verifier = credential(id).verifier();
        var canonical = result.password().replace("-", "");
        var shown = List.of(note, "$argon2id", verifier, verifierBefore);
        assertOmits(fresh, shown);
        assertThat(detail(checkout.staffDetail(moderator, id))).containsEntry("guestAccess",
                Map.of("credentialVersion", 2));

        var secrets = new ArrayList<>(List.of(result.password(), canonical, order.password(),
                order.password().replace("-", ""), note, "$argon2id", verifier, verifierBefore));
        var answers = new ArrayList<HttpResponse<String>>();
        answers.add(checkout.staffDetail(moderator, id));
        answers.add(checkout.regenerateGuestPassword(moderator, id,
                command(UUID.fromString(result.commandId()), 1, List.of("ADDRESS"), "VERIFIED", note)));
        answers.add(checkout.regenerateGuestPassword(admin, id,
                command(UUID.randomUUID(), 1, List.of("ADDRESS"), "VERIFIED", note)));
        answers.add(checkout.regenerateGuestPassword(admin, id,
                command(UUID.randomUUID(), 2, List.of("ADDRESS"), "NOT_VERIFIED", note)));
        answers.add(checkout.regenerateGuestPassword(admin, id,
                command(UUID.fromString(result.commandId()), 2, List.of("ADDRESS"), "VERIFIED", note)));
        answers.add(checkout.regenerateGuestPassword(admin, account,
                command(UUID.randomUUID(), 1, List.of("ADDRESS"), "VERIFIED", note)));
        answers.add(checkout.regenerateGuestPassword(moderator, id,
                command(UUID.randomUUID(), 0, List.of("ADDRESS"), "VERIFIED", note)));
        assertThat(answers).extracting(HttpResponse::statusCode).containsExactly(200, 200, 409, 200, 409, 404, 400);
        for (var answer : answers) assertOmits(answer, secrets);
        assertThat(rowsMentioning(TABLE, id, result.password())).isFalse();

        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        var logged = new ArrayList<>(secrets);
        logged.addAll(List.of(id, order.trackingNumber(), shared));
        ApiAssertions.assertOmits("captured output", output.getAll(), logged);
    }

    // IT-45: C9; IT-32: C8 (the CHECKs; install and upgrade are in ChangelogMigrationIT)
    @Test
    void theCredentialTablesRefuseInvalidRows() throws Exception {
        var db = api.database();
        assertThat(columns(db, TABLE)).containsExactlyInAnyOrder("id", "order_id", "actor_user_id", "methods",
                "outcome", "note", "expected_version", "credential_version", "occurred_at", "request_id");
        assertThat(db.query("SELECT column_name FROM information_schema.columns WHERE table_schema = ? "
                + "AND table_name = ? AND is_nullable = 'NO'", r -> r.getString(1), db.schema(), TABLE))
                .containsExactlyInAnyOrder("id", "order_id", "methods", "outcome", "note", "expected_version",
                        "occurred_at");
        assertThat(db.query("SELECT indexdef FROM pg_indexes WHERE schemaname = ? AND tablename = ?",
                r -> r.getString(1), db.schema(), TABLE)).anyMatch(def -> def.contains("(order_id, occurred_at)"));

        UUID actor = seedCustomer(db, "regen." + PublicCatalogIT.token() + "@example.test");
        UUID order = UUID.fromString(orderId(guestOrder(mobile()).trackingNumber()));
        UUID other = UUID.fromString(orderId(guestOrder(mobile()).trackingNumber()));
        UUID account = UUID.fromString(accountOrderId());
        assertThat(insert(db, order, actor, "ADDRESS,PRODUCTS", "VERIFIED", NOTE, 1, 2)).isOne();
        assertThat(insert(db, order, actor, "OTHER", "NOT_VERIFIED", NOTE, 2, null)).isOne();
        assertThat(insert(db, order, actor, "OTHER", "NOT_VERIFIED", NOTE, 2, null))
                .as("several rows without a resulting version").isOne();
        assertThat(insert(db, order, null, "CALLBACK", "NOT_VERIFIED", "x".repeat(500), 1, null)).isOne();
        assertThat(db.update("INSERT INTO guest_password_regenerations (id, order_id, methods, outcome, note, "
                + "expected_version, occurred_at) VALUES (?, ?, 'ADDRESS', 'NOT_VERIFIED', 'x', 1, now())",
                UUID.randomUUID(), order)).as("a request id is optional").isOne();
        assertThat(db.update("UPDATE orders SET guest_email = 'guest@example.test' WHERE id = ?", order)).isOne();
        assertThat(insertEmail(db, order, "A".repeat(20), "SENDING", null)).isOne();
        assertThat(insertEmail(db, order, "B".repeat(20), "SENT", OffsetDateTime.now())).isOne();

        var softly = new SoftAssertions();
        for (var row : List.of(
                new Refused("VERIFIED without a version", "23514",
                        () -> insert(db, order, actor, "ADDRESS", "VERIFIED", NOTE, 2, null)),
                new Refused("NOT_VERIFIED with a version", "23514",
                        () -> insert(db, order, actor, "ADDRESS", "NOT_VERIFIED", NOTE, 2, 3)),
                new Refused("the version not raised", "23514",
                        () -> insert(db, order, actor, "ADDRESS", "VERIFIED", NOTE, 3, 3)),
                new Refused("the version raised by two", "23514",
                        () -> insert(db, order, actor, "ADDRESS", "VERIFIED", NOTE, 3, 5)),
                new Refused("an unknown outcome", "23514",
                        () -> insert(db, other, actor, "ADDRESS", "MAYBE", NOTE, 1, null)),
                new Refused("a blank note", "23514",
                        () -> insert(db, other, actor, "ADDRESS", "NOT_VERIFIED", "   ", 1, null)),
                new Refused("an empty note", "23514",
                        () -> insert(db, other, actor, "ADDRESS", "NOT_VERIFIED", "", 1, null)),
                new Refused("an expected version of 0", "23514",
                        () -> insert(db, other, actor, "ADDRESS", "NOT_VERIFIED", NOTE, 0, null)),
                new Refused("an unknown method", "23514",
                        () -> insert(db, other, actor, "NOBODY", "NOT_VERIFIED", NOTE, 1, null)),
                new Refused("no method", "23514",
                        () -> insert(db, other, actor, "", "NOT_VERIFIED", NOTE, 1, null)),
                new Refused("a note of 501 characters", "22001",
                        () -> insert(db, other, actor, "ADDRESS", "NOT_VERIFIED", "x".repeat(501), 1, null)),
                new Refused("the same Order and resulting version again", "23505",
                        () -> insert(db, order, actor, "ADDRESS", "VERIFIED", NOTE, 1, 2)),
                new Refused("an audit row of an unknown Order", "23503",
                        () -> insert(db, UUID.randomUUID(), actor, "ADDRESS", "NOT_VERIFIED", NOTE, 1, null)),
                new Refused("an account Order with a guest email", "23514",
                        () -> db.update("UPDATE orders SET guest_email = 'x@example.test' WHERE id = ?", account)),
                new Refused("a settings row 2", "23514",
                        () -> db.update("INSERT INTO store_settings (id) VALUES (2)")),
                new Refused("the settings row again", "23505",
                        () -> db.update("INSERT INTO store_settings (id) VALUES (1)")),
                new Refused("an unknown email state", "23514",
                        () -> insertEmail(db, order, "C".repeat(20), "QUEUED", OffsetDateTime.now())),
                new Refused("SENDING with a completion time", "23514",
                        () -> insertEmail(db, order, "D".repeat(20), "SENDING", OffsetDateTime.now())),
                new Refused("FAILED without a completion time", "23514",
                        () -> insertEmail(db, order, "E".repeat(20), "FAILED", null)),
                new Refused("the same message id", "23505",
                        () -> insertEmail(db, order, "A".repeat(20), "SENT", OffsetDateTime.now())),
                new Refused("an email of an unknown Order", "23503",
                        () -> insertEmail(db, UUID.randomUUID(), "F".repeat(20), "SENT", OffsetDateTime.now())))) {
            var thrown = catchThrowable(row.write()::run);
            softly.assertThat(thrown).as(row.name()).isInstanceOf(SQLException.class);
            if (thrown instanceof SQLException refusal) {
                softly.assertThat(refusal.getSQLState()).as(row.name()).isEqualTo(row.sqlState());
            }
        }
        softly.assertAll();

        String rowsOfBoth = "SELECT count(*) FROM guest_password_regenerations WHERE order_id IN (?, ?)";
        assertThat(db.single(rowsOfBoth, Long.class, order, other)).isEqualTo(5);
        // The actor may be deleted later: the audit row stays, without the actor.
        assertThat(db.update("DELETE FROM users WHERE id = ?", actor)).isOne();
        assertThat(db.single(rowsOfBoth + " AND actor_user_id IS NULL", Long.class, order, other)).isEqualTo(5);
    }

    // ---- Requests and answers ----

    /** The exact five-key command body, in contract order. */
    static Map<String, Object> command(UUID commandId, int credentialVersion, List<String> methods, String outcome,
                                       String note) {
        var body = new LinkedHashMap<String, Object>();
        body.put("commandId", commandId);
        body.put("credentialVersion", credentialVersion);
        body.put("methods", methods);
        body.put("outcome", outcome);
        body.put("note", note);
        return body;
    }

    /** A {@code 200} answer: exactly the six contract keys, no cookie, no-store; the password only in its shape. */
    static Result result(HttpResponse<String> response) {
        assertThat(response.statusCode()).as("regeneration status").isEqualTo(200);
        assertThat(response.headers().firstValue("Cache-Control")).hasValue("no-store");
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        var body = json(response);
        assertThat(body.keySet()).containsExactly("commandId", "outcome", "recordedAt", "credentialVersion",
                "password", "replayed");
        String password = (String) body.get("password");
        if (password != null) assertThat(password.matches(GUEST_PASSWORD)).as("password shape").isTrue();
        return new Result((String) body.get("commandId"), (String) body.get("outcome"),
                Instant.parse((String) body.get("recordedAt")), (Integer) body.get("credentialVersion"), password,
                (Boolean) body.get("replayed"));
    }

    /** One request per actor, released together; the answers in actor order. */
    private List<HttpResponse<String>> race(List<CatalogTestApi.Actor> actors, String id,
                                            java.util.function.Function<CatalogTestApi.Actor, Object> body)
            throws Exception {
        var start = new CountDownLatch(1);
        var answers = new ArrayList<HttpResponse<String>>();
        try (var pool = Executors.newFixedThreadPool(actors.size())) {
            var futures = new ArrayList<Future<HttpResponse<String>>>();
            for (var actor : actors) {
                futures.add(pool.submit(() -> {
                    assertThat(start.await(10, TimeUnit.SECONDS)).isTrue();
                    return checkout.regenerateGuestPassword(actor, id, body.apply(actor));
                }));
            }
            start.countDown();
            for (var future : futures) answers.add(future.get(30, TimeUnit.SECONDS));
        }
        return answers;
    }

    // ---- Orders and stored rows ----

    private GuestOrderTrackingIT.Placed guestOrder(String mobile) throws Exception {
        return placeGuest(checkout, List.of(line(product, 1)), mobile);
    }

    /** The id of a new account Order. */
    private String accountOrderId() throws Exception {
        return accountOrderId(api.actor("CUSTOMER"));
    }

    private String accountOrderId(CatalogTestApi.Actor customer) throws Exception {
        var lines = List.of(line(product, 1));
        checkout.fillCart(customer, lines);
        var placed = CheckoutApi.placed(checkout.placeAccount(customer, checkout.body(UUID.randomUUID(), lines)), 201,
                false);
        return orderId(CheckoutApi.trackingNumber(placed));
    }

    private String orderId(String tracking) throws Exception {
        return api.database().single("SELECT id::text FROM orders WHERE tracking_number = ?", String.class, tracking);
    }

    private long count(String table) throws Exception { return checkout.count(table); }

    private Credential credential(String id) throws Exception {
        return api.database().query("SELECT guest_password_verifier, guest_credential_version FROM orders "
                + "WHERE id = ?::uuid", row -> new Credential(row.getString(1), row.getInt(2)), id).getFirst();
    }

    /** The Order's row without its verifier and credential version, its lines, outbox events and deliveries. */
    private List<String> frozen(String id) throws Exception {
        var rows = new ArrayList<String>(api.database().query("SELECT (to_jsonb(r) - 'guest_password_verifier' "
                + "- 'guest_credential_version')::text FROM orders r WHERE id = ?::uuid", row -> row.getString(1), id));
        rows.addAll(api.database().query("SELECT r::text FROM order_lines r WHERE order_id = ?::uuid ORDER BY r::text",
                row -> row.getString(1), id));
        rows.addAll(notificationRows(id));
        return rows;
    }

    /** This Order's outbox events and notification deliveries, as text. */
    private List<String> notificationRows(String id) throws Exception {
        var rows = new ArrayList<String>(api.database().query("SELECT r::text FROM outbox_events r "
                + "WHERE order_id = ?::uuid ORDER BY r::text", row -> row.getString(1), id));
        rows.addAll(api.database().query("SELECT d::text FROM notification_deliveries d JOIN outbox_events e "
                + "ON e.id = d.outbox_event_id WHERE e.order_id = ?::uuid ORDER BY d::text", row -> row.getString(1),
                id));
        return rows;
    }

    /** Every Order's id, verifier and version as text. */
    private List<String> verifierRows() throws Exception {
        return api.database().query("SELECT id::text || '|' || coalesce(guest_password_verifier, '') || '|' "
                + "|| guest_credential_version FROM orders ORDER BY id", row -> row.getString(1));
    }

    private static List<String> otherVerifierRows(List<String> rows, String id) {
        return rows.stream().filter(row -> !row.startsWith(id + "|")).toList();
    }

    private List<Map<String, Object>> audit(String id) throws Exception {
        return api.database().query("SELECT id::text, actor_user_id::text, methods, outcome, note, expected_version, "
                + "credential_version, occurred_at, request_id FROM " + TABLE + " WHERE order_id = ?::uuid "
                + "ORDER BY occurred_at, id", row -> {
                    var audit = new LinkedHashMap<String, Object>();
                    audit.put("id", row.getString(1));
                    audit.put("actor", row.getString(2));
                    audit.put("methods", row.getString(3));
                    audit.put("outcome", row.getString(4));
                    audit.put("note", row.getString(5));
                    audit.put("expected", row.getInt(6));
                    audit.put("version", row.getObject(7, Integer.class));
                    audit.put("at", row.getObject(8, OffsetDateTime.class).toInstant().toString());
                    audit.put("requestId", row.getString(9));
                    return (Map<String, Object>) audit;
                }, id);
    }

    private List<String> auditRows() throws Exception {
        return api.database().query("SELECT r::text FROM " + TABLE + " r ORDER BY r::text", row -> row.getString(1));
    }

    private List<String> userRows(UUID userId) throws Exception {
        var rows = new ArrayList<String>(api.database().query("SELECT r::text FROM users r WHERE id = ?",
                row -> row.getString(1), userId));
        for (String table : List.of("user_roles", "user_sessions")) {
            rows.addAll(api.database().query("SELECT r::text FROM " + table + " r WHERE user_id = ? ORDER BY r::text",
                    row -> row.getString(1), userId));
        }
        return rows;
    }

    /** True when the text of any of the Order's audit rows contains {@code needle}. */
    private boolean rowsMentioning(String table, String id, String needle) throws Exception {
        return api.database().query("SELECT r::text FROM " + table + " r WHERE order_id = ?::uuid",
                row -> row.getString(1), id).stream().anyMatch(text -> text.contains(needle));
    }

    // ---- Constraint rows ----

    private static int insert(TestDatabase db, UUID order, UUID actor, String methods, String outcome, String note,
                              int expected, Integer version) throws SQLException {
        return db.update("INSERT INTO guest_password_regenerations (id, order_id, actor_user_id, methods, outcome, "
                + "note, expected_version, credential_version, occurred_at, request_id) "
                + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, now(), ?)", UUID.randomUUID(), order, actor, methods, outcome, note,
                expected, version, "request-" + UUID.randomUUID());
    }

    private static int insertEmail(TestDatabase db, UUID order, String messageId, String state,
                                   OffsetDateTime completedAt) throws SQLException {
        return db.update("INSERT INTO guest_password_emails (id, order_id, credential_version, message_id, state, "
                + "requested_at, completed_at) VALUES (?, ?, 1, ?, ?, now(), ?)", UUID.randomUUID(), order, messageId,
                state, completedAt);
    }

    private interface Write { int run() throws SQLException; }

    private static List<String> columns(TestDatabase db, String table) throws SQLException {
        return db.query("SELECT column_name FROM information_schema.columns WHERE table_schema = ? AND table_name = ?",
                r -> r.getString(1), db.schema(), table);
    }
}
