package bd.mediwish.user;

import bd.mediwish.auth.AuthenticationRequiredException;
import bd.mediwish.auth.ContactChangeSecurity;
import bd.mediwish.auth.CurrentPasswordConfirmation;
import bd.mediwish.auth.CurrentPasswordInvalidException;
import bd.mediwish.web.StaleUpdateException;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Objects;
import java.util.UUID;

@Service
public class ProfileService {
    private static final ZoneId DHAKA = ZoneId.of("Asia/Dhaka");

    private final UserRepository users;
    private final ProfileRules rules;
    private final Clock clock;
    private final CurrentPasswordConfirmation currentPassword;
    private final ContactChangeSecurity contactChanges;

    ProfileService(UserRepository users, UserIdentifierNormalizer identifiers, Clock clock,
                   CurrentPasswordConfirmation currentPassword, ContactChangeSecurity contactChanges) {
        this.users = users;
        this.rules = new ProfileRules(identifiers);
        this.clock = clock;
        this.currentPassword = currentPassword;
        this.contactChanges = contactChanges;
    }

    @Transactional(readOnly = true)
    public ProfileView profile(UUID userId) {
        return users.findProfileById(userId).orElseThrow(AuthenticationRequiredException::new);
    }

    /**
     * Applies the edit under the User lock. An email or mobile change first confirms the current password (Argon2,
     * limited per User); a counted wrong attempt commits, so the transaction does not roll back for it.
     */
    @Transactional(noRollbackFor = CurrentPasswordInvalidException.class)
    public ProfileView update(UUID userId, UUID sessionId, ProfileEdit requested) {
        User user = users.findByIdForUpdate(userId).orElseThrow(AuthenticationRequiredException::new);
        rules.requireEditable(user.accountState());
        ProfileEdit edit = rules.validate(requested, LocalDate.now(clock.withZone(DHAKA)));
        boolean emailChanged = !Objects.equals(user.email(), edit.email());
        boolean mobileChanged = !Objects.equals(user.mobile(), edit.mobile());
        if (!emailChanged && !mobileChanged && Objects.equals(user.fullName(), edit.fullName())
                && Objects.equals(user.dateOfBirth(), edit.dateOfBirth())) {
            return ProfileView.from(user);
        }
        if (edit.version() != user.profileVersion()) throw new StaleUpdateException();
        if (emailChanged || mobileChanged) currentPassword.confirm(user, edit.currentPassword());
        if ((emailChanged && edit.email() != null && users.existsByEmailIgnoreCaseAndIdNot(edit.email(), userId))
                || (mobileChanged && users.existsByMobileAndIdNot(edit.mobile(), userId))) {
            throw new UserService.DuplicateUserException();
        }
        user.updateProfile(edit.fullName(), edit.mobile(), edit.email(), edit.dateOfBirth());
        user.bumpProfileVersion();
        try {
            users.flush();
        } catch (DataIntegrityViolationException exception) {
            if (UserService.isUniqueViolation(exception)) throw new UserService.DuplicateUserException();
            throw exception;
        }
        contactChanges.changed(userId, emailChanged, mobileChanged, sessionId);
        return ProfileView.from(user);
    }
}
