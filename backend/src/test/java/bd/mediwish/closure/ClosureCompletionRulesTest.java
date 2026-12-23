package bd.mediwish.closure;

import bd.mediwish.user.AccountState;
import bd.mediwish.user.UserRole;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 47 U-B2: the completion predicate of plan section 4.3, rows 2 to 6, over the states, roles and open counts. The
 * table is owned here; the integration tests build only the cells that must wait or complete through the real flows.
 * Row 1 (no {@code users} row, {@code NOT_FOUND}) belongs to {@code AccountClosureCompletionTest}.
 */
class ClosureCompletionRulesTest {
    @ParameterizedTest(name = "{0} {1} with {2} open: {3}")
    @CsvSource({
            "CLOSURE_REQUESTED, CUSTOMER,        0,  COMPLETE",
            "CLOSURE_REQUESTED, CUSTOMER,        1,  WAITING",
            "CLOSURE_REQUESTED, CUSTOMER,        17, WAITING",
            "CLOSURE_REQUESTED, DELIVERY_PERSON, 0,  SKIPPED_NOT_CUSTOMER",
            "CLOSURE_REQUESTED, DELIVERY_PERSON, 1,  SKIPPED_NOT_CUSTOMER",
            "CLOSURE_REQUESTED, MODERATOR,       0,  SKIPPED_NOT_CUSTOMER",
            "CLOSURE_REQUESTED, MODERATOR,       1,  SKIPPED_NOT_CUSTOMER",
            "CLOSURE_REQUESTED, ADMIN,           0,  SKIPPED_NOT_CUSTOMER",
            "CLOSURE_REQUESTED, ADMIN,           1,  SKIPPED_NOT_CUSTOMER",
            "ACTIVE,            CUSTOMER,        0,  NOT_REQUESTED",
            "ACTIVE,            CUSTOMER,        1,  NOT_REQUESTED",
            "ACTIVE,            MODERATOR,       0,  NOT_REQUESTED",
            "CLOSED,            CUSTOMER,        0,  ALREADY_CLOSED",
            "CLOSED,            CUSTOMER,        1,  ALREADY_CLOSED",
            "CLOSED,            ADMIN,           0,  ALREADY_CLOSED"})
    void everyStateRoleAndCountGivesTheOutcomeOfTheCheckOrderTable(AccountState state, UserRole role, int open,
                                                                   ClosureOutcome expected) {
        assertThat(ClosureCompletionRules.decide(state, role, open)).isEqualTo(expected);
    }
}
