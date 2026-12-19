package bd.mediwish.closure;

import bd.mediwish.user.AccountState;
import bd.mediwish.user.UserRole;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 47 U-B2: the completion predicate of plan section 4.3, rows 2 to 6, over every state, role and open count. The
 * matrix is owned here; the integration tests build only the cells that must wait or complete through the real flows.
 * Row 1 (no {@code users} row, {@code NOT_FOUND}) belongs to {@code AccountClosureCompletionTest}.
 */
class ClosureCompletionRulesTest {
    private static final int[] COUNTS = {0, 1, 2, 17};

    @Test
    void everyStateRoleAndCountGivesTheOutcomeOfTheCheckOrderTable() {
        for (AccountState state : AccountState.values()) {
            for (UserRole role : UserRole.values()) {
                for (int open : COUNTS) {
                    ClosureOutcome expected = switch (state) {
                        case CLOSED -> ClosureOutcome.ALREADY_CLOSED;
                        case ACTIVE -> ClosureOutcome.NOT_REQUESTED;
                        case CLOSURE_REQUESTED -> role != UserRole.CUSTOMER ? ClosureOutcome.SKIPPED_NOT_CUSTOMER
                                : open > 0 ? ClosureOutcome.WAITING : ClosureOutcome.COMPLETE;
                    };
                    assertThat(ClosureCompletionRules.decide(state, role, open))
                            .as("state=%s role=%s open=%d", state, role, open).isEqualTo(expected);
                }
            }
        }
    }

    @Test
    void onlyAClosingCustomerWithNothingOpenCompletes() {
        assertThat(ClosureCompletionRules.decide(AccountState.CLOSURE_REQUESTED, UserRole.CUSTOMER, 0))
                .isEqualTo(ClosureOutcome.COMPLETE);
        for (AccountState state : AccountState.values()) {
            for (UserRole role : UserRole.values()) {
                for (int open : COUNTS) {
                    boolean completes = ClosureCompletionRules.decide(state, role, open) == ClosureOutcome.COMPLETE;
                    assertThat(completes).as("state=%s role=%s open=%d", state, role, open)
                            .isEqualTo(state == AccountState.CLOSURE_REQUESTED && role == UserRole.CUSTOMER && open == 0);
                }
            }
        }
    }

    @Test
    void anActiveAccountNeverCompletesWhateverItsCount() {
        for (int open : COUNTS) {
            assertThat(ClosureCompletionRules.decide(AccountState.ACTIVE, UserRole.CUSTOMER, open))
                    .isEqualTo(ClosureOutcome.NOT_REQUESTED);
        }
    }

    @Test
    void aClosedAccountIsAnIdempotentNoOpWhateverItsCountOrRole() {
        for (UserRole role : UserRole.values()) {
            for (int open : COUNTS) {
                assertThat(ClosureCompletionRules.decide(AccountState.CLOSED, role, open))
                        .isEqualTo(ClosureOutcome.ALREADY_CLOSED);
            }
        }
    }

    @Test
    void aClosingStaffAccountIsSkippedBeforeItsCountMatters() {
        for (UserRole role : UserRole.values()) {
            if (role == UserRole.CUSTOMER) continue;
            for (int open : COUNTS) {
                assertThat(ClosureCompletionRules.decide(AccountState.CLOSURE_REQUESTED, role, open))
                        .as("role=%s open=%d", role, open).isEqualTo(ClosureOutcome.SKIPPED_NOT_CUSTOMER);
            }
        }
    }
}
