package bd.mediwish.admin;

import bd.mediwish.user.AccountState;
import bd.mediwish.user.UserRole;
import java.time.Instant;
import java.util.UUID;

/** The bounded Admin list projection, without contacts or birth date. */
public record ProfileSummary(UUID id, String username, String fullName, UserRole role,
                             AccountState accountState, Instant createdAt) {}
