package bd.mediwish.closure;

import bd.mediwish.user.AccountState;

import java.time.Instant;

/**
 * The closure progress of the signed-in Customer: the account state, when closure was requested (null while active, and
 * for a closing account set outside the request) and the number of open Orders. The state is {@code CLOSED} only in the
 * answer of a request that completed at once, or in a read that authenticated just before a completion committed. No
 * Order identifiers or personal data.
 */
public record AccountClosureView(AccountState state, Instant requestedAt, int openItems) {}
