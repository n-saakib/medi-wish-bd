package bd.mediwish.testsupport;

import liquibase.Contexts;
import liquibase.LabelExpression;
import liquibase.Liquibase;
import liquibase.changelog.ChangeLogParameters;
import liquibase.changelog.ChangeSet;
import liquibase.database.DatabaseFactory;
import liquibase.database.jvm.JdbcConnection;
import liquibase.parser.ChangeLogParserFactory;
import liquibase.resource.ClassLoaderResourceAccessor;
import org.assertj.core.api.SoftAssertions;

import java.sql.Connection;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * The product changelog applied to a {@link TestDatabase} schema, whole or up to one change set, and what a test reads
 * from the result: the applied ids, the schema objects, the rows, and a statement that a constraint must refuse.
 */
public final class Migrations {
    public static final String CHANGELOG = "db/changelog/db.changelog-master.yaml";

    /** Liquibase's own tables, which no comparison reads. */
    private static final String LIQUIBASE_TABLES = "('databasechangelog', 'databasechangeloglock')";
    /** The refusals PostgreSQL reports without a constraint name. */
    private static final Set<String> UNNAMED = Set.of("22001", "22003", "22P02", "23001");

    private Migrations() {
    }

    /** The ids of the change sets, in the order of the changelog file. */
    public static List<String> fileIds() throws Exception {
        try (var resources = new ClassLoaderResourceAccessor()) {
            var parser = ChangeLogParserFactory.getInstance().getParser(CHANGELOG, resources);
            return parser.parse(CHANGELOG, new ChangeLogParameters(), resources).getChangeSets().stream()
                    .map(ChangeSet::getId).toList();
        }
    }

    /** The ids of the change sets applied to the schema, in execution order; empty before the first run. */
    public static List<String> appliedIds(TestDatabase db) throws SQLException {
        if (db.single("SELECT count(*) FROM information_schema.tables WHERE table_schema = ? "
                + "AND table_name = 'databasechangelog'", Long.class, db.schema()) == 0) {
            return List.of();
        }
        return db.query("SELECT id FROM databasechangelog ORDER BY orderexecuted", row -> row.getString(1));
    }

    public static void applyAll(TestDatabase db) throws Exception {
        update(db, null);
    }

    /** Applies every change set that comes before {@code id} in the file. */
    public static void applyBefore(TestDatabase db, String id) throws Exception {
        applyFirst(db, position(id));
    }

    /** Applies every change set up to and including {@code id}. */
    public static void applyThrough(TestDatabase db, String id) throws Exception {
        applyFirst(db, position(id) + 1);
    }

    private static int position(String id) throws Exception {
        int position = fileIds().indexOf(id);
        if (position < 0) throw new AssertionError("No change set " + id + " in " + CHANGELOG);
        return position;
    }

    /** Liquibase counts only the change sets not yet run, so those the schema already has are subtracted. */
    private static void applyFirst(TestDatabase db, int changeSets) throws Exception {
        int missing = changeSets - appliedIds(db).size();
        if (missing < 0) throw new IllegalStateException("The schema is already past change set " + changeSets);
        if (missing > 0) update(db, missing);
    }

    private static void update(TestDatabase db, Integer count) throws Exception {
        try (var resources = new ClassLoaderResourceAccessor(); var connection = db.connect()) {
            var target = DatabaseFactory.getInstance().findCorrectDatabaseImplementation(new JdbcConnection(connection));
            target.setDefaultSchemaName(db.schema());
            target.setLiquibaseSchemaName(db.schema());
            try (var liquibase = new Liquibase(CHANGELOG, resources, target)) {
                if (count == null) liquibase.update(new Contexts(), new LabelExpression());
                else liquibase.update(count.intValue(), new Contexts(), new LabelExpression());
            }
        }
    }

    /** Columns, indexes, constraints, functions and every row of the schema, Liquibase's tables excluded. */
    public static Map<String, List<String>> snapshot(TestDatabase db) throws SQLException {
        String schema = db.schema();
        var snapshot = new LinkedHashMap<String, List<String>>();
        try (var connection = db.connect()) {
            var tables = strings(connection, "SELECT table_name FROM information_schema.tables "
                    + "WHERE table_schema = ? AND table_name NOT IN " + LIQUIBASE_TABLES + " ORDER BY table_name",
                    schema);
            snapshot.put("tables", tables);
            snapshot.put("columns", strings(connection, "SELECT table_name || '.' || column_name || ' ' || data_type "
                    + "|| ' ' || is_nullable || ' ' || coalesce(column_default, '-') || ' ' || ordinal_position "
                    + "FROM information_schema.columns WHERE table_schema = ? AND table_name NOT IN "
                    + LIQUIBASE_TABLES + " ORDER BY table_name, ordinal_position", schema));
            snapshot.put("indexes", strings(connection, "SELECT indexname || ' ' || indexdef FROM pg_indexes "
                    + "WHERE schemaname = ? AND tablename NOT IN " + LIQUIBASE_TABLES + " ORDER BY 1", schema));
            snapshot.put("constraints", strings(connection, "SELECT c.conname || ' ' || pg_get_constraintdef(c.oid) "
                    + "FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace WHERE n.nspname = ? "
                    + "AND c.conname NOT LIKE 'databasechangelog%' ORDER BY 1", schema));
            snapshot.put("functions", strings(connection, "SELECT p.proname FROM pg_proc p JOIN pg_namespace n "
                    + "ON n.oid = p.pronamespace WHERE n.nspname = ? ORDER BY 1", schema));
            var rows = new ArrayList<String>();
            for (String table : tables) {
                for (String row : strings(connection, "SELECT t::text FROM \"" + schema + "\".\"" + table
                        + "\" t ORDER BY 1")) {
                    rows.add(table + " " + row);
                }
            }
            snapshot.put("rows", rows);
        }
        return snapshot;
    }

    /** {@link #snapshot} without the rows and without the schema's own name, so that two schemas compare. */
    public static Map<String, List<String>> schemaObjects(TestDatabase db) throws SQLException {
        var objects = snapshot(db);
        objects.remove("rows");
        objects.replaceAll((kind, lines) -> lines.stream()
                .map(line -> line.replace(db.schema(), "run_schema")).toList());
        return objects;
    }

    /** The columns of every table as they are now, to read the same columns again after a later change set. */
    public static Map<String, List<String>> columns(TestDatabase db) throws SQLException {
        var columns = new LinkedHashMap<String, List<String>>();
        try (var connection = db.connect()) {
            for (String line : strings(connection, "SELECT table_name || ' ' || column_name "
                    + "FROM information_schema.columns WHERE table_schema = ? AND table_name NOT IN "
                    + LIQUIBASE_TABLES + " ORDER BY table_name, ordinal_position", db.schema())) {
                var parts = line.split(" ");
                columns.computeIfAbsent(parts[0], table -> new ArrayList<>()).add(parts[1]);
            }
        }
        return columns;
    }

    /** The rows of each table over exactly the given columns: a column added later does not change them. */
    public static Map<String, List<String>> rows(TestDatabase db, Map<String, List<String>> columns)
            throws SQLException {
        var rows = new LinkedHashMap<String, List<String>>();
        // One connection for all tables: a connection for each would take most of the time of an upgrade walk.
        try (var connection = db.connect()) {
            for (var table : columns.entrySet()) {
                var names = table.getValue().stream()
                        .peek(name -> {
                            if (!name.matches("[a-z0-9_]{1,63}")) {
                                throw new IllegalArgumentException("Unsafe column name");
                            }
                        })
                        .map(name -> "r." + name).collect(Collectors.joining(", "));
                rows.put(table.getKey(), strings(connection, "SELECT ROW(" + names + ")::text AS line FROM "
                        + table.getKey() + " r ORDER BY line"));
            }
        }
        return rows;
    }

    /** The first column of each row. */
    private static List<String> strings(Connection connection, String sql, String... parameters) throws SQLException {
        try (var statement = connection.prepareStatement(sql)) {
            for (int i = 0; i < parameters.length; i++) statement.setString(i + 1, parameters[i]);
            try (var result = statement.executeQuery()) {
                var values = new ArrayList<String>();
                while (result.next()) values.add(result.getString(1));
                return values;
            }
        }
    }

    @FunctionalInterface
    public interface Statement {
        void run() throws SQLException;
    }

    /**
     * Records a failure unless the statement is refused with this SQLSTATE and a message that names the constraint
     * (or column). {@code name} is null only for a refusal that PostgreSQL reports without one.
     */
    public static void refused(SoftAssertions softly, String label, Statement statement, String sqlState, String name) {
        if (name == null && !UNNAMED.contains(sqlState)) {
            throw new IllegalArgumentException(label + ": name the constraint that refuses with " + sqlState);
        }
        String expected = label + " is refused with " + sqlState + (name == null ? "" : " by " + name);
        try {
            statement.run();
            softly.collectAssertionError(new AssertionError(expected + ", but was accepted"));
        } catch (SQLException refusal) {
            softly.assertThat(refusal.getSQLState()).as(expected).isEqualTo(sqlState);
            if (name != null) softly.assertThat(refusal.getMessage()).as(expected).contains(name);
        }
    }
}
