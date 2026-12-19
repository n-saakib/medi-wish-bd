package bd.mediwish.order;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * The statement checks of {@link WorkQueueTestRead}, before a transaction is opened. The helper's transaction behaviour
 * (one transaction, rollback, the real body) is proved against PostgreSQL by {@code WorkQueueAgingIT} row j.
 */
class WorkQueueTestReadTest {
    @Test
    void acceptsNoStatementOrAFewSingleOnes() {
        assertThatCode(() -> WorkQueueTestRead.check()).doesNotThrowAnyException();
        assertThatCode(() -> WorkQueueTestRead.check("UPDATE orders SET placed_at = now() WHERE id = 'x'",
                "UPDATE refund_requests SET requested_at = now() WHERE order_id = 'x'")).doesNotThrowAnyException();
    }

    @Test
    void refusesNullBlankAndMultiStatementEntries() {
        assertThatThrownBy(() -> WorkQueueTestRead.check((String[]) null)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> WorkQueueTestRead.check((String) null)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> WorkQueueTestRead.check(" ")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> WorkQueueTestRead.check("UPDATE orders SET version = 1; DELETE FROM orders"))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void refusesMoreThanTwentyStatements() {
        var many = new String[21];
        java.util.Arrays.fill(many, "UPDATE orders SET version = version");
        assertThatThrownBy(() -> WorkQueueTestRead.check(many)).isInstanceOf(IllegalArgumentException.class);
    }
}
