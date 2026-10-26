package bd.mediwish.admin;

import bd.mediwish.user.AccountState;
import bd.mediwish.user.UserRole;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

/** Scalar profile query result; no User entity or credential is loaded. */
public record ProfileRow(UUID id, String username, UserRole role, Instant createdAt, String fullName,
                         String mobile, boolean mobileVerified, String pendingMobile, String email,
                         LocalDate dateOfBirth, AccountState accountState, long profileVersion) {}
