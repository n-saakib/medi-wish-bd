package bd.mediwish.admin;

import bd.mediwish.user.AccountState;
import bd.mediwish.user.UserRole;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/** The exact read-only Admin profile and saved-address projection. */
public record ProfileDetail(UUID id, String username, UserRole role, Instant createdAt, String fullName,
                            String mobile, boolean mobileVerified, String pendingMobile, String email,
                            LocalDate dateOfBirth, AccountState accountState, long profileVersion,
                            List<ProfileAddress> addresses) {}
