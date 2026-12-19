package bd.mediwish.closure;

import bd.mediwish.auth.AuthenticationRequiredException;
import bd.mediwish.auth.CurrentPasswordConfirmation;
import bd.mediwish.auth.CurrentPasswordInvalidException;
import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import bd.mediwish.order.OpenOrderWork;
import bd.mediwish.user.AccountClosingException;
import bd.mediwish.user.AccountState;
import bd.mediwish.user.User;
import bd.mediwish.user.UserRepository;
import bd.mediwish.user.UserRole;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.temporal.ChronoUnit;
import java.util.UUID;

/**
 * Account Closure request (Ticket 46). Only a Customer may request it, once. The command locks the User row first
 * (the same lock the checkout, profile, address and cart commands take), so those commands see the state at once, then
 * checks the role and the state, confirms the current password and records the state and the request time in one update. No
 * session is revoked and no Order, refund or cart row changes. Never logs the password.
 */
@Service
class AccountClosureService {
    private final UserRepository users;
    private final CurrentPasswordConfirmation currentPassword;
    private final OpenOrderWork openWork;
    private final Clock clock;

    AccountClosureService(UserRepository users, CurrentPasswordConfirmation currentPassword, OpenOrderWork openWork,
                          Clock clock) {
        this.users = users;
        this.currentPassword = currentPassword;
        this.openWork = openWork;
        this.clock = clock;
    }

    /**
     * Order: lock, role ({@code AccessDeniedException}), state ({@link AccountClosingException}, nothing counted),
     * password ({@code TooManyAttemptsException} or a counted {@link CurrentPasswordInvalidException}, which commits),
     * then the request. The time is truncated to microseconds, so the answer equals what the column and the progress
     * read hold.
     */
    @Transactional(noRollbackFor = CurrentPasswordInvalidException.class)
    AccountClosureView request(CurrentUser current, String password) {
        User user = users.findByIdForUpdate(current.userId()).orElseThrow(AuthenticationRequiredException::new);
        requireCustomer(user);
        if (user.accountState() != AccountState.ACTIVE) throw new AccountClosingException();
        currentPassword.confirm(user, password);
        user.requestClosure(clock.instant().truncatedTo(ChronoUnit.MICROS));
        return view(user);
    }

    /** The state and request time come from one read of the User row; the open count follows. */
    @Transactional(readOnly = true)
    AccountClosureView status(UUID userId) {
        User user = users.findById(userId).orElseThrow(AuthenticationRequiredException::new);
        requireCustomer(user);
        return view(user);
    }

    private static void requireCustomer(User user) {
        if (user.role() != UserRole.CUSTOMER) throw new AccessDeniedException("Access is denied.");
    }

    private AccountClosureView view(User user) {
        return new AccountClosureView(user.accountState(), user.closureRequestedAt(), openWork.count(user.id()));
    }
}
