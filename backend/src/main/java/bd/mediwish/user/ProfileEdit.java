package bd.mediwish.user;

import java.time.LocalDate;

/** Profile fields and the current password an email or mobile change needs, supplied by the authenticated User. */
public record ProfileEdit(String fullName, String email, String mobile, LocalDate dateOfBirth, Long version,
                          String currentPassword) {
    @Override
    public String toString() { return "ProfileEdit[version=" + version + "]"; }
}
