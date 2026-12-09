package bd.mediwish.environment;

import liquibase.integration.spring.SpringLiquibase;
import org.springframework.beans.factory.BeanInitializationException;
import org.springframework.beans.factory.config.BeanPostProcessor;

import java.sql.Connection;
import java.sql.SQLException;

/**
 * Ticket 54 database claim: binds the schema this process migrates and writes to its {@link DeploymentEnvironment}.
 * Changeset {@code 054-environment-identity} owns the one-row {@code environment_identity} table; only this component
 * writes the row. Both steps use a connection from Liquibase's own {@code DataSource}, which
 * {@link EnvironmentConfiguration} keeps on the application datasource.
 * <ul>
 * <li>Before migration (read only, no lock): a Liquibase default schema other than the connection's
 * {@code current_schema()} is refused with {@link EnvironmentConfiguration#LIQUIBASE_RULE}; a schema already claimed by
 * the other environment is refused with {@link #RULE}, so no changeset runs.</li>
 * <li>After migration, in one transaction under {@code pg_advisory_xact_lock(LOCK_CLASS, hashtext(current_schema()))}:
 * insert the identity if the schema is unclaimed, read the owner, and commit only when it is this identity.</li>
 * </ul>
 * Statements name the table qualified with {@code current_schema()}, never through the whole {@code search_path}.
 */
public class DatabaseEnvironmentClaim implements BeanPostProcessor {
    public static final String RULE = "the database belongs to another environment";
    /** First key of the two-{@code int} advisory lock; the second is {@code hashtext(current_schema())}. */
    public static final int LOCK_CLASS = 54;

    private final DeploymentEnvironment environment;

    DatabaseEnvironmentClaim(DeploymentEnvironment environment) {
        this.environment = environment;
    }

    @Override
    public Object postProcessBeforeInitialization(Object bean, String beanName) {
        if (bean instanceof SpringLiquibase liquibase) {
            run(liquibase, connection -> {
                String schema = currentSchema(connection);
                if (liquibase.getDefaultSchema() != null && !liquibase.getDefaultSchema().equals(schema)) {
                    throw new IllegalStateException(EnvironmentConfiguration.LIQUIBASE_RULE);
                }
                if (tableExists(connection)) {
                    String stored = owner(connection, schema);
                    if (stored != null) requireOwned(stored, environment);
                }
            });
        }
        return bean;
    }

    @Override
    public Object postProcessAfterInitialization(Object bean, String beanName) {
        if (bean instanceof SpringLiquibase liquibase) {
            run(liquibase, connection -> {
                connection.setAutoCommit(false);
                try (var lock = connection.prepareStatement("SELECT pg_advisory_xact_lock(?, hashtext(current_schema()))")) {
                    lock.setInt(1, LOCK_CLASS);
                    lock.execute();
                }
                String schema = currentSchema(connection);
                try (var insert = connection.prepareStatement("INSERT INTO " + table(schema)
                        + " (id, environment) VALUES (1, ?) ON CONFLICT (id) DO NOTHING")) {
                    insert.setString(1, environment.value());
                    insert.executeUpdate();
                }
                requireOwned(owner(connection, schema), environment);
                connection.commit();
            });
        }
        return bean;
    }

    /** The pure decision: the stored owner must be exactly this identity; anything else is refused with {@link #RULE}. */
    static void requireOwned(String stored, DeploymentEnvironment own) {
        if (!own.value().equals(stored)) throw new IllegalStateException(RULE);
    }

    private interface Step {
        void run(Connection connection) throws SQLException;
    }

    /**
     * Runs one step on a fresh connection and closes it. A failing step is rolled back and its failure is kept as the
     * primary one (a rollback or close failure is added as suppressed). An {@link SQLException}, including one from
     * {@code getConnection()}, is wrapped in a {@link BeanInitializationException}; runtime exceptions and errors
     * propagate as reported.
     */
    private static void run(SpringLiquibase liquibase, Step step) {
        Connection connection;
        try {
            connection = liquibase.getDataSource().getConnection();
        } catch (SQLException failure) {
            throw new BeanInitializationException("The database claim could not connect", failure);
        }
        try (connection) {
            try {
                step.run(connection);
            } catch (Throwable failure) {
                try {
                    if (!connection.getAutoCommit()) connection.rollback();
                } catch (Throwable rollback) {
                    failure.addSuppressed(rollback);
                }
                throw failure;
            }
        } catch (SQLException failure) {
            throw new BeanInitializationException("The database claim failed", failure);
        }
    }

    private static String currentSchema(Connection connection) throws SQLException {
        try (var query = connection.createStatement(); var result = query.executeQuery("SELECT current_schema()")) {
            result.next();
            return result.getString(1);
        }
    }

    private static boolean tableExists(Connection connection) throws SQLException {
        try (var query = connection.createStatement(); var result = query.executeQuery(
                "SELECT to_regclass(quote_ident(current_schema()) || '.environment_identity') IS NOT NULL")) {
            result.next();
            return result.getBoolean(1);
        }
    }

    /** The claimed environment, or {@code null} when the table has no row. */
    private static String owner(Connection connection, String schema) throws SQLException {
        try (var query = connection.createStatement();
             var result = query.executeQuery("SELECT environment FROM " + table(schema) + " WHERE id = 1")) {
            return result.next() ? result.getString(1) : null;
        }
    }

    /** The claim table qualified with the schema as a quoted identifier. */
    private static String table(String schema) {
        return "\"" + schema.replace("\"", "\"\"") + "\".environment_identity";
    }
}
