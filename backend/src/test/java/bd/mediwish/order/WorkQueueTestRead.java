package bd.mediwish.order;

import bd.mediwish.testsupport.TestApplication;
import jakarta.persistence.EntityManager;
import jakarta.persistence.EntityManagerFactory;
import org.springframework.orm.jpa.SharedEntityManagerCreator;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.ObjectMapper;

/**
 * Ticket 48 test-tree helper (e2e plan section 3.1): runs native SQL and then {@code WorkQueueService.read()} in
 * <em>one</em> transaction and rolls it back, so a test can place a queue's age anchor at a chosen microsecond offset
 * from the very {@code now()} the read will use, and read the body that results, with nothing left behind. The service
 * is package-private, which is why this class lives in {@code bd.mediwish.order} of the test source tree; it is never
 * packaged with the application and is the only way the integration tests call the service directly.
 *
 * <p>The transaction is opened {@code REPEATABLE_READ} like the service's own, so the service joins it and every
 * statement (the callers' updates, the Queues query and the Load query) sees the same snapshot and the same
 * transaction-start {@code now()}. The body is serialized with the application's own mapper, so it is exactly the JSON
 * the route would send.
 */
public final class WorkQueueTestRead {
    private static final int MAX_STATEMENTS = 20;

    private WorkQueueTestRead() {}

    /**
     * Runs {@code statements} (native SQL, in order) and then the service read in one rolled-back transaction; returns the
     * body as the route would serialize it. Refuses a null, blank or multi-statement entry before opening anything.
     */
    public static String readAfter(TestApplication application, String... statements) {
        check(statements);
        var transactions = application.bean(PlatformTransactionManager.class);
        var entities = SharedEntityManagerCreator.createSharedEntityManager(application.bean(EntityManagerFactory.class));
        var service = application.bean(WorkQueueService.class);
        var mapper = application.bean(ObjectMapper.class);
        var transaction = new TransactionTemplate(transactions);
        transaction.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
        return transaction.execute(status -> {
            status.setRollbackOnly();
            run(entities, statements);
            return mapper.writeValueAsString(service.read());
        });
    }

    private static void run(EntityManager entities, String... statements) {
        for (String statement : statements) entities.createNativeQuery(statement).executeUpdate();
    }

    /** The statements a read may run first: at most {@value #MAX_STATEMENTS}, each one non-blank statement. */
    static void check(String... statements) {
        if (statements == null) throw new IllegalArgumentException("Statements are required");
        if (statements.length > MAX_STATEMENTS) throw new IllegalArgumentException("Too many statements");
        for (String statement : statements) {
            if (statement == null || statement.isBlank()) throw new IllegalArgumentException("A statement is required");
            if (statement.contains(";")) throw new IllegalArgumentException("One statement per entry");
        }
    }
}
