package bd.mediwish.catalog;

import bd.mediwish.environment.DatabaseEnvironmentClaim;
import bd.mediwish.testsupport.TestApplication;
import bd.mediwish.testsupport.TestDatabase;
import org.springframework.core.NestedExceptionUtils;

import java.io.IOException;
import java.io.InterruptedIOException;
import java.net.SocketException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.SQLTimeoutException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 54 IT helper: holds a schema's environment-claim lock on a dedicated connection, starts a process that must
 * be refused, checks that the refusal is the claim's rule and not a lock or socket timeout, and reads the schema,
 * capture and storage state a refused or crossing start must leave unchanged. Synthetic data only; nothing it reads is
 * printed.
 */
final class EnvironmentTestApi {
    private EnvironmentTestApi() {}

    /**
     * Holds {@code pg_advisory_lock(LOCK_CLASS, hashtext(<schema>))}, the key the claim takes per schema, on a dedicated
     * connection; closing unlocks it and closes the connection, so callers release it in {@code finally} by
     * try-with-resources.
     */
    static AutoCloseable holdClaimLock(TestDatabase database) throws SQLException {
        Connection connection = database.connect();
        try (var lock = connection.prepareStatement("SELECT pg_advisory_lock(?, hashtext(?))")) {
            lock.setInt(1, DatabaseEnvironmentClaim.LOCK_CLASS);
            lock.setString(2, database.schema());
            lock.execute();
        } catch (SQLException failure) {
            connection.close();
            throw failure;
        }
        return () -> {
            try (connection; var unlock = connection.prepareStatement("SELECT pg_advisory_unlock(?, hashtext(?))")) {
                unlock.setInt(1, DatabaseEnvironmentClaim.LOCK_CLASS);
                unlock.setString(2, database.schema());
                unlock.execute();
            }
        };
    }

    /** Inside the harness's 3 s socket timeout, so a lock wait that ends in a socket error cannot pass as prompt. */
    static final Duration PROMPT_REFUSAL = Duration.ofMillis(2500);

    /**
     * Starts a process that must be refused promptly (within {@link #PROMPT_REFUSAL}) and returns the refusal; a process
     * that starts, or a refusal that took longer, fails the case.
     */
    static Throwable refusedStart(Map<String, Object> properties) {
        long started = System.nanoTime();
        try {
            TestApplication.start(properties).close();
        } catch (RuntimeException refused) {
            assertThat(Duration.ofNanos(System.nanoTime() - started)).as("refused promptly").isLessThan(PROMPT_REFUSAL);
            return refused;
        }
        throw new AssertionError("the start was not refused");
    }

    /** The claim refused the start with its fixed rule, not a lock wait that ended in a socket or query timeout. */
    static void assertClaimRefused(Throwable failure) {
        assertThat(NestedExceptionUtils.getMostSpecificCause(failure))
                .isInstanceOf(IllegalStateException.class).hasMessage(DatabaseEnvironmentClaim.RULE);
        assertNoTimeout(failure);
    }

    private static void assertNoTimeout(Throwable failure) {
        for (Throwable cause = failure; cause != null; cause = cause.getCause() == cause ? null : cause.getCause()) {
            assertThat(cause).as("cause chain").isNotInstanceOfAny(SocketException.class, InterruptedIOException.class,
                    SQLTimeoutException.class);
            assertThat(String.valueOf(cause.getMessage())).as("cause chain").doesNotContainIgnoringCase("timed out");
        }
    }

    // ---- Schema state ----

    static boolean tableExists(TestDatabase database, String table) throws SQLException {
        return database.single("SELECT to_regclass(quote_ident(?) || '.' || quote_ident(?)) IS NOT NULL",
                Boolean.class, database.schema(), table);
    }

    /** The claimed environment(s) of the schema; none when the claim table does not exist yet. */
    static List<String> identity(TestDatabase database) throws SQLException {
        if (!tableExists(database, "environment_identity")) return List.of();
        return database.query("SELECT environment FROM environment_identity ORDER BY id", row -> row.getString(1));
    }

    /** Applied changesets; equal counts before and after mean no changeset ran. */
    static long changesets(TestDatabase database) throws SQLException {
        return database.single("SELECT count(*) FROM databasechangelog", Long.class);
    }

    static boolean changelogLocked(TestDatabase database) throws SQLException {
        return database.single("SELECT coalesce(bool_or(locked), false) FROM databasechangeloglock", Boolean.class);
    }

    /** Every row of the tables as text, sorted per table: equal lists mean nothing was written. */
    static List<String> rows(TestDatabase database, String... tables) throws SQLException {
        var rows = new ArrayList<String>();
        for (String table : tables) {
            if (!table.matches("[a-z_]{1,63}")) throw new IllegalArgumentException("Unsafe table name");
            rows.addAll(database.query("SELECT '" + table + "|' || r::text FROM " + table + " r ORDER BY r::text",
                    row -> row.getString(1)));
        }
        return rows;
    }

    // ---- Files ----

    /** Each regular file under {@code directory} as {@code <relative path> <SHA-256>}, sorted; none when absent. */
    static List<String> files(Path directory) throws IOException {
        if (!Files.exists(directory)) return List.of();
        try (var paths = Files.walk(directory)) {
            var files = new ArrayList<String>();
            for (Path file : paths.filter(Files::isRegularFile).sorted().toList()) {
                files.add(directory.relativize(file).toString().replace('\\', '/') + " " + sha256(file));
            }
            return files;
        }
    }

    /** The text of every file under {@code directory}, for privacy scans; empty when absent. */
    static String contents(Path directory) throws IOException {
        if (!Files.exists(directory)) return "";
        var text = new StringBuilder();
        try (var paths = Files.walk(directory)) {
            for (Path file : paths.filter(Files::isRegularFile).sorted().toList()) {
                text.append(new String(Files.readAllBytes(file), StandardCharsets.UTF_8)).append('\n');
            }
        }
        return text.toString();
    }

    private static String sha256(Path file) throws IOException {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(Files.readAllBytes(file)));
        } catch (java.security.NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
