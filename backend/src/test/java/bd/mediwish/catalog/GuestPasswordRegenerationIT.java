package bd.mediwish.catalog;

import bd.mediwish.testsupport.ApiAssertions;
import bd.mediwish.testsupport.TestDatabase;
import liquibase.Contexts;
import liquibase.LabelExpression;
import liquibase.Liquibase;
import liquibase.database.DatabaseFactory;
import liquibase.database.jvm.JdbcConnection;
import liquibase.resource.ClassLoaderResourceAccessor;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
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
import java.util.HashMap;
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
import static bd.mediwish.catalog.NotificationTestApi.seedOrder;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.catalog.StaffOrderIT.detail;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 45 I1 (C1 to C9): a Moderator or Admin regenerates one guest Order's password on real PostgreSQL with Orders
 * placed over HTTP. A verified command replaces the verifier and raises the credential version in one step, shows the
 * password once and revokes the old password and every earlier tracking cookie (C1); a not-verified command writes only
 * the audit row (C2); a retry with the same command id is a replay that shows no password (C3); races and a moved
 * version make one winner and a {@code 409} (C4, C5); nothing else changes (C6); account, unknown and malformed Orders
 * and reused command ids are refused (C7); the detail carries the version and nothing leaks (C8); the changeset applies
 * and its CHECKs hold (C9). Passwords, notes and verifiers are compared, never printed.
 */
@Tag("integration")
@Tag("contract")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class GuestPasswordRegenerationIT {
    private static final String CHANGESET = "045-guest-password-regeneration";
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

    // IT-45: C1
    @Test
    void moderatorAndAdminEachRegenerateOneGuestPasswordAndRevokeTheOldAccess() throws Exception {
        for (var actor : List.of(moderator, admin)) {
            var order = guestOrder(mobile());
            String id = orderId(order.trackingNumber());
            var account = accountOrderId();
            String oldCookie = open(checkout, order.trackingNumber(), order.password());
            tracked(checkout.trackedOrder(oldCookie));
            var credential = credential(id);
            var frozen = frozen(id);
            var accountRows = frozen(account);
            var verifiersBefore = verifierRows();
            var notifications = notificationRows(id);

            UUID command = UUID.randomUUID();
            var response = checkout.regenerateGuestPassword(actor, id,
                    command(command, 1, List.of("PRODUCTS", "ADDRESS"), "VERIFIED", NOTE));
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
                        .containsEntry("methods", "ADDRESS,PRODUCTS").containsEntry("outcome", "VERIFIED")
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

    // IT-45: C6
    @Test
    void aSiblingGuestOrderWithTheSameMobileAndTheTargetsOtherDataAreUntouched() throws Exception {
        String shared = mobile();
        var target = guestOrder(shared);
        var sibling = guestOrder(shared);
        String targetId = orderId(target.trackingNumber());
        String siblingId = orderId(sibling.trackingNumber());
        var siblingCredential = credential(siblingId);
        var siblingRows = frozen(siblingId);
        var targetFrozen = frozen(targetId);
        long others = count("orders");

        var result = result(checkout.regenerateGuestPassword(admin, targetId,
                command(UUID.randomUUID(), 1, List.of("PRODUCTS", "ADDRESS", "CALLBACK", "OTHER"), "VERIFIED", NOTE)));
        assertThat(result.credentialVersion()).isEqualTo(2);

        assertThat(credential(siblingId)).as("the sibling keeps its verifier and version").isEqualTo(siblingCredential);
        assertThat(frozen(siblingId)).isEqualTo(siblingRows);
        assertThat(audit(siblingId)).isEmpty();
        open(checkout, sibling.trackingNumber(), sibling.password());
        assertError(checkout.lookupGuest(sibling.trackingNumber(), result.password()), 401, "AUTHENTICATION_FAILED");
        assertThat(frozen(targetId)).as("status, order version, lines and totals").isEqualTo(targetFrozen);
        assertThat(count("orders")).isEqualTo(others);
        assertThat(audit(targetId)).singleElement().satisfies(row ->
                assertThat(row).containsEntry("methods", "ADDRESS,CALLBACK,OTHER,PRODUCTS"));
    }

    // IT-45: C7
    @Test
    void accountUnknownAndMalformedOrdersAreNotFoundAndACommandIdBelongsToOneOrderActorAndOutcome() throws Exception {
        var order = guestOrder(mobile());
        String id = orderId(order.trackingNumber());
        String account = accountOrderId();
        var rows = checkout.fingerprint();
        var accountRows = frozen(account);
        var audits = auditRows();
        var body = command(UUID.randomUUID(), 1, List.of("ADDRESS"), "VERIFIED", NOTE);

        for (String path : List.of(account, UUID.randomUUID().toString(), id.toUpperCase(Locale.ROOT), "not-a-uuid",
                id.replace("-", ""), order.trackingNumber())) {
            assertError(checkout.regenerateGuestPassword(moderator, path, body), 404, "NOT_FOUND");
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
    }

    // IT-45: D2, bounded input
    @Test
    void malformedBodiesAreRefusedAndWriteNothing() throws Exception {
        var order = guestOrder(mobile());
        String id = orderId(order.trackingNumber());
        var credential = credential(id);
        var rows = checkout.fingerprint();
        var audits = auditRows();
        var good = command(UUID.randomUUID(), 1, List.of("ADDRESS"), "VERIFIED", NOTE);

        var bodies = new ArrayList<Object>();
        for (String key : good.keySet()) {
            var missing = new LinkedHashMap<>(good);
            missing.remove(key);
            bodies.add(missing);
        }
        bodies.add(with(good, "extra", 1));
        bodies.add(with(good, "mobile", "01711111111"));
        bodies.add(with(good, "password", "ABCD-EFGH-JKMN"));
        bodies.add(with(good, "commandId", "not-a-uuid"));
        bodies.add(with(good, "commandId", 7));
        for (Object version : new Object[]{0, -1, 1.5, "1", 2_147_483_648L, null}) bodies.add(with(good, "credentialVersion", version));
        for (Object methods : new Object[]{List.of(), List.of("ADDRESS", "ADDRESS"), List.of("EMAIL"),
                List.of("PRODUCTS", "ADDRESS", "CALLBACK", "OTHER", "ADDRESS"), "ADDRESS", List.of(1), null}) {
            bodies.add(with(good, "methods", methods));
        }
        for (Object outcome : new Object[]{"verified", "MAYBE", 1, null}) bodies.add(with(good, "outcome", outcome));
        for (Object note : new Object[]{"", "   ", "x".repeat(501), "bad\u0007note", "tab\tnote", 5, null}) {
            bodies.add(with(good, "note", note));
        }
        bodies.addAll(List.of("{}", "[]", "null", "not json", "{\"commandId\":",
                "{\"commandId\":\"" + UUID.randomUUID() + "\",\"pad\":\"" + "x".repeat(17_000) + "\"}"));
        for (Object bad : bodies) assertError(checkout.regenerateGuestPassword(moderator, id, bad), 400, "INVALID_REQUEST");

        assertError(api.application().send("POST", CheckoutApi.STAFF_ORDERS + "/" + id + "/guest-password",
                Map.of("Authorization", "Bearer " + moderator.token(), "Content-Type", "application/json"), ""), 400,
                "INVALID_REQUEST");
        assertError(api.application().send("POST", CheckoutApi.STAFF_ORDERS + "/" + id + "/guest-password",
                Map.of("Authorization", "Bearer " + moderator.token(), "Content-Type", "text/plain"),
                "{}"), 415, "INVALID_REQUEST");
        assertThat(checkout.fingerprint()).isEqualTo(rows);
        assertThat(credential(id)).isEqualTo(credential);
        assertThat(auditRows()).isEqualTo(audits);

        // A version at the column's limit is valid input, so it is stale, not invalid.
        assertError(checkout.regenerateGuestPassword(moderator, id,
                command(UUID.randomUUID(), Integer.MAX_VALUE, List.of("OTHER"), "NOT_VERIFIED", NOTE)), 409,
                "STALE_UPDATE");
        // A note of 500 characters with a newline is accepted.
        var edge = command(UUID.randomUUID(), 1, List.of("OTHER"), "NOT_VERIFIED", "Line one\n" + "y".repeat(491));
        assertThat(result(checkout.regenerateGuestPassword(moderator, id, edge)).credentialVersion()).isEqualTo(1);
        assertThat(audit(id)).singleElement().satisfies(row -> assertThat(((String) row.get("note")).length())
                .isEqualTo(500));
    }

    // IT-45: C8
    @Test
    void theDetailCarriesTheVersionAndNoAnswerOrLogHoldsTheSecrets(CapturedOutput output) throws Exception {
        String note = "Check " + PublicCatalogIT.token() + " ownership";
        var order = guestOrder(mobile());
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
        answers.add(checkout.regenerateGuestPassword(admin, account,
                command(UUID.randomUUID(), 1, List.of("ADDRESS"), "VERIFIED", note)));
        assertThat(answers).extracting(HttpResponse::statusCode).containsExactly(200, 200, 409, 200, 404);
        for (var answer : answers) assertOmits(answer, secrets);
        assertThat(rowsMentioning(TABLE, id, result.password())).isFalse();

        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        var logged = new ArrayList<>(secrets);
        logged.addAll(List.of(id, order.trackingNumber()));
        ApiAssertions.assertOmits("captured output", output.getAll(), logged);
    }

    // IT-45: C9
    @Test
    @DisplayName("C9 the full changelog creates the audit table, its CHECKs, key and index, and a rerun is a no-op")
    void theFullChangelogCreatesTheAuditTableWithItsChecks() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id = ?", Long.class, CHANGESET)).isOne();
            assertThat(columns(db, TABLE)).containsExactlyInAnyOrder("id", "order_id", "actor_user_id", "methods",
                    "outcome", "note", "expected_version", "credential_version", "occurred_at", "request_id");
            assertThat(db.query("SELECT column_name FROM information_schema.columns WHERE table_schema = ? "
                    + "AND table_name = ? AND is_nullable = 'NO'", r -> r.getString(1), db.schema(), TABLE))
                    .containsExactlyInAnyOrder("id", "order_id", "methods", "outcome", "note", "expected_version",
                            "occurred_at");
            assertThat(db.query("SELECT indexdef FROM pg_indexes WHERE schemaname = ? AND tablename = ?",
                    r -> r.getString(1), db.schema(), TABLE)).anyMatch(def -> def.contains("(order_id, occurred_at)"));
            long applied = db.single("SELECT count(*) FROM databasechangelog", Long.class);
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog", Long.class)).isEqualTo(applied);

            UUID actor = seedCustomer(db, "regen." + PublicCatalogIT.token() + "@example.test");
            UUID order;
            UUID other;
            try (var connection = db.connect()) {
                order = orderUuid(db, seedOrder(connection, null, t0()));
                other = orderUuid(db, seedOrder(connection, null, t0()));
            }
            assertThat(insert(db, order, actor, "ADDRESS,PRODUCTS", "VERIFIED", NOTE, 1, 2)).isOne();
            assertThat(insert(db, order, actor, "OTHER", "NOT_VERIFIED", NOTE, 2, null)).isOne();
            assertThat(insert(db, order, actor, "OTHER", "NOT_VERIFIED", NOTE, 2, null))
                    .as("several rows without a resulting version").isOne();
            assertThat(insert(db, order, null, "CALLBACK", "NOT_VERIFIED", "x".repeat(500), 1, null)).isOne();

            assertRefused(() -> insert(db, order, actor, "ADDRESS", "VERIFIED", NOTE, 2, null), "23514");
            assertRefused(() -> insert(db, order, actor, "ADDRESS", "NOT_VERIFIED", NOTE, 2, 3), "23514");
            assertRefused(() -> insert(db, order, actor, "ADDRESS", "VERIFIED", NOTE, 3, 3), "23514");
            assertRefused(() -> insert(db, order, actor, "ADDRESS", "VERIFIED", NOTE, 3, 5), "23514");
            assertRefused(() -> insert(db, other, actor, "ADDRESS", "MAYBE", NOTE, 1, null), "23514");
            assertRefused(() -> insert(db, other, actor, "ADDRESS", "NOT_VERIFIED", "   ", 1, null), "23514");
            assertRefused(() -> insert(db, other, actor, "ADDRESS", "NOT_VERIFIED", "", 1, null), "23514");
            assertRefused(() -> insert(db, other, actor, "ADDRESS", "NOT_VERIFIED", NOTE, 0, null), "23514");
            assertRefused(() -> insert(db, other, actor, "NOBODY", "NOT_VERIFIED", NOTE, 1, null), "23514");
            assertRefused(() -> insert(db, other, actor, "", "NOT_VERIFIED", NOTE, 1, null), "23514");
            assertRefused(() -> insert(db, other, actor, "ADDRESS", "NOT_VERIFIED", "x".repeat(501), 1, null), "22001");
            assertRefused(() -> insert(db, order, actor, "ADDRESS", "VERIFIED", NOTE, 1, 2), "23505");
            assertRefused(() -> insert(db, UUID.randomUUID(), actor, "ADDRESS", "NOT_VERIFIED", NOTE, 1, null),
                    "23503");
            assertThat(db.update("INSERT INTO guest_password_regenerations (id, order_id, methods, outcome, note, "
                    + "expected_version, occurred_at) VALUES (?, ?, 'ADDRESS', 'NOT_VERIFIED', 'x', 1, now())",
                    UUID.randomUUID(), order)).as("a request id is optional").isOne();
            assertThat(db.single("SELECT count(*) FROM guest_password_regenerations", Long.class)).isEqualTo(5);

            // The actor may be deleted later: the audit row stays, without the actor.
            assertThat(db.update("DELETE FROM users WHERE id = ?", actor)).isOne();
            assertThat(db.single("SELECT count(*) FROM guest_password_regenerations WHERE actor_user_id IS NULL",
                    Long.class)).isEqualTo(5);
        }
    }

    // IT-45: C9
    @Test
    @DisplayName("C9 an upgrade from 044 keeps every row and adds only the empty audit table")
    void anUpgradeFrom044KeepsEveryRowAndAddsOnlyTheEmptyAuditTable() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, true);
            assertThat(columns(db, TABLE)).as("no table before the changeset").isEmpty();
            UUID customer = seedCustomer(db, "upgrade." + PublicCatalogIT.token() + "@example.test");
            try (var connection = db.connect()) {
                seedOrder(connection, null, t0());
                seedOrder(connection, customer, t0());
            }
            var tables = List.of("orders", "order_lines", "outbox_events", "users", "order_status_changes");
            var before = new HashMap<String, List<String>>();
            for (String table : tables) before.put(table, rows(db, table));
            var tablesBefore = tableNames(db);

            migrate(db, false);

            for (String table : tables) assertThat(rows(db, table)).as(table).isEqualTo(before.get(table));
            assertThat(db.single("SELECT count(*) FROM outbox_events WHERE refund_request_id IS NOT NULL", Long.class))
                    .as("Ticket 35: no pre-existing outbox row links a refund request").isZero();
            assertThat(columns(db, TABLE)).isNotEmpty();
            assertThat(db.single("SELECT count(*) FROM guest_password_regenerations", Long.class)).isZero();
            // Ticket 32: its changeset 032 follows 045 in the file and adds two tables of its own.
            // Ticket 37: its changeset 037 follows them and adds the order_reviews ledger.
            // Ticket 54: changeset 054 adds the empty environment_identity table (claimed only by an application start).
            // Ticket 40: changeset 040 follows 054 and adds the order_assignments ledger.
            // Ticket 42: changeset 042 follows 041 and adds the cod_collections ledger.
            // Ticket 38: changeset 038 follows 042 and adds the cancellation_cutoff_changes audit table.
            // Ticket 35: changeset 035 follows 038 and adds the refund_requests ledger.
            // Ticket 36: changeset 036 follows 035 and adds the refunds ledger.
            var tablesAfter = new java.util.TreeSet<>(tableNames(db));
            tablesAfter.removeAll(tablesBefore);
            // Ticket 38: changeset 038 adds the cancellation_cutoff_changes audit table.
            // Ticket 39: changeset 039 adds the order_revisions and order_revision_lines ledgers.
            // Ticket 35: changeset 035 adds the refund_requests table.
            // Ticket 36: changeset 036 adds the refunds ledger.
            // Ticket 43: changeset 043 adds the cancellation_requests and cancellation_request_notes tables.
            // Ticket 49: changeset 049 adds the most_sold_products list and the most_sold_runs row.
            assertThat(tablesAfter).as("only these tables are new").containsExactly(
                    "cancellation_cutoff_changes", "cancellation_request_notes", "cancellation_requests",
                    "cod_collections", "environment_identity", "guest_password_emails",
                    TABLE, "most_sold_products", "most_sold_runs", "order_assignments", "order_reviews",
                    "order_revision_lines", "order_revisions",
                    "refund_requests", "refunds", "store_settings");
            assertThat(db.query("SELECT guest_credential_version FROM orders WHERE customer_user_id IS NULL",
                    r -> r.getInt(1))).containsExactly(1);
        }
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

    private static Map<String, Object> with(Map<String, Object> body, String key, Object value) {
        var changed = new LinkedHashMap<>(body);
        changed.put(key, value);
        return changed;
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
        var customer = api.actor("CUSTOMER");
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

    private List<String> auditRows() throws Exception { return rows(api.database(), TABLE); }

    /** True when the text of any of the Order's audit rows contains {@code needle}. */
    private boolean rowsMentioning(String table, String id, String needle) throws Exception {
        return api.database().query("SELECT r::text FROM " + table + " r WHERE order_id = ?::uuid",
                row -> row.getString(1), id).stream().anyMatch(text -> text.contains(needle));
    }

    // ---- Migration ----

    private static UUID orderUuid(TestDatabase db, String tracking) throws SQLException {
        return db.single("SELECT id FROM orders WHERE tracking_number = ?", UUID.class, tracking);
    }

    private static int insert(TestDatabase db, UUID order, UUID actor, String methods, String outcome, String note,
                              int expected, Integer version) throws SQLException {
        return db.update("INSERT INTO guest_password_regenerations (id, order_id, actor_user_id, methods, outcome, "
                + "note, expected_version, credential_version, occurred_at, request_id) "
                + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, now(), ?)", UUID.randomUUID(), order, actor, methods, outcome, note,
                expected, version, "request-" + UUID.randomUUID());
    }

    private interface Write { int run() throws SQLException; }

    private static void assertRefused(Write write, String sqlState) {
        assertThatThrownBy(write::run).isInstanceOf(SQLException.class)
                .satisfies(e -> assertThat(((SQLException) e).getSQLState()).isEqualTo(sqlState));
    }

    private static List<String> columns(TestDatabase db, String table) throws SQLException {
        return db.query("SELECT column_name FROM information_schema.columns WHERE table_schema = ? AND table_name = ?",
                r -> r.getString(1), db.schema(), table);
    }

    /**
     * Every row as text, without Ticket 32's {@code orders.guest_email} (null after the upgrade) and Ticket 37's
     * {@code orders.contents_revision} (1 after the upgrade) and Ticket 40's {@code orders.delivery_person_user_id},
     * {@code dispatched_contents_revision} and {@code dispatched_at} (null after the upgrade), nor Ticket 41's
     * {@code order_status_changes.note} (null after the upgrade), nor Ticket 39's {@code orders.revision_number}
     * (1 after the upgrade).
     */
    /**
     * Ticket 35: also without {@code outbox_events.refund_request_id} (changeset 035 adds it as null), and Ticket 46's
     * {@code users.closure_requested_at} (changeset 046 adds it as null).
     */
    private static List<String> rows(TestDatabase db, String table) throws SQLException {
        return db.query("SELECT (to_jsonb(r) - 'guest_email' - 'contents_revision' - 'delivery_person_user_id'"
                + " - 'dispatched_contents_revision' - 'dispatched_at' - 'note' - 'refund_request_id'"
                + " - 'revision_number' - 'closure_requested_at' - 'closed_at')::text FROM " + table + " r ORDER BY 1",
                r -> r.getString(1));
    }

    private static List<String> tableNames(TestDatabase db) throws SQLException {
        return db.query("SELECT table_name FROM information_schema.tables WHERE table_schema = ?",
                r -> r.getString(1), db.schema());
    }

    /** As {@code GuestOrderSearchMigrationIT}: {@code beforeChangeset} stops just before 045 by its own id. */
    private static void migrate(TestDatabase db, boolean beforeChangeset) throws Exception {
        try (var resources = new ClassLoaderResourceAccessor(); var connection = db.connect()) {
            var target = DatabaseFactory.getInstance().findCorrectDatabaseImplementation(new JdbcConnection(connection));
            target.setDefaultSchemaName(db.schema());
            target.setLiquibaseSchemaName(db.schema());
            try (var migrations = new Liquibase("db/changelog/db.changelog-master.yaml", resources, target)) {
                if (beforeChangeset) {
                    var changes = migrations.getDatabaseChangeLog().getChangeSets();
                    int index = 0;
                    while (index < changes.size() && !changes.get(index).getId().equals(CHANGESET)) index++;
                    assertThat(index).isLessThan(changes.size());
                    migrations.update(index, new Contexts(), new LabelExpression());
                } else migrations.update(new Contexts(), new LabelExpression());
            }
        }
    }
}
